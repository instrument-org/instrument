import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import type { HistoryPage } from "./history-store";
import { isSearchResultsPage } from "@/shared/search-engines";
import { withoutWww } from "@instrument-org/shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_LIMIT = 12;
const HOST_LIMIT = 2;
const FREQUENT_LIMIT = 6;

/** A directory service as Frequently visited names a site by it; one with no home names none. */
type StartService = { home?: string | undefined; name: string };

/** A service's home as a full address and as a path with no `/` at its end. */
type ServiceHome = { home: string; name: string; path: string };

/**
 * What Frequently visited names sites by: the directory's services, and
 * what names a site no service is on from its pages' titles
 * (`siteNameOfTitles`, passed in so history loads no domain list before
 * the first window).
 */
export type StartNaming = {
  nameSite: (host: string, titles: readonly string[]) => string;
  services: readonly StartService[];
};

/** A frequently visited site: the page its tile opens, and what the site is called. */
type FrequentSite = HistoryPage & { name: string };

/**
 * The browser start's selections over existing history; nothing is written.
 * The hosts of `appSites`, the person's own apps' sites, are left out of
 * the frequent sites, which the start page's line of apps already opens.
 *
 * A frequent site is a host the person visited on two or more days of the
 * last thirty (`siteKeyOf` folding its mobile host into it), ranked by
 * those days with recent ones weighing more (`recencyOf`), leaving out visits that are part of signing in
 * (`isSignInStep`), loopback hosts, and a host whose visits are mostly an
 * engine's search results. Its tile opens, and is named by, the service
 * whose home is on that host (`serviceOn`); else it opens a page the person
 * returns to on nearly every day of the site's, else the host's own root,
 * and is named by the site's titles (`nameSite`).
 */
export function readStartPages(
  database: DatabaseSync,
  excludedUrls: readonly string[],
  now: number,
  appSites: readonly string[] = [],
  { nameSite, services }: StartNaming = {
    nameSite: (host) => host,
    services: [],
  },
): { frequent: FrequentSite[]; recent: HistoryPage[] } {
  const excluded = new Set(excludedUrls);
  const appHosts = new Set(appSites.map((site) => siteKeyOf(hostnameOf(site))));
  const recent: HistoryPage[] = [];
  const hostCounts = new Map<string, number>();
  // Iterate past a crowded host until the list is full or history runs out.
  const pages = database.prepare(
    "SELECT url, title, favicon, last_visit, visit_count, typed_count FROM urls WHERE hidden = 0 ORDER BY last_visit DESC, url ASC",
  );
  for (const row of pages.iterate()) {
    const page = pageOf(row);
    const host = hostnameOf(page.url);
    if (excluded.has(page.url) || !host) {
      continue;
    }
    const count = hostCounts.get(host) ?? 0;
    if (count >= HOST_LIMIT) {
      continue;
    }
    recent.push(page);
    hostCounts.set(host, count + 1);
    if (recent.length === RECENT_LIMIT) {
      break;
    }
  }

  // Group visits by URL and local calendar day before combining hostnames:
  // distinct days must count once even when several pages share a host.
  const days = database.prepare(`
    SELECT urls.url, urls.title, urls.favicon, urls.visit_count, urls.typed_count,
      date(visits.at / 1000, 'unixepoch', 'localtime') AS day,
      max(visits.at) AS last_visit, max(visits.transition = 'typed') AS explicit
    FROM visits JOIN urls ON urls.id = visits.url_id
    WHERE visits.actor = 'user' AND visits.hidden_by IS NULL
      AND visits.at >= ? AND visits.at <= ?
    GROUP BY urls.id, day
  `);
  const hidden = new Set(
    database
      .prepare("SELECT host FROM frequent_hidden")
      .all()
      .map((row) => siteKeyOf(String(row.host))),
  );
  const hosts = new Map<string, Site>();
  for (const row of days.iterate(now - 30 * DAY_MS, now)) {
    const page = pageOf(row);
    const address = URL.parse(page.url);
    const host = siteKeyOf(hostnameOf(page.url));
    if (
      excluded.has(page.url) ||
      !host ||
      !address ||
      hidden.has(host) ||
      appHosts.has(host) ||
      isLoopback(address.hostname) ||
      isSignInStep(address)
    ) {
      continue;
    }
    const site = hosts.get(host) ?? {
      at: page.at,
      days: new Set<string>(),
      explicitDays: new Set<string>(),
      pages: new Map<string, RankedPage>(),
      score: 0,
      searchRows: 0,
      rows: 0,
    };
    hosts.set(host, site);
    site.rows += 1;
    // An engine's results count against the host but never toward it.
    if (isSearchResultsPage(address)) {
      site.searchRows += 1;
      continue;
    }
    const destination = site.pages.get(page.url) ?? {
      days: new Set<string>(),
      explicitDays: new Set<string>(),
      page,
    };
    const day = String(row.day);
    if (!site.days.has(day)) {
      site.score += recencyOf(day, now);
    }
    site.days.add(day);
    destination.days.add(day);
    if (Number(row.explicit) > 0) {
      site.explicitDays.add(day);
      destination.explicitDays.add(day);
    }
    site.at = Math.max(site.at, page.at);
    if (page.at > destination.page.at) {
      destination.page = page;
    }
    site.pages.set(page.url, destination);
  }
  const stored = database.prepare(
    "SELECT url, title, favicon, last_visit, visit_count, typed_count FROM urls WHERE url = ? AND hidden = 0",
  );
  const chosen: { host: string; page: HistoryPage; service?: ServiceHome }[] =
    [];
  const ranked = [...hosts.entries()]
    .filter(
      ([, site]) => site.days.size >= 2 && site.searchRows * 2 <= site.rows,
    )
    .toSorted(
      ([hostA, a], [hostB, b]) =>
        b.score - a.score ||
        b.explicitDays.size - a.explicitDays.size ||
        b.at - a.at ||
        hostA.localeCompare(hostB),
    );
  const homesOn = serviceHomesByHost(services);
  for (const [host, site] of ranked) {
    const [best] = [...site.pages.values()].toSorted(
      (a, b) =>
        b.days.size - a.days.size ||
        b.explicitDays.size - a.explicitDays.size ||
        b.page.at - a.page.at ||
        a.page.url.localeCompare(b.page.url),
    );
    if (!best) {
      continue;
    }
    const service = serviceOn(site, homesOn.get(host) ?? []);
    const returnedTo =
      best.days.size >= 3 &&
      best.days.size >= RETURN_SHARE * site.days.size &&
      URL.parse(best.page.url)?.search === ""
        ? best.page.url
        : undefined;
    const url =
      service?.home ??
      returnedTo ??
      `${URL.parse(best.page.url)?.origin ?? ""}/`;
    // The bookmarks bar already opens it.
    if (excluded.has(url)) {
      continue;
    }
    const row = stored.get(url);
    const landing: HistoryPage = row
      ? pageOf(row)
      : { at: site.at, title: "", typedCount: 0, url, visitCount: 0 };
    const favicon =
      landing.favicon ??
      [...site.pages.values()]
        .toSorted((a, b) => b.page.at - a.page.at)
        .find((each) => each.page.favicon !== undefined)?.page.favicon;
    chosen.push({
      host,
      page: { ...landing, ...(favicon === undefined ? {} : { favicon }) },
      ...(service ? { service } : {}),
    });
    if (chosen.length === FREQUENT_LIMIT) {
      break;
    }
  }
  const titles = titlesOn(
    database,
    chosen.filter(({ service }) => !service).map(({ host }) => host),
  );
  const frequent = chosen.map(({ host, page, service }) => ({
    ...page,
    name: service?.name ?? nameSite(host, titles.get(host) ?? []),
  }));
  return { frequent, recent };
}

