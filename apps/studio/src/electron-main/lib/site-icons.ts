import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";

import { isPublicPage } from "@/electron-main/browser-view/page-title-fetch";
import { APP_DOMAIN, PAGES_DOMAIN, withoutWww } from "@instrument-org/shared";

/**
 * Site icons, fetched once and kept on disk.
 *
 * The renderer draws a site's icon from `instrument://site-icon/<host>`, and
 * this answers it: from the copy on disk when there is one, and otherwise by
 * asking the icon service once and keeping what it says. A row of chips then
 * costs a read from disk rather than a request per chip per mount, so icons are
 * there when the row is, on every launch after the first sighting.
 *
 * A page open in a browser tab draws the icon it names, as Chromium does
 * (`pageIconFor`). This is for every place that names a site without having
 * its page loaded, and must not load it to draw an icon: there, a site the
 * person opened here wears the icon its page named then, as Chromium's
 * favicon store keeps one per page visited, signed in or not. Only a site
 * never opened here takes the service's guess.
 *
 * What the service says is a site's icon is its icon: it has one per theme,
 * made to be seen there, and the app does nothing to it. The answer is kept for
 * as long as the service says, then served as it is while it is asked for
 * again. A request that failed says nothing about the site, so it is never
 * kept. Failing a kept icon and the service, Google's stands in for a few
 * minutes.
 *
 * Only the host is ever sent to either. A page's path and query are the half
 * worth keeping private, and an icon belongs to the site.
 */

const ICON_SERVICE = `https://icons.${APP_DOMAIN}`;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** How long an answer that does not say is kept, and the most one may say. */
const DEFAULT_TTL_MS = DAY_MS;
const MAX_TTL_MS = 30 * DAY_MS;
const STAND_IN_TTL_MS = 5 * MINUTE_MS;
const PAGE_ICON_TTL_MS = 30 * DAY_MS;
/** How often a visit records its page's icon again, so a site's new icon, or one a page dressed with a count, gives way. */
const PAGE_ICON_REFRESH_MS = DAY_MS;
const FETCH_TIMEOUT_MS = 10_000;
const SVG_TYPE = "image/svg+xml";
const MAX_SVG_BYTES = 256 * 1024;
const MAX_BITMAP_BYTES = 1024 * 1024;
/** How many of a page's icons are tried for a site the service has none for. */
const MAX_PAGE_ICONS = 3;
/** The size asked of Google, whose answer is the largest it has up to this. */
const STAND_IN_SIZE = 256;

/** A hostname as the renderer sends it: lowercase labels, no port, nothing to climb out of the folder with. */
const HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

const StoredSchema = z.object({
  at: z.number(),
  /** The icon's type; undefined where the service said the site has none. */
  type: z.string().optional(),
  ttl: z.number(),
});

export interface Deps {
  dir: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  /** The addresses a host name stands for. */
  resolveHost: (host: string) => Promise<string[]>;
}

export type Theme = "dark" | "light";

/** Which of a host's kept icons: the service's in a theme, or its page's. */
type Slot =
  | "page-dark"
  | "page-light"
  | "served-dark"
  | "served-dark-mark"
  | "served-light"
  | "served-light-mark";

/**
 * What of a site's icon the service is asked for: the icon as the site draws
 * it, or its mark alone on a transparent ground, made to read on a plate in
 * the theme, where the service could cut one out.
 */
type IconVariant = "icon" | "mark";

type Stored = z.output<typeof StoredSchema>;

export interface SiteIcon {
  bytes: Buffer;
  type: string;
}

const inFlight = new Map<string, Promise<"failed" | "none" | SiteIcon>>();

/** Page icons that could not be fetched this session, not asked for again. */
const failedPageIcons = new Set<string>();

/**
 * Keeps the icon a page named for itself as its site's, ahead of the
 * service's. Told by a browser tab whenever its page names its icons; says
 * whether the site's icon may be another than before, so the caller can draw
 * it.
 */
