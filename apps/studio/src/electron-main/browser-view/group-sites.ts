import type {
  BrowserSite,
  UsedAddress,
} from "@instrument-org/workspace/electron";
import { getDomain } from "tldts";

/** Where a site keeps data in the browser profile besides its cookies. */
type SiteDataKind = BrowserSite["siteData"][number];

/** What the browser profile, its history and the workspace's apps say, before it is grouped by site. */
export interface SiteReads {
  /** The workspace's own apps, by the address each reaches. */
  apps: { slug: string; url: string }[];
  /** Cookies by the host they were set for, a domain cookie's with its leading dot. */
  cookies: { count: number; host: string }[];
  /** Origins keeping site data, and where. */
  siteData: { kind: SiteDataKind; origin: string }[];
  /** Pages visited, by address and who visited them: how often and when last. */
  visits: readonly {
    actor: "agent" | "user";
    /** Whether every one of these visits opened the page from its app in Instrument. */
    appHomeOnly: boolean;
    at: number;
    count: number;
    url: string;
  }[];
}

/**
 * The site a host is on: its registrable domain (`google.com` for
 * `mail.google.com`, `someone.github.io` for itself), or the host itself
 * where it has none (`localhost`, an IP address).
 */
function siteOfHost(host: string): string {
  const bare = host.replace(/^\./, "");
  return getDomain(bare, { allowPrivateDomains: true }) ?? bare;
}

/**
 * The origin an IndexedDB folder of a Chromium profile is named for:
 * `https_www.example.com_0.indexeddb.leveldb` is `https://www.example.com`,
 * a port other than 0 kept. Nothing for any other folder.
 */
export function indexedDbOrigin(folder: string): string | undefined {
  const named = /^(https?)_(.+)_(\d+)\.indexeddb\.(?:blob|leveldb)$/.exec(
    folder,
  );
  const [, scheme, host, port] = named ?? [];
  if (scheme === undefined || host === undefined || port === undefined) {
    return undefined;
  }
  return `${scheme}://${host}${port === "0" ? "" : `:${port}`}`;
}

/**
 * The origin a Local Storage key of a Chromium profile is the record of
 * (`META:https://example.com`), when it is a site's own: a key a frame
 * keeps under another site's page (`…^0https://other.com`) is that page's
 * business, not a sign the site was used.
 */
export function localStorageOrigin(key: string): string | undefined {
  const origin = key.slice("META:".length);
  return /^https?:\/\/[^/^]+$/.test(origin) ? origin : undefined;
}

/**
 * Whether the browser keeps anything (a cookie, site data or a visit) on the
 * site of one of `addresses`, where a sign-in to it would be. True when no
 * address names a site, since nothing then rules a sign-in out.
 */
export function keepsAnythingFor(
  reads: Omit<SiteReads, "apps">,
  addresses: readonly string[],
): boolean {
  const wanted = new Set(
    addresses.flatMap((address) => {
      const url = URL.parse(address);
      return url?.hostname ? [siteOfHost(url.hostname)] : [];
    }),
  );
  return (
    wanted.size === 0 ||
    groupSites({ ...reads, apps: [] }).some((site) => wanted.has(site.site))
  );
}

/**
 * The reads grouped by site: each site's cookies, its visits by the user and
 * by agents and when the user last visited it, the data it keeps, its hosts
 * visited or keeping data, and the workspace's apps whose own address is on
 * it. A site with only an app on it has no row. When a cookie was last sent
 * is no sign the user used its site, since it goes with every page that
 * embeds the site.
 */
export function groupSites(reads: SiteReads): BrowserSite[] {
  const rows = new Map<
    string,
    BrowserSite & { hostSet: Set<string>; kinds: Set<SiteDataKind> }
  >();
  const rowOf = (host: string) => {
    const site = siteOfHost(host);
    let row = rows.get(site);
    if (row === undefined) {
      row = {
        cookies: 0,
        hostSet: new Set(),
        hosts: [],
        kinds: new Set(),
        setUpAs: [],
        site,
        siteData: [],
        visits: { agent: 0, user: 0 },
      };
      rows.set(site, row);
    }
    return row;
  };
  for (const { count, host } of reads.cookies) {
    if (host.replace(/^\./, "") === "") {
      continue;
    }
    rowOf(host).cookies += count;
  }
  for (const { actor, at, count, url } of reads.visits) {
    const host = URL.parse(url)?.hostname;
    if (!host) {
      continue;
    }
    const row = rowOf(host);
    row.visits[actor] += count;
    row.hostSet.add(host);
    if (actor === "user" && (row.usedAt === undefined || at > row.usedAt)) {
      row.usedAt = at;
    }
  }
  for (const { kind, origin } of reads.siteData) {
    const host = URL.parse(origin)?.hostname;
    if (!host) {
      continue;
    }
    const row = rowOf(host);
    row.kinds.add(kind);
    row.hostSet.add(host);
  }
  for (const { slug, url } of reads.apps) {
    const host = URL.parse(url)?.hostname;
    const row = host ? rows.get(siteOfHost(host)) : undefined;
    row?.setUpAs.push(slug);
  }
  return [...rows.values()].map(({ hostSet, kinds, ...row }) => ({
    ...row,
    hosts: [...hostSet].toSorted(),
    setUpAs: row.setUpAs.toSorted(),
    siteData: (["IndexedDB", "Local Storage"] as const).filter((kind) =>
      kinds.has(kind),
    ),
  }));
}

/**
 * What the user used in the in-app browser, for the directory's services
 * the Apps page offers from it: the pages they visited, each with when last.
 * An agent's visits are its work, a page opened only from its app in
 * Instrument was looked at rather than used, and site data alone can't say
 * who browsed there, so none of those count.
 */
export function usedByUser({
  visits,
}: Pick<SiteReads, "visits">): UsedAddress[] {
  return visits
    .filter((visit) => visit.actor === "user" && !visit.appHomeOnly)
    .map(({ at, url }) => ({ address: url, at }));
}
