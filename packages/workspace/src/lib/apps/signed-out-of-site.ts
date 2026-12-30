import { type WorkspaceAppsConfig } from "../../types";
import { catalogEntryForApp } from "./catalog";
import { type AppConnection, recordSiteSeen } from "./connection";
import { type AppManifest, type AppSlug } from "./manifest";
import { appHomeFor } from "./site";
import { listApps } from "./store";

/**
 * Marks signed out each connected web app whose site, sign-in page or
 * recorded sign-in cookies are on `site`, a registrable domain whose data the
 * browser just dropped, or every one where it dropped all sites' (no
 * `site`). An app that connects directly and was seen signed in on its site
 * has only that site seen signed out. A further way of an app has no site of
 * its own, so its connection stands.
 */
export async function markSignedOutOfSite(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  site: string | undefined,
): Promise<void> {
  const { apps: present } = await listApps();
  const connections = await apps.connections.list();
  for (const { manifest, manifestHash, slug } of present) {
    const connection = connections[slug];
    const isSignedIn =
      manifest.type === "web"
        ? connection?.status === "connected"
        : connection?.site?.state === "signed-in";
    if (
      connection !== undefined &&
      isSignedIn &&
      (site === undefined ||
        signInHosts({ connection, manifest, slug }).some((host) =>
          isOnSite(host, site),
        ))
    ) {
      await recordSiteSeen(apps, slug, {
        by: "person",
        manifest,
        manifestHash,
        state: "signed-out",
      });
    }
  }
}

/** The hosts an app is signed in on: its site's, its sign-in page's and those the sign-in left cookies on. */
function signInHosts({
  connection,
  manifest,
  slug,
}: {
  connection: AppConnection;
  manifest: AppManifest;
  slug: AppSlug;
}): string[] {
  const isWeb = manifest.type === "web";
  const entry = catalogEntryForApp(slug, manifest);
  const addresses = [
    appHomeFor(slug, manifest),
    isWeb ? manifest.signIn : undefined,
    entry?.home,
    entry?.signIn,
    entry && `https://${entry.domain}`,
  ];
  return [
    ...addresses.flatMap((address) => {
      const host = address && URL.parse(address)?.hostname;
      return host ? [host] : [];
    }),
    // Of a web app's sign-in, which these cookies are; a direct one's says
    // nothing of its site.
    ...(isWeb ? (connection.signInCookieSites ?? []) : []).map(
      (cookies) => cookies.site,
    ),
  ];
}

function isOnSite(host: string, site: string): boolean {
  return host === site || host.endsWith(`.${site}`);
}