export async function rememberPageIcon(
  {
    iconUrls,
    pageUrl,
    theme,
  }: { iconUrls: string[]; pageUrl: string; theme: Theme },
  deps: Deps,
): Promise<boolean> {
  const page = URL.parse(pageUrl);
  if (!page || !/^https?:$/.test(page.protocol)) {
    return false;
  }
  const host = page.hostname;
  if (!isSiteIconHost(host)) {
    return false;
  }
  const icons = iconUrls.filter((iconUrl) =>
    /^https?:$/.test(URL.parse(iconUrl)?.protocol ?? ""),
  );
  if (icons.length === 0) {
    return false;
  }
  const site = withoutWww(host);
  const slot: Slot = `page-${theme}`;
  const kept = await readStored(site, slot, deps.dir);
  if (kept && deps.now() - kept.at < Math.min(kept.ttl, PAGE_ICON_REFRESH_MS)) {
    return false;
  }
  for (const url of [
    ...icons.filter((iconUrl) => isSvgUrl(iconUrl)),
    ...icons.filter((iconUrl) => !isSvgUrl(iconUrl)),
  ].slice(0, MAX_PAGE_ICONS)) {
    if (failedPageIcons.has(url)) {
      continue;
    }
    const icon = await fetchPageIcon(url, host, deps);
    if (icon) {
      await keep(site, slot, icon, PAGE_ICON_TTL_MS, deps);
      return true;
    }
    failedPageIcons.add(url);
  }
  return false;
}

/** Icons pages named, by address, newest last, so a tab drawn again draws at once. */
const pageIcons = new Map<string, SiteIcon>();
const MAX_KEPT_PAGE_ICONS = 200;

/**
 * The icon a page named for itself, as a browser tab draws it: the page's
 * choice over anything known about its site, as Chromium's tab strip does. A
 * page that changes its icon as it goes (an unread count) names a new
 * address each time. Held in memory only; the address is the page's to change.
 */
export async function pageIconFor(
  { iconUrl, pageUrl }: { iconUrl: string; pageUrl: string },
  deps: Deps,
): Promise<SiteIcon | undefined> {
  const page = URL.parse(pageUrl);
  const icon = URL.parse(iconUrl);
  if (
    !page ||
    !icon ||
    !/^https?:$/.test(page.protocol) ||
    !/^https?:$/.test(icon.protocol) ||
    !isSiteIconHost(page.hostname) ||
    failedPageIcons.has(iconUrl)
  ) {
    return undefined;
  }
  const kept = pageIcons.get(iconUrl);
  if (kept) {
    pageIcons.delete(iconUrl);
    pageIcons.set(iconUrl, kept);
    return kept;
  }
  const fetched = await fetchPageIcon(iconUrl, page.hostname, deps);
  if (!fetched) {
    failedPageIcons.add(iconUrl);
    return undefined;
  }
  pageIcons.set(iconUrl, fetched);
  for (const oldest of pageIcons.keys()) {
    if (pageIcons.size <= MAX_KEPT_PAGE_ICONS) {
      break;
    }
    pageIcons.delete(oldest);
  }
  return fetched;
}

/**
 * The icon for a host in a theme, or none. Throws when there is no copy and
 * the service could not be reached, so the caller can answer "not now" rather
 * than "never".
 */
export async function siteIconFor(
  pageHost: string,
  theme: Theme,
  deps: Deps,
): Promise<SiteIcon | undefined> {
  const host = iconSiteOf(pageHost);
  if (!isSiteIconHost(host)) {
    return undefined;
  }
  const other: Theme = theme === "dark" ? "light" : "dark";
  for (const slot of [`page-${theme}`, `page-${other}`] as const) {
    const kept = await readIcon(withoutWww(host), slot, deps.dir);
    if (kept) {
      return kept;
    }
  }
  let failure: Error;
  try {
    return await servedIcon(host, theme, deps);
  } catch (error) {
    failure =
      error instanceof Error ? error : new Error("No icon", { cause: error });
  }
  const standIn = await fetchStandIn(host, deps);
  if (!standIn) {
    throw failure;
  }
  await keep(host, `served-${theme}`, standIn, STAND_IN_TTL_MS, deps);
  return standIn;
}

/**
 * A host's mark in a theme, or none: the service's alone, never a page's or
 * a stand-in, since only the service cuts a mark out. Undefined as well when
 * the service could not be reached, so the caller draws the icon instead.
 */
export async function siteMarkFor(
  pageHost: string,
  theme: Theme,
  deps: Deps,
): Promise<SiteIcon | undefined> {
  const host = iconSiteOf(pageHost);
  if (!isSiteIconHost(host)) {
    return undefined;
  }
  try {
    return await servedIcon(host, theme, deps, "mark");
  } catch {
    return undefined;
  }
}

