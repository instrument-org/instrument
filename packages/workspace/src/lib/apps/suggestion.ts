import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { siteSuggested } from "../feedback-offers";
import { type PreferenceReads } from "../settings/preference-reads";
import { isLocalNetworkHost } from "./app-address";
import {
  type AppCatalogEntry,
  catalogEntryForApp,
  getAppCatalog,
} from "./catalog";
import { onSameSite, siteOf } from "./same-site";
import { appSiteFor } from "./site";
import { type AppInfo, loadApp } from "./store";
import { isXApp } from "./x-site";

/**
 * The host of an app the person could suggest for the app directory: one the
 * directory doesn't list, at a public address. Undefined for any other, so
 * for one that runs on this computer or sits on its network.
 *
 * An app counts as listed when the directory has its name or anything on its
 * site, so one set up at another address of a listed service is never
 * suggested. The cost is an unlisted app that shares a listed one's site,
 * which goes unsuggested, except where the site is a vendor's that hosts
 * several listed services (`hostsSeveral`).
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
  const catalog = getAppCatalog();
  const isShared = hostsSeveral(catalog, siteOf(hostname));
  return catalog.some(
    (entry) =>
      entry.name.toLowerCase() === called ||
      onSameSite(hostname, `https://${entry.domain}`) ||
      isUnder(hostname, `https://${entry.domain}`) ||
      addressesOf(entry).some(
        (address) =>
          isUnder(hostname, address) ||
          (!isShared && onSameSite(hostname, address)),
      ),
  );
}

/** Where an entry's service is reached, beside its own domain. */
function addressesOf(entry: AppCatalogEntry): string[] {
  return [
    entry.home,
    ...(entry.addresses ?? []),
    ...entry.interfaces.map((surface) => surface.endpoint),
  ].filter((address) => address !== undefined);
}

/**
 * Whether a site is a vendor's that several listed companies' accounts are
 * on, each at a host of its own (`mtemc.smarthub.coop`, an electric co-op's),
 * so that one of them being listed says nothing of the next.
 */
function hostsSeveral(catalog: AppCatalogEntry[], site: string): boolean {
  const companies = new Set(
    catalog
      .filter((entry) =>
        addressesOf(entry).some((address) => onSameSite(site, address)),
      )
      .map((entry) => siteOf(entry.domain)),
  );
  return companies.size > 1;
}

/** Whether a host is an address's own or below it, for a short name in a country's domain (`app.n8n.io`), which `siteOf` takes for a site of its own. */
function isUnder(hostname: string, address: string): boolean {
  const host = URL.parse(address)?.hostname;
  return host !== undefined && `.${hostname}`.endsWith(`.${host}`);
}

/** Whether the chat may offer to suggest the app: offers are on, and none was made for its site on this computer. */
export async function maySuggestApp(
  preferences: Pick<PreferenceReads, "mayOfferFeedback">,
  app: Parameters<typeof suggestableSite>[0],
): Promise<boolean> {
  const site = suggestableSite(app);
  return (
    site !== undefined &&
    preferences.mayOfferFeedback?.() === true &&
    !(await siteSuggested(site))
  );
}

type AppEventLine = SessionMessageDataPart.AppEventDataPart["events"][number];

/**
 * What the chat is told of an app, saying so where the app connected and the
 * chat may offer to suggest it (`maySuggestApp`). A plan that signed in, or a
 * key let go to further addresses, is no app connecting.
 */
export async function withSuggestion(
  preferences: Pick<PreferenceReads, "mayOfferFeedback">,
  event: AppEventLine,
): Promise<AppEventLine> {
  if (
    event.event !== "connected" ||
    event.plan !== undefined ||
    event.hosts !== undefined
  ) {
    return event;
  }
  const app = await loadApp(event.slug);
  return app.isOk() && (await maySuggestApp(preferences, app.value))
    ? { ...event, suggest: true }
    : event;
}
