import { withoutWww } from "@instrument-org/shared";

/**
 * The apps a page is on the site of: those whose site names the page's host
 * most exactly, so a page in Google Drive is Drive's and not Google's. More
 * than one where several accounts of a service share its site, since nothing
 * about the page says which account it is signed in to.
 */
export function appsOfPage<App extends { sites: readonly string[] }>(
  url: string,
  apps: readonly App[],
): App[] {
  return appsOfPageFinder(apps)(url);
}

/** `appsOfPage` over a set of apps, for matching many pages: each app's sites are parsed once, and each page once. */
export function appsOfPageFinder<App extends { sites: readonly string[] }>(
  apps: readonly App[],
): (url: string) => App[] {
  const parsed = apps.map((app) => ({
    app,
    sites: app.sites.flatMap((site) => placeOf(site) ?? []),
  }));
  return (url) => {
    const page = placeOf(url);
    if (page === undefined) {
      return [];
    }
    let best: { apps: App[]; length: number } | undefined;
    for (const { app, sites } of parsed) {
      const length = Math.max(
        -1,
        ...sites
          .filter((site) => isOnSite(page, site))
          .map((site) => site.host.length),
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
  };
}

/** What `isOnSite` compares of an address, its host without a leading `www.`. */
type Place = { host: string; origin: string; protocol: string };

/** An address's place; nothing for words that are not an address. */
function placeOf(url: string): Place | undefined {
  const parsed = URL.parse(url);
  return parsed === null
    ? undefined
    : {
        host: withoutWww(parsed.hostname),
        origin: parsed.origin,
        protocol: parsed.protocol,
      };
}

/**
 * Whether a page is on an app's site: on the site's own host, or on one
 * under it, since a service's signed-in app lives at `app.asana.com` while
 * the directory names it `asana.com`. Never a host that merely ends in the
 * same letters. A site on plain http is on this computer or the local network
 * (`isWebAppAddress`), where each port is a service of its own, so only its
 * own origin is on it.
 */
function isOnSite(page: Place, site: Place): boolean {
  if (site.protocol === "http:") {
    return page.origin === site.origin;
  }
  return (
    page.host !== "" &&
    site.host !== "" &&
    (page.host === site.host || page.host.endsWith(`.${site.host}`))
  );
}
