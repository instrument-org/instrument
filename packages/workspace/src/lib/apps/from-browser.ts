import {
  type AppCatalogEntry,
  catalogEntryExtension,
  catalogEntryFinder,
  getAppCatalog,
  isDesktopAppOnly,
} from "./catalog";
import { catalogWayIn } from "./way-in";
import { withoutWww } from "@instrument-org/shared";

/** A page the person visited in the in-app browser, or an origin keeping site data there, and when it was last used where that is known. */
export interface UsedAddress {
  address: string;
  /** Epoch ms. */
  at?: number;
}

/** The hosts an entry names as its own: its domain and its web app's. */
function ownHosts(entry: AppCatalogEntry): string[] {
  if (entry.homePathOnly) return [];
  const home = entry.home === undefined ? undefined : URL.parse(entry.home);
  return [entry.domain, ...(home ? [home.hostname] : [])];
}

/**
 * Finds the entry a host sits under: the one whose own host it is below, the
 * nearest winning (`console.cloud.shop.com` is Shop Cloud's at
 * `cloud.shop.com`, not Shop's at `shop.com`), and none where two are as
 * near. Never the reverse: `amazon.com` is under no entry of `aws.amazon.com`.
 */
function entryAboveFinder(
  entries: readonly AppCatalogEntry[],
): (host: string) => AppCatalogEntry | undefined {
  const owners = new Map<string, Set<AppCatalogEntry>>();
  for (const entry of entries) {
    for (const own of ownHosts(entry)) {
      owners.set(own, (owners.get(own) ?? new Set()).add(entry));
    }
  }
  return (host) => {
    // The hosts above it, nearest first.
    for (
      let dot = host.indexOf(".");
      dot !== -1;
      dot = host.indexOf(".", dot + 1)
    ) {
      const nearest = owners.get(host.slice(dot + 1));
      if (nearest !== undefined) {
        return nearest.size === 1 ? [...nearest][0] : undefined;
      }
    }
    return undefined;
  };
}

/**
 * The directory's services the person uses in the in-app browser, most
 * recently used first, each with the host it was used on: an address is a
 * service's where `catalogEntryAt` finds one (its web app, or the one entry
 * on its host), or else where it sits under one entry's own host. A site
 * many services share (`google.com`) answers none of them, a service reached
 * only through a Mac app or a Chrome extension has no site to be used on, and the directory's
 * hidden entries (documentation servers and the like) are left out, as its
 * listing leaves them. A service counts once it was used on `minDays`
 * different days on this computer's clock, an address with no time counting
 * as one day.
 */
export function catalogEntriesFromBrowser(
  used: readonly UsedAddress[],
  {
    catalog = getAppCatalog(),
    minDays = 1,
  }: { catalog?: readonly AppCatalogEntry[]; minDays?: number } = {},
): { host: string; slug: string }[] {
  const entries = catalog.filter(
    (entry) =>
      entry.tier !== "hidden" &&
      !isDesktopAppOnly(entry) &&
      catalogEntryExtension(entry) === undefined,
  );
  // The directory is read once, so a page costs a lookup by its host.
  const entryAt = catalogEntryFinder(entries);
  const entryAbove = entryAboveFinder(entries);
  const found = new Map<
    string,
    { at: number; days: Set<string>; host: string }
  >();
  for (const { address, at } of used) {
    const url = URL.parse(address);
    if (!url?.hostname) {
      continue;
    }
    const entry = entryAt(url) ?? entryAbove(url.hostname);
    if (entry === undefined) {
      continue;
    }
    const day = at === undefined ? "" : new Date(at).toDateString();
    const seen = found.get(entry.slug);
    if (seen === undefined) {
      found.set(entry.slug, {
        at: at ?? 0,
        days: new Set([day]),
        host: url.hostname,
      });
      continue;
    }
    seen.days.add(day);
    if ((at ?? 0) > seen.at) {
      seen.at = at ?? 0;
      seen.host = url.hostname;
    }
  }
  return [...found]
    .filter(([, { days }]) => days.size >= minDays)
    .toSorted(([, a], [, b]) => b.at - a.at)
    .map(([slug, { host }]) => ({ host, slug }));
}

/**
 * Whether the directory connects an entry with nothing from the person but
 * a sign-in, or nothing at all, and the app can tell it worked: a hosted
 * server signed in to or open to all, or an API Instrument's own client
 * signs in to, whose guide the directory has. Never a key, a server that
 * runs here, the Mac's own app, or a site signed in to on the web, whose
 * connection rests on the person's word.
 */
function connectsBySignIn(entry: AppCatalogEntry): boolean {
  const way = catalogWayIn(entry);
  if (way.kind === "mcp") {
    return way.auth === undefined || way.auth === "none";
  }
  return (
    way.kind === "api" &&
    way.auth === "oauth" &&
    way.test !== undefined &&
    entry.apiGuide !== undefined
  );
}

/**
 * The directory's service to offer on a page in the in-app browser, when
 * there is one: a service `connectsBySignIn` connects or one worked on its
 * own site, whose site the page is anywhere on. The entry whose web app or
 * domain names the page's host most exactly wins, so `drive.google.com` is
 * Drive's; where two name it equally, neither is offered. A service that
 * takes a key or runs a server here is never offered, since a press cannot
 * finish connecting it.
 */
export function catalogEntryOfferedAt(
  address: string,
  catalog: readonly AppCatalogEntry[] = getAppCatalog(),
): AppCatalogEntry | undefined {
  const url = URL.parse(address);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return undefined;
  }
  const offered = catalog.filter(
    (candidate) =>
      candidate.tier !== "hidden" &&
      !isDesktopAppOnly(candidate) &&
      (connectsBySignIn(candidate) || catalogWayIn(candidate).kind === "web"),
  );
  const atWebApp = catalogEntryFinder(offered)(url);
  if (atWebApp !== undefined) {
    return atWebApp;
  }
  let best: { entries: Set<AppCatalogEntry>; length: number } | undefined;
  for (const entry of offered) {
    for (const host of ownHosts(entry)) {
      const site = withoutWww(host);
      if (url.hostname !== site && !url.hostname.endsWith(`.${site}`)) {
        continue;
      }
      if (best === undefined || site.length > best.length) {
        best = { entries: new Set([entry]), length: site.length };
      } else if (site.length === best.length) {
        best.entries.add(entry);
      }
    }
  }
  return best?.entries.size === 1 ? [...best.entries][0] : undefined;
}
