import {
  type AppCatalogEntry,
  catalogEntryOfferedAt,
} from "@instrument-org/workspace/electron";

/**
 * The service the banner over a page offers to connect, when it offers one:
 * the directory's service or website whose web app the page is in
 * (`catalogEntryOfferedAt`), while the person has the banner on, on a host
 * it has not shown on before, and for a service the workspace has no app of
 * yet, connected or not, since connecting it again would make a second.
 */
export function connectBannerEntry({
  address,
  catalog,
  hostsShownOn,
  isOn,
  servicesWithApps,
}: {
  address: string;
  catalog?: readonly AppCatalogEntry[];
  hostsShownOn: readonly string[];
  isOn: boolean;
  /** The directory's slugs of the services the workspace has an app of. */
  servicesWithApps: ReadonlySet<string>;
}): AppCatalogEntry | undefined {
  const host = URL.parse(address)?.hostname;
  if (!isOn || host === undefined || hostsShownOn.includes(host)) {
    return undefined;
  }
  const entry = catalogEntryOfferedAt(address, catalog);
  return entry === undefined || servicesWithApps.has(entry.slug)
    ? undefined
    : entry;
}
