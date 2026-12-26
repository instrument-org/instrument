import {
  type BrowserSite,
  splitWay,
  type UsedAddress,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { browserSession } from "./browsing-data";
import {
  groupSites,
  indexedDbOrigin,
  keepsAnythingFor,
  localStorageOrigin,
  type SiteReads,
} from "./group-sites";
import { configureGuestSession, sessionCookiesRestored } from "./guest-session";
import { getHistoryStore } from "./history-store";
import { levelDbKeys } from "./leveldb-keys";
import { log } from "./log";
import { browserSessionDir } from "@/electron-main/lib/main-place";
import { hostClient } from "@/electron-main/lib/workspace-host-client";

/** Milliseconds from 1601, where Chromium counts its times from, to 1970. */
const CHROMIUM_EPOCH_MS = 11_644_473_600_000;

/**
 * Where a profile's cookie database can be, first found first: `Network/`,
 * where Chromium's network service keeps it (always under Windows' network
 * sandbox), then the profile's own folder.
 */
const COOKIE_DATABASES = [path.join("Network", "Cookies"), "Cookies"];

/**
 * The browser's cookies counted by the host each was set for, expired ones
 * left out: read from the profile's cookie database once the session has
 * written out what it holds, and never a cookie's name or value. Where the
 * database can't be found or opened (another process holding it locked),
 * the session's own list.
 */
async function cookieCounts(profileDir: string): Promise<SiteReads["cookies"]> {
  const session = configureGuestSession(profileDir);
  await session.cookies.flushStore();
  try {
    const file = COOKIE_DATABASES.map((name) =>
      path.join(profileDir, name),
    ).find((candidate) => fs.existsSync(candidate));
    if (file === undefined) {
      throw new Error("The profile has no cookie database");
    }
    const database = new DatabaseSync(file, { readOnly: true });
    try {
      // Chromium's times are microseconds since 1601, more than a number
      // holds exactly, so the query makes them milliseconds.
      return database
        .prepare(
          "SELECT host_key AS host, count(*) AS count FROM cookies WHERE has_expires = 0 OR expires_utc / 1000 > ? GROUP BY host_key",
        )
        .all(Date.now() + CHROMIUM_EPOCH_MS)
        .map((row) => ({ count: Number(row.count), host: String(row.host) }));
    } finally {
      database.close();
    }
  } catch (error) {
    log.warn("Counted cookies from the session, not its database", error);
    const counts = new Map<string, number>();
    for (const { domain } of await session.cookies.get({})) {
      if (domain) {
        counts.set(domain, (counts.get(domain) ?? 0) + 1);
      }
    }
    return [...counts].map(([host, count]) => ({ count, host }));
  }
}

/** The origins keeping data in the profile: its IndexedDB folders, and its Local Storage records. */
async function siteDataOrigins(
  profileDir: string,
): Promise<SiteReads["siteData"]> {
  const [folders, keys] = await Promise.all([
    // A profile no page has kept a database in yet has no folder.
    fs.promises
      .readdir(path.join(profileDir, "IndexedDB"))
      .catch((): string[] => []),
    levelDbKeys(path.join(profileDir, "Local Storage", "leveldb"), "META:"),
  ]);
  return [
    ...folders.flatMap((folder) => {
      const origin = indexedDbOrigin(folder);
      return origin === undefined
        ? []
        : [{ kind: "IndexedDB" as const, origin }];
    }),
    ...keys.flatMap((key) => {
      const origin = localStorageOrigin(key);
      return origin === undefined
        ? []
        : [{ kind: "Local Storage" as const, origin }];
    }),
  ];
}

/**
 * The workspace's own apps by each address it is reached at, its further
 * ways' included; a server or a command that runs here reaches none.
 */
async function appAddresses(): Promise<SiteReads["apps"]> {
  const { appStore } = hostClient().internal;
  const [{ apps }, ways] = await Promise.all([
    appStore.listApps(),
    appStore.listWays(),
  ]);
  return [...apps, ...ways].flatMap(({ manifest, slug }) =>
    manifest.type === "mcp-local" || manifest.type === "cli"
      ? []
      : [{ slug: splitWay(slug).app, url: manifest.url }],
  );
}

/**
 * Every site the in-app browser has cookies, site data or visits for, as
 * `window sites` lists them (`readBrowserSites` on the workspace's config).
 * Read when asked, never kept.
 */
export async function browserSites(): Promise<BrowserSite[]> {
  const profileDir = browserSessionDir();
  const [cookies, apps, siteData] = await Promise.all([
    cookieCounts(profileDir),
    appAddresses(),
    siteDataOrigins(profileDir),
  ]);
  return groupSites({
    apps,
    cookies,
    siteData,
    visits: getHistoryStore().visitedPages(),
  });
}

/**
 * Whether the in-app browser keeps anything for the sites of `addresses`
 * (`browserHasSiteData` on the workspace's config): a cookie, read from the
 * live session so the session cookies kept across a quit count, Local
 * Storage, IndexedDB or a visit in its history.
 */
export async function browserHasSiteData(
  addresses: readonly string[],
): Promise<boolean> {
  await sessionCookiesRestored();
  const [live, siteData] = await Promise.all([
    browserSession().cookies.get({}),
    siteDataOrigins(browserSessionDir()),
  ]);
  return keepsAnythingFor(
    {
      cookies: live.map(({ domain = "" }) => ({ count: 1, host: domain })),
      siteData,
      visits: getHistoryStore().visitedPages(),
    },
    addresses,
  );
}

/**
 * The pages the person used in the in-app browser since `since` (epoch ms),
 * once per day they did, for the directory's services the Apps page offers
 * from it (`personVisitDays`). An agent's visits are its work, a page opened
 * from its app in Instrument was looked at rather than used, and site data
 * alone can't say who browsed there, so none of those count.
 */
export function usedInBrowser(since: number): UsedAddress[] {
  return getHistoryStore()
    .personVisitDays(since)
    .map(({ at, url }) => ({ address: url, at }));
}
