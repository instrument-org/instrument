import { directoryByUse } from "@instrument-org/shared/app-directory";

import { type AppCatalogEntry, getAppCatalog } from "./catalog";

/** Every bundle id the directory names for a service's app for macOS (`macBundleIds`), each once. */
export function catalogMacBundleIds(
  catalog: readonly AppCatalogEntry[] = getAppCatalog(),
): string[] {
  return [...new Set(catalog.flatMap((entry) => entry.macBundleIds ?? []))];
}

/**
 * The directory's services whose app for macOS is installed here, most used
 * first, each by its slug and the bundle id it was found by. The directory's
 * hidden entries are left out, as its listing leaves them.
 */
export function catalogEntriesOnThisMac(
  installed: ReadonlySet<string>,
  catalog: readonly AppCatalogEntry[] = getAppCatalog(),
): { bundleId: string; slug: string }[] {
  return directoryByUse([...catalog]).flatMap((entry) => {
    const bundleId = entry.macBundleIds?.find((id) => installed.has(id));
    return bundleId === undefined ? [] : [{ bundleId, slug: entry.slug }];
  });
}
