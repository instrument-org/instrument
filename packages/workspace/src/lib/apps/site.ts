import {
  type AppCatalogEntry,
  catalogEntryForApp,
  isDesktopAppOnly,
  isListedAddress,
  knownAddressAt,
} from "./catalog";
import { type AppManifest } from "./manifest";
import { onSameSite } from "./same-site";
import { catalogWays } from "./ways";

/**
 * Where the service's signed-in web app is: what a sign-in lands on when it
 * finishes in the window's browser, and what the app's page opens. A web
 * app's manifest names it, and any other's where the person's own address is
 * not the directory's (`home`); otherwise the directory does for a service it
 * lists, and a front page it does not name is no web app. For a server it
 * does not list, the site.
 */
export function appHomeFor(
  slug: string,
  manifest: AppManifest,
): string | undefined {
  if (manifest.type === "web") {
    return manifest.url;
  }
  if ("home" in manifest && manifest.home !== undefined) {
    return manifest.home;
  }
  const entry = catalogEntryForApp(slug, manifest);
  return entry ? entry.home : appSiteFor(slug, manifest);
}

/**
 * The site an app is drawn as: the service's own domain, for its icon and
 * its page. The directory knows it for the services it lists; for the rest
 * it is the endpoint's host with the machine-facing prefix taken off, since
 * `mcp.notion.com` and `api.github.com` carry no icon and `notion.com` and
 * `github.com` do. A loopback endpoint has no site, and neither has one of
 * the Mac's own apps.
 */
export function appSiteFor(
  slug: string,
  manifest: AppManifest,
): string | undefined {
  if (manifest.type === "mcp-local" && manifest.runtime === "bundled") {
    // One of the Mac's own apps, reached on this Mac: apple.com is no more
    // Music's site than it is Notes', so its pages are neither's.
    return undefined;
  }
  const entry = catalogEntryForApp(slug, manifest);
  if (entry && isDesktopAppOnly(entry)) {
    // The same for any other server that drives one, such as an npm package
    // for Notes set up before the bundled one.
    return undefined;
  }
  if (entry) {
    return `https://${entry.domain}`;
  }
  if (manifest.type === "mcp-local" || manifest.type === "cli") {
    // A server or a command that runs here has no address to draw; only the
    // directory can say what site the thing it reaches belongs to.
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(manifest.url);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") {
    return undefined;
  }
  const host = url.hostname.replace(/^(?:api|mcp|www)\./, "");
  return `https://${host}`;
}

/**
 * The website an API is on where that is the person's own address of it, such
 * as that of a service somebody hosts, and not one the directory names: the
 * setup's `home`, or the API's address without its `api.` and everything from
 * an `/api` in its path, on the port it has. Undefined for a listed service
 * at an address of the service's own, for an MCP server, whose address is for
 * agents, and for an API that an app on this computer serves.
 */
export function ownApiSite(
  slug: string,
  manifest: AppManifest,
): string | undefined {
  if (manifest.type !== "api" || manifest.macApp !== undefined) {
    return undefined;
  }
  if (manifest.home !== undefined) {
    return manifest.home;
  }
  const entry = catalogEntryForApp(slug, manifest);
  if (entry !== undefined && isServicesAddress(entry, manifest.url)) {
    return undefined;
  }
  const { host, pathname, protocol } = new URL(manifest.url);
  const before = /^(.*?)(?:\/rest)?\/api(?:\/|$)/.exec(pathname)?.[1] ?? "";
  return `${protocol}//${host.replace(/^api\./, "")}${before}`;
}

/**
 * The website of a listed service whose only other way in is a key, as the
 * directory gives it (the `site` of `catalogWays`), for an API or an MCP
 * server on the service's own site. Undefined for a service with a sign-in of
 * its own or any other way in, and for a server at the person's own address,
 * whose accounts are not the site's.
 */
export function listedKeySite(
  slug: string,
  manifest: AppManifest,
): string | undefined {
  if (manifest.type !== "api" && manifest.type !== "mcp") {
    return undefined;
  }
  const entry = catalogEntryForApp(slug, manifest);
  if (entry === undefined || !isOnServicesSite(entry, manifest.url)) {
    return undefined;
  }
  const ways = catalogWays(entry).filter(({ id }) => id !== "agent");
  return ways.some(({ id }) => id === "token") &&
    ways.every(({ id }) => id === "token" || id === "site")
    ? ways.find(({ id }) => id === "site")?.reach?.endpoint
    : undefined;
}

/**
 * Whether an API's address is the service's own: one on its site, or an
 * `api.` host, which a vendor has on other domains too (api.mailgun.net). An
 * address the service gives each account (`knownAddressAt`) is the person's.
 */
function isServicesAddress(entry: AppCatalogEntry, address: string): boolean {
  return (
    isOnServicesSite(entry, address) ||
    (knownAddressAt(entry, address) === undefined &&
      new URL(address).hostname.startsWith("api."))
  );
}

/** Whether an address is one the directory lists for the service, or on a site it names for it and no account's own (`knownAddressAt`). */
function isOnServicesSite(entry: AppCatalogEntry, address: string): boolean {
  const { hostname } = new URL(address);
  return (
    isListedAddress(entry, address) ||
    (knownAddressAt(entry, address) === undefined &&
      [
        `https://${entry.domain}`,
        entry.home,
        ...(entry.addresses ?? []),
        ...entry.interfaces.map(({ endpoint }) => endpoint),
      ].some((each) => each !== undefined && onSameSite(hostname, each)))
  );
}

/** The site an app's web sign-in starts at, undefined for a web app or one with no site. */
export function webInsteadUrl(
  slug: string,
  manifest: AppManifest,
): string | undefined {
  if (manifest.type === "web" || manifest.type === "mcp-local") {
    return undefined;
  }
  return appHomeFor(slug, manifest);
}

/**
 * Where an app with a sign-in of its own is used on the web, for a listing
 * of where it stands: the site stands in while the sign-in has lapsed.
 */
export function siteOfSignIn({
  manifest,
  slug,
}: {
  manifest: AppManifest;
  slug: string;
}): { slug: string; url: string } | undefined {
  const url = signsInDirectly(manifest)
    ? webInsteadUrl(slug, manifest)
    : undefined;
  return url === undefined ? undefined : { slug, url };
}

/** Whether an app connects through a sign-in of its own, which the web can stand in for. */
export function signsInDirectly(manifest: AppManifest): boolean {
  return (
    (manifest.type === "mcp" || manifest.type === "api") &&
    manifest.auth.kind === "oauth"
  );
}
