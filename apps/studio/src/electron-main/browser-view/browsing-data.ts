import { getBrowserSessionDir } from "@instrument-org/workspace/electron";
import { getExternalAppLinksStore } from "@/electron-main/stores/workspace/external-app-links";
import { type Cookie, type Session } from "electron";
import { getDomain } from "tldts";

import { configureGuestSession } from "./guest-session";
import { clearHoverPictures } from "@/electron-main/windows/hover-pictures";
import { forgetSiteCapture } from "./page-capture";
import { keepOnlyPageThumbnails } from "./page-thumbnails";
import { forgetSessionCookies } from "./session-cookies";

/** The in-app browser's session, opened if no page has opened it yet this run. */
export function browserSession(): Session {
  return configureGuestSession(getBrowserSessionDir());
}

/**
 * Every storage a site keeps in the browser besides the HTTP cache, which is
 * what "cookies and other site data" means in a browser's own clearing
 * dialog.
 */
const SITE_STORAGES = [
  "cachestorage",
  "cookies",
  "filesystem",
  "indexdb",
  "localstorage",
  "serviceworkers",
] as const;

/**
 * The sites holding cookies, each named once by its registrable domain
 * (`accounts.google.com` and `.google.com` are both `google.com`), most
 * cookies first.
 */
export function cookieSitesOf(cookies: Pick<Cookie, "domain">[]): string[] {
  const counts = new Map<string, number>();
  for (const { domain } of cookies) {
    const site = registrableDomainOf(domain ?? "");
    if (!site) {
      continue;
    }
    counts.set(site, (counts.get(site) ?? 0) + 1);
  }
  return [...counts]
    .toSorted(
      ([a, countA], [b, countB]) => countB - countA || a.localeCompare(b),
    )
    .map(([site]) => site);
}

/**
 * The site a host or a cookie's domain is part of, by its registrable domain
 * (`accounts.google.com` and `.google.com` are both `google.com`), or the
 * host itself where it has none (`localhost`, an IP address).
 */
export function registrableDomainOf(host: string): string {
  const bare = host.replace(/^\./, "");
  return getDomain(bare, { allowPrivateDomains: true }) ?? bare;
}

/** What the browser holds that the clearing dialog can say something about. */
export async function browsingDataSummary(): Promise<{
  cacheBytes: number;
  cookieSites: string[];
}> {
  const ses = browserSession();
  const [cacheBytes, cookies] = await Promise.all([
    ses.getCacheSize(),
    ses.cookies.get({}),
  ]);
  return { cacheBytes, cookieSites: cookieSitesOf(cookies) };
}

/** The site a page is on, by its registrable domain, and how many cookies the browser keeps for it. */
export async function siteDataOf(
  url: string,
): Promise<{ cookies: number; site: string } | undefined> {
  const host = URL.parse(url)?.hostname;
  if (!host) {
    return undefined;
  }
  const site = registrableDomainOf(host);
  const cookies = await browserSession().cookies.get({});
  return {
    cookies: cookies.filter(
      (cookie) => registrableDomainOf(cookie.domain ?? "") === site,
    ).length,
    site,
  };
}

/**
 * Deletes what the browser keeps for the site a page is on: every cookie set
 * for any of its hosts, and the storage of the page's own origin, which is
 * all of a site's storage Electron can name. Answers the site.
 */
export async function deleteSiteData(url: string): Promise<string | undefined> {
  const parsed = URL.parse(url);
  if (!parsed?.hostname) {
    return undefined;
  }
  const site = registrableDomainOf(parsed.hostname);
  const ses = browserSession();
  const cookies = await ses.cookies.get({});
  await Promise.all(
    cookies
      .filter((cookie) => registrableDomainOf(cookie.domain ?? "") === site)
      .map((cookie) => {
        const host = (cookie.domain ?? site).replace(/^\./, "");
        return ses.cookies.remove(
          `${cookie.secure ? "https" : "http"}://${host}${cookie.path ?? "/"}`,
          cookie.name,
        );
      }),
  );
  await ses.clearStorageData({
    origin: parsed.origin,
    storages: SITE_STORAGES.filter((storage) => storage !== "cookies"),
  });
  await ses.cookies.flushStore();
  return site;
}

/**
 * Clears what was asked of the browser's session, from all time: Chromium
 * keeps no record of when a cookie, a site's storage, or a cached file was
 * written that Electron lets anything ask about, so neither takes a range.
 */
export async function clearBrowsingData({
  cache,
  siteData,
}: {
  cache: boolean;
  siteData: boolean;
}): Promise<void> {
  const ses = browserSession();
  if (siteData) {
    await ses.clearStorageData({ storages: [...SITE_STORAGES] });
    // The session cookies kept for the next launch would bring them back.
    forgetSessionCookies();
    // Cookies and storage are written to disk lazily; flush so a quit right
    // after does not bring back what was just cleared.
    await ses.cookies.flushStore();
    // The sites told they may always open another app's links are a site's
    // data too, kept by the app rather than the session.
    getExternalAppLinksStore().set("allowed", []);
    forgetSiteCapture();
  }
  // The pictures kept of pages are what the sites showed, signed in or not.
  if (cache || siteData) {
    await Promise.all([clearHoverPictures(), keepOnlyPageThumbnails([])]);
  }
  if (cache) {
    await ses.clearCache();
    await ses.clearCodeCaches({});
  }
}
