import { getWorkspaceConfig } from "../workspace-config";
import { type WebAppManifest } from "./manifest";
import { appSiteFor } from "./site";

/**
 * Whether the in-app browser keeps nothing for a web app's sites (its
 * address, its sign-in page and the directory's site for it): no cookie, no
 * Local Storage and no IndexedDB, so no sign-in to it can be there and
 * opening its site to look would only show it signed out. False wherever
 * that is unknown: no app behind the workspace, or a read that failed.
 */
export async function browserHasNothingFor(
  slug: string,
  manifest: WebAppManifest,
): Promise<boolean> {
  const read = getWorkspaceConfig().browserHasSiteData;
  if (!read) {
    return false;
  }
  const site = appSiteFor(slug, manifest);
  const addresses = [
    manifest.url,
    ...(manifest.signIn ? [manifest.signIn] : []),
    ...(site ? [site] : []),
  ];
  try {
    return !(await read(addresses));
  } catch {
    return false;
  }
}
