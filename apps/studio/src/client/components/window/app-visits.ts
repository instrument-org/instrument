import { type AccountFace } from "./account-mark";
import { withoutWww } from "@instrument-org/shared";
/**
 * Whether a page is on an app's site: on the site's own host, or on one
 * under it, since a service's signed-in app lives at `app.asana.com` while
 * the directory names it `asana.com`. Never a host that merely ends in the
 * same letters. A site on plain http is on this computer or the local network
 * (`isWebAppAddress`), where each port is a service of its own, so only its
 * own origin is on it.
 */
export function isOnSite(pageUrl: string, site: string): boolean {
  if (URL.parse(site)?.protocol === "http:") {
    return URL.parse(pageUrl)?.origin === URL.parse(site)?.origin;
  }
  const page = hostOf(pageUrl);
  const host = hostOf(site);
  if (page === undefined || host === undefined) {
    return false;
  }
  return page === host || page.endsWith(`.${host}`);
}

/** An app the workspace has, by the sites its pages are on. */
export interface SiteApp {
  /** The account's mark, where its icon wears one. */
  face?: AccountFace | undefined;
  icon?: string | undefined;
  name: string;
  site: string | undefined;
  /** The addresses its pages are on: its own site and its signed-in web app. */
  sites: readonly string[];
  slug: string;
}

/**
 * The apps a page is on the site of: those whose site names the page's host
 * most exactly, so a page in Google Drive is Drive's and not Google's. More
 * than one where several accounts of a service share its site, since nothing
 * about the page says which account it is signed in to.
 */
export function appsOfPage<App extends SiteApp>(
  url: string,
  apps: readonly App[],
): App[] {
  let best: { apps: App[]; length: number } | undefined;
  for (const app of apps) {
    const length = Math.max(
      -1,
      ...app.sites
        .filter((site) => isOnSite(url, site))
        .map((site) => withoutWww(new URL(site).hostname).length),
    );
    if (length < 0 || (best !== undefined && length < best.length)) {
      continue;
    }
    best =
      best === undefined || length > best.length
        ? { apps: [app], length }
        : { apps: [...best.apps, app], length };
  }
  return best?.apps ?? [];
}

/** The host an address is on, without a leading `www.`; nothing for words that are not an address. */
function hostOf(url: string): string | undefined {
  if (!URL.canParse(url)) {
    return undefined;
  }
  return withoutWww(new URL(url).hostname) || undefined;
}