/** How many of a site's days a page needs to be the one its tile opens. */
const RETURN_SHARE = 0.75;

type Site = {
  at: number;
  days: Set<string>;
  explicitDays: Set<string>;
  pages: Map<string, RankedPage>;
  /** Its days, each weighed by how recent it is (`recencyOf`). */
  score: number;
  /** The site's visits, by page and day, and how many of them were an engine's results. */
  rows: number;
  searchRows: number;
};

const serviceHomes = new WeakMap<
  readonly StartService[],
  ReadonlyMap<string, readonly ServiceHome[]>
>();

/** Each host's services by where their homes are, in the order given, read once for each list of services. */
function serviceHomesByHost(services: readonly StartService[]) {
  const known = serviceHomes.get(services);
  if (known !== undefined) {
    return known;
  }
  const byHost = new Map<string, ServiceHome[]>();
  for (const { home: address, name } of services) {
    const home = address === undefined ? null : URL.parse(address);
    const host = home === null ? undefined : siteKeyOf(hostnameOf(home.href));
    if (home === null || host === undefined) {
      continue;
    }
    const homes = byHost.get(host) ?? [];
    byHost.set(host, homes);
    homes.push({
      home: home.href,
      name,
      path: home.pathname.replace(/\/+$/, ""),
    });
  }
  serviceHomes.set(services, byHost);
  return byHost;
}

/**
 * Of the services whose home is on a site's host exactly (`homes`), the one
 * whose home is the host's root or which the person visited a page under, so
 * a home deep in a shared host (a map under a search engine's host) names
 * that host only for someone who uses it. The one the person visited most
 * under wins, the deeper home on a tie.
 */