/**
 * The service's icon for a host in a theme, or none: never a page's or a
 * stand-in. Undefined as well when the service could not be reached. For a
 * caller that wants a larger copy of a site's icon than its page named.
 */
export async function siteServedIconFor(
  pageHost: string,
  theme: Theme,
  deps: Deps,
): Promise<SiteIcon | undefined> {
  const host = iconSiteOf(pageHost);
  if (!isSiteIconHost(host)) {
    return undefined;
  }
  try {
    return await servedIcon(host, theme, deps);
  } catch {
    return undefined;
  }
}

/** The service's icon or mark for a host, kept or fresh. */
async function servedIcon(
  host: string,
  theme: Theme,
  deps: Deps,
  variant: IconVariant = "icon",
): Promise<SiteIcon | undefined> {
  if (!isPublicPage(`https://${host}/`)) {
    return undefined;
  }
  const slot = slotOf(theme, variant);
  const stored = await readStored(host, slot, deps.dir);
  const kept = stored?.type ? await readIcon(host, slot, deps.dir) : undefined;
  if (stored && (kept || !stored.type)) {
    if (deps.now() - stored.at >= stored.ttl) {
      // Stale: served as it is, and asked for again behind it. One that fails
      // leaves the stale answer standing.
      void refresh(host, theme, deps, variant).catch(() => undefined);
    }
    return kept;
  }
  const fetched = await refresh(host, theme, deps, variant);
  if (fetched === "failed") {
    throw new Error(`Could not reach the icon service for ${host}`);
  }
  return fetched === "none" ? undefined : fetched;
}

/** Where the service's answer for a theme and variant is kept. */
function slotOf(theme: Theme, variant: IconVariant): Slot {
  return variant === "mark" ? `served-${theme}-mark` : `served-${theme}`;
}

/** One request per host, theme and variant at a time, however many rows ask at once. */
function refresh(host: string, theme: Theme, deps: Deps, variant: IconVariant) {
  const key = `${host} ${theme} ${variant}`;
  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }
  const run = fetchServed(host, theme, deps, variant).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, run);
  return run;
}

async function fetchServed(
  host: string,
  theme: Theme,
  deps: Deps,
  variant: IconVariant,
): Promise<"failed" | "none" | SiteIcon> {
  try {
    const response = await ask(
      `${ICON_SERVICE}/v1/${host}?theme=${theme}${variant === "mark" ? "&variant=mark" : ""}`,
      deps,
    );
    // A mark is one the service says it is: a service that does not know the
    // variant answers with the icon, which is not a mark.
    const isNone =
      response.status === 404 ||
      response.status === 400 ||
      (variant === "mark" &&
        response.ok &&
        response.headers.get("x-icon-kind") !== "mark");
    if (!response.ok && !isNone) {
      await response.body?.cancel();
      return "failed";
    }
    const slot = slotOf(theme, variant);
    const ttl = ttlOf(response);
    if (isNone) {
      await response.body?.cancel();
      await writeStored(host, slot, { at: deps.now(), ttl }, deps.dir);
      return "none";
    }
    const icon = await iconOf(response);
    if (!icon) {
      return "failed";
    }
    await keep(host, slot, icon, ttl, deps);
    return icon;
  } catch {
    return "failed";
  }
}

async function fetchStandIn(host: string, deps: Deps) {
  const origin = encodeURIComponent(`https://${host}`);
  try {
    const response = await ask(
      `https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${origin}&size=${STAND_IN_SIZE}`,
      deps,
    );
    if (response.ok) {
      return await iconOf(response);
    }
    await response.body?.cancel();
  } catch {
    // Nothing stands in.
  }
  return undefined;
}

function ask(url: string, deps: Deps, init?: RequestInit) {
  return deps.fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    ...init,
  });
}

/** How long an answer says it may be kept. */
function ttlOf(response: Response) {
  const seconds = /\bmax-age=(\d+)/.exec(
    response.headers.get("cache-control") ?? "",
  )?.[1];
  return seconds === undefined
    ? DEFAULT_TTL_MS
    : Math.min(Number(seconds) * 1000, MAX_TTL_MS);
}

