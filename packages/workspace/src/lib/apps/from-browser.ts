import {
  type AppCatalogEntry,
  catalogEntryFinder,
  getAppCatalog,
  isPathWithin,
} from "./catalog";
import { catalogWayIn } from "./way-in";

/** A page the person visited in the in-app browser, or an origin keeping site data there, and when it was last used where that is known. */
export interface UsedAddress {
  address: string;
  /** Epoch ms. */
  at?: number;
}

/** Whether an entry is reached only through the Mac's own app, which no site stands for, even where the directory names its maker's. */
function isMacAppOnly(entry: AppCatalogEntry): boolean {
  return (
    entry.interfaces.length > 0 &&
    entry.interfaces.every((surface) => surface.format === "mac-app")
  );
}

/** The hosts an entry names as its own: its domain and its web app's. */
function ownHosts(entry: AppCatalogEntry): string[] {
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
 * only through a Mac app has no site to be used on, and the directory's
 * hidden entries (documentation servers and the like) are left out, as its
 * listing leaves them.
 */
export function catalogEntriesFromBrowser(
  used: readonly UsedAddress[],
  catalog: readonly AppCatalogEntry[] = getAppCatalog(),
): { host: string; slug: string }[] {
  const entries = catalog.filter(
    (entry) => entry.tier !== "hidden" && !isMacAppOnly(entry),
  );
  // The directory is read once, so a page costs a lookup by its host.
  const entryAt = catalogEntryFinder(entries);
  const entryAbove = entryAboveFinder(entries);
  const found = new Map<string, { at: number; host: string }>();
  for (const { address, at = 0 } of used) {
    const url = URL.parse(address);
    if (!url?.hostname) {
      continue;
    }
    const entry = entryAt(url) ?? entryAbove(url.hostname);
    const seen = entry === undefined ? undefined : found.get(entry.slug);
    if (entry !== undefined && (seen === undefined || at > seen.at)) {
      found.set(entry.slug, { at, host: url.hostname });
    }
  }
  return [...found]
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
 * own site, whose signed-in web app the page is in, by its host and path
 * (`home`, else its domain). The vendor's other hosts, its marketing site
 * among them where the web app is elsewhere, offer nothing, and neither does
 * a host below the web app's. A service that takes a key or runs a server
 * here is never offered, since a press cannot finish connecting it.
 */
export function catalogEntryOfferedAt(
  address: string,
  catalog: readonly AppCatalogEntry[] = getAppCatalog(),
): AppCatalogEntry | undefined {
  const url = URL.parse(address);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return undefined;
  }
  const entry = catalogEntryFinder(
    catalog.filter(
      (candidate) =>
        candidate.tier !== "hidden" &&
        !isMacAppOnly(candidate) &&
        (connectsBySignIn(candidate) || catalogWayIn(candidate).kind === "web"),
    ),
  )(url);
  const app =
    entry === undefined
      ? null
      : URL.parse(entry.home ?? `https://${entry.domain}`);
  return app !== null &&
    app.host === url.host &&
    isPathWithin(url.pathname, app.pathname)
    ? entry
    : undefined;
}
