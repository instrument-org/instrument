import { siteSuggested } from "../feedback-offers";
import { getWorkspaceConfig } from "../workspace-config";
import { isLocalNetworkHost } from "./app-address";
import { catalogEntryForApp, getAppCatalog } from "./catalog";
import { onSameSite } from "./same-site";
import { appSiteFor } from "./site";
import { type AppInfo } from "./store";
import { isXApp } from "./x-site";

/**
 * The host of an app the person could suggest for the app directory: one the
 * directory doesn't list, at a public address. Undefined for any other, so
 * for one that runs on this computer or sits on its network.
 *
 * An app counts as listed when the directory has its name or anything on its
 * site, so one set up at another address of a listed service is never
 * suggested. The cost is an unlisted app that shares a listed one's site,
 * which goes unsuggested.
 */
export function suggestableSite({
  manifest,
  name,
  slug,
}: Pick<AppInfo, "manifest" | "name" | "slug">): string | undefined {
  // The directory has X at x.com, and Twitter's old address is still X.
  if (catalogEntryForApp(slug, manifest) !== undefined || isXApp(manifest)) {
    return undefined;
  }
  const site = appSiteFor(slug, manifest);
  if (site === undefined) {
    return undefined;
  }
  const { hostname } = new URL(site);
  // A name with no dot is one only this network knows, and one that ends in
  // a number or holds a colon is an IP address.
  return hostname.includes(".") &&
    !/(?:^|\.)\d+$|:/.test(hostname) &&
    !isLocalNetworkHost(hostname) &&
    !isInDirectory({ hostname, name })
    ? hostname
    : undefined;
}

function isInDirectory({
  hostname,
  name,
}: {
  hostname: string;
  name: string;
}): boolean {
  const called = name.trim().toLowerCase();
  return getAppCatalog().some(
    (entry) =>
      entry.name.toLowerCase() === called ||
      [
        `https://${entry.domain}`,
        entry.home,
        ...(entry.addresses ?? []),
        ...entry.interfaces.map((surface) => surface.endpoint),
      ].some(
        (address) =>
          address !== undefined &&
          (onSameSite(hostname, address) || isUnder(hostname, address)),
      ),
  );
}

/** Whether a host is an address's own or below it, for a short name in a country's domain (`app.n8n.io`), which `siteOf` takes for a site of its own. */
function isUnder(hostname: string, address: string): boolean {
  const host = URL.parse(address)?.hostname;
  return host !== undefined && `.${hostname}`.endsWith(`.${host}`);
}

/** Whether the chat may offer to suggest the app: offers are on, and none was made for its site on this computer. */
export async function maySuggestApp(
  app: Parameters<typeof suggestableSite>[0],
): Promise<boolean> {
  const site = suggestableSite(app);
  return (
    site !== undefined &&
    (getWorkspaceConfig().mayOfferFeedback?.() ?? true) &&
    !(await siteSuggested(site))
  );
}