/** An answer's image, where it is one of a size an icon has. */
async function iconOf(response: Response): Promise<SiteIcon | undefined> {
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  if (!response.ok || !response.body || !type?.startsWith("image/")) {
    await response.body?.cancel();
    return undefined;
  }
  const max = type === SVG_TYPE ? MAX_SVG_BYTES : MAX_BITMAP_BYTES;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > max) {
      return undefined;
    }
    chunks.push(chunk);
  }
  return size > 0 ? { bytes: Buffer.concat(chunks), type } : undefined;
}

/**
 * A page's icon from an address that may be asked: a public https one, or the
 * opened site's own. Nothing of the person's goes with it.
 */
async function fetchPageIcon(
  url: string,
  openedHost: string,
  deps: Deps,
): Promise<SiteIcon | undefined> {
  const { hostname, protocol } = new URL(url);
  try {
    if (hostname !== openedHost) {
      if (protocol !== "https:" || !isPublicPage(url)) {
        return undefined;
      }
      const addresses = await within(
        FETCH_TIMEOUT_MS,
        deps.resolveHost(hostname),
      );
      if (
        !addresses?.length ||
        !addresses.every((address) => isPublicAddress(address))
      ) {
        return undefined;
      }
    }
    return await iconOf(
      await ask(url, deps, { redirect: isSvgUrl(url) ? "error" : "follow" }),
    );
  } catch {
    return undefined;
  }
}

/** What a promise comes to, when it does in time. */
async function within<T>(ms: number, promise: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** An address outside this computer and its network. */
function isPublicAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const plain = mapped ?? address;
  if (plain.includes(":")) {
    // Everything a site on the internet has is in 2000::/3.
    return /^[23][0-9a-f]{3}:/i.test(plain);
  }
  return isPublicPage(`https://${plain}/`);
}

function isSvgUrl(url: string) {
  return /\.svg$/i.test(URL.parse(url)?.pathname ?? "");
}

/**
 * The host whose icon a host wears. Every page hosted at
 * `<id>.instrument.page` is a host of its own that no icon service knows, and
 * every one names the same icon, so each wears the pages host's.
 */
function iconSiteOf(host: string): string {
  return host.endsWith(`.${PAGES_DOMAIN}`) ? PAGES_DOMAIN : host;
}

/** A host an icon is kept for: a name, and not this machine's. */
function isSiteIconHost(host: string): boolean {
  return (
    HOST_PATTERN.test(host) &&
    host !== "localhost" &&
    !host.endsWith(".localhost") &&
    !/^[\d.]+$/.test(host)
  );
}

async function keep(
  host: string,
  slot: Slot,
  { bytes, type }: SiteIcon,
  ttl: number,
  deps: Deps,
) {
  await fs.mkdir(deps.dir, { recursive: true });
  await writeWhole(bytesPath(host, slot, deps.dir), bytes);
  await writeStored(host, slot, { at: deps.now(), ttl, type }, deps.dir);
}

async function readIcon(
  host: string,
  slot: Slot,
  dir: string,
): Promise<SiteIcon | undefined> {
  const stored = await readStored(host, slot, dir);
  if (stored?.type === undefined) {
    return undefined;
  }
  try {
    const bytes = await fs.readFile(bytesPath(host, slot, dir));
    return { bytes, type: stored.type };
  } catch {
    return undefined;
  }
}

async function readStored(
  host: string,
  slot: Slot,
  dir: string,
): Promise<Stored | undefined> {
  try {
    const parsed = StoredSchema.safeParse(
      JSON.parse(await fs.readFile(metaPath(host, slot, dir), "utf8")),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

async function writeStored(
  host: string,
  slot: Slot,
  stored: Stored,
  dir: string,
) {
  await fs.mkdir(dir, { recursive: true });
  await writeWhole(metaPath(host, slot, dir), JSON.stringify(stored));
}

/** Written to a temp name and moved into place, so a reader never sees half. */
async function writeWhole(target: string, content: Buffer | string) {
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, content);
  await fs.rename(temporary, target);
}

// A host has no underscore in it, so no host's files are another's.
function metaPath(host: string, slot: Slot, dir: string) {
  return path.join(dir, `${host}_${slot}.kept.json`);
}

function bytesPath(host: string, slot: Slot, dir: string) {
  return path.join(dir, `${host}_${slot}.icon`);
}
