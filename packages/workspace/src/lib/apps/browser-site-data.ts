import { type PersonData } from "../person-data";
import { type AppConnection, isConnected } from "./connection";
import { manifestHash, type WebAppManifest } from "./manifest";
import { appSiteFor } from "./site";

/**
 * Where a web app's sign-in stands on this computer: `connected` on the
 * manifest as it stands; `nothing-in-browser` where the in-app browser keeps
 * no cookie, Local Storage or IndexedDB for any of its sites, so no sign-in
 * can be there; or `unknown` (no app behind the workspace, a failed read),
 * where the site says. Without a connection, the browser alone says.
 */
export async function webSignInStanding(
  personData: Pick<PersonData, "browserHasSiteData">,
  slug: string,
  manifest: WebAppManifest,
  connection?: AppConnection,
): Promise<"connected" | "nothing-in-browser" | "unknown"> {
  if (isConnected(connection, manifestHash(manifest))) {
    return "connected";
  }
  const read = personData.browserHasSiteData;
  if (!read) {
    return "unknown";
  }
  const site = appSiteFor(slug, manifest);
  const addresses = [
    manifest.url,
    ...(manifest.signIn ? [manifest.signIn] : []),
    ...(site ? [site] : []),
  ];
  try {
    return (await read(addresses)) ? "unknown" : "nothing-in-browser";
  } catch {
    return "unknown";
  }
}
