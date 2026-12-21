import {
  type AppCatalogEntry,
  catalogEntryOfferedAt,
} from "@instrument-org/workspace/electron";

/**
 * The service the banner over a page offers to add, when it offers one:
 * the directory's service or website whose web app the page is in
 * (`catalogEntryOfferedAt`), while the person has the banner on, on a host
 * it has not shown on before, and for a service the workspace has no app of
 * yet, connected or not, since adding it again would make a second.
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

/**
 * The hosts among `hosts` where the banner offers `entry`, on some page of
 * the host. Every page of a host finds (`catalogEntryOfferedAt`) what the
 * host's root page does or the service of a web app it is within, so the
 * root, the entry's own web app and the `addresses` it is known at are the
 * only pages that can find it.
 */
export function connectBannerHostsOffering({
  catalog,
  entry,
  hosts,
}: {
  catalog?: readonly AppCatalogEntry[];
  entry: AppCatalogEntry;
  hosts: readonly string[];
}): string[] {
  const own = [entry.home ?? "", ...(entry.addresses ?? [])].flatMap(
    (address) => URL.parse(address) ?? [],
  );
  return hosts.filter((host) =>
    [
      `https://${host}/`,
      ...own.flatMap(({ hostname, href }) => (hostname === host ? [href] : [])),
    ].some(
      (address) => catalogEntryOfferedAt(address, catalog)?.slug === entry.slug,
    ),
  );
}