function serviceOn(
  site: Site,
  homes: readonly ServiceHome[],
): ServiceHome | undefined {
  if (homes.length === 0) {
    return undefined;
  }
  const visited = [...site.pages.values()].flatMap((each) => {
    const address = URL.parse(each.page.url);
    return address ? [{ days: each.days, path: address.pathname }] : [];
  });
  const [chosen] = homes
    .flatMap((service) => {
      const { path } = service;
      const days = new Set(
        visited
          .filter(
            (each) => each.path === path || each.path.startsWith(`${path}/`),
          )
          .flatMap((each) => [...each.days]),
      );
      return path === "" || days.size > 0 ? [{ days: days.size, service }] : [];
    })
    .toSorted(
      (a, b) =>
        b.days - a.days || b.service.path.length - a.service.path.length,
    );
  return chosen?.service;
}

/** Every stored title of a page on each of `hosts`, www, mobile hosts and scheme folded. */
function titlesOn(
  database: DatabaseSync,
  hosts: readonly string[],
): Map<string, string[]> {
  const titles = new Map<string, string[]>();
  if (hosts.length === 0) {
    return titles;
  }
  const patterns = hosts.flatMap((host) => {
    const escaped = host.replaceAll(/[\\%_]/gu, (char) => `\\${char}`);
    return ["http://", "https://"].flatMap((scheme) =>
      ["", "www.", ...MOBILE_PREFIXES].map(
        (prefix) => `${scheme}${prefix}${escaped}/%`,
      ),
    );
  });
  const rows = database
    .prepare(
      `SELECT url, title FROM urls WHERE hidden = 0 AND title != '' AND (${patterns
        .map(() => "url LIKE ? ESCAPE '\\'")
        .join(" OR ")})`,
    )
    .all(...patterns);
  const wanted = new Set(hosts);
  for (const row of rows) {
    const host = siteKeyOf(hostnameOf(String(row.url)));
    if (host !== undefined && wanted.has(host)) {
      titles.set(host, [...(titles.get(host) ?? []), String(row.title)]);
    }
  }
  return titles;
}

/**
 * Whether a page is a step of signing in rather than a place: an OAuth
 * authorization request (`client_id` with `redirect_uri` or
 * `response_type`), its callback (`code` with `state`), a SAML message, or
 * a page carrying the address to go on to once signed in as a parameter
 * (`continue=https://…`, `return_to=https://…`).
 */
export function isSignInStep(page: URL): boolean {
  const query = page.searchParams;
  return (
    (query.has("client_id") &&
      (query.has("redirect_uri") || query.has("response_type"))) ||
    (query.has("code") && query.has("state")) ||
    query.has("SAMLRequest") ||
    query.has("SAMLResponse") ||
    [...query.values()].some((value) => /^https?:\/\//iu.test(value))
  );
}

/** Whether a hostname is this computer's own: localhost, its subdomains, 127.0.0.0/8, ::1 or 0.0.0.0. A `.local` name is another device on the network. */
function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127(?:\.\d{1,3}){3}$/u.test(host) ||
    host === "[::1]" ||
    host === "0.0.0.0"
  );
}

type RankedPage = {
  days: Set<string>;
  explicitDays: Set<string>;
  page: HistoryPage;
};

function pageOf(row: Record<string, SQLOutputValue>): HistoryPage {
  return {
    at: Number(row.last_visit),
    ...(typeof row.favicon === "string" ? { favicon: row.favicon } : {}),
    title: String(row.title),
    typedCount: Number(row.typed_count),
    url: String(row.url),
    visitCount: Number(row.visit_count),
  };
}

/** The host prefixes of a site's mobile pages, folded into the site as Chromium's most visited sites fold them. */
const MOBILE_PREFIXES = ["m.", "mobile.", "touch."];

/**
 * The host Frequently visited counts a page's visits toward: its host with
 * a mobile prefix taken off, so `m.example.com` and `example.com` are one
 * site. A prefix is kept where the rest would be a single label.
 */
function siteKeyOf(host: string | undefined): string | undefined {
  const prefix = MOBILE_PREFIXES.find(
    (each) => host?.startsWith(each) && host.slice(each.length).includes("."),
  );
  return prefix === undefined ? host : host?.slice(prefix.length);
}

/**
 * How much a day of visits weighs toward a site's place: 3 today, 2 a week
 * ago and about 1.4 a month ago, Chromium's curve for most visited sites
 * (`SegmentScorer::RecencyFactorClassic`), so a site used this week passes
 * one used as often last month. `day` is a local calendar date.
 */
export function recencyOf(day: string, now: number): number {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const today = new Date(now);
  const daysAgo = Math.max(
    0,
    Math.round(
      (new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate(),
      ).getTime() -
        new Date(year, month - 1, date).getTime()) /
        DAY_MS,
    ),
  );
  return 1 + 2 / (1 + daysAgo / 7);
}

/** The site a page is on, as the start groups and names it; nothing for a page off the web. */
export function hostnameOf(url: string) {
  const parsed = URL.parse(url);
  return parsed?.protocol === "http:" || parsed?.protocol === "https:"
    ? withoutWww(parsed.hostname)
    : undefined;
}
