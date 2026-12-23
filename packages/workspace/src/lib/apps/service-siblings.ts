import { getWorkspaceConfig } from "../workspace-config";
import { catalogEntryForApp } from "./catalog";
import { type AppManifest } from "./manifest";
import { type AppInfo, listApps } from "./store";

/**
 * The apps other than `slug` set up for a directory service, by its slug:
 * other accounts of that service, which only their accounts tell apart.
 */
export async function otherAppsOfService(
  slug: string,
  service: string,
): Promise<AppInfo[]> {
  return (await listApps()).apps.filter(
    (app) =>
      app.slug !== slug &&
      catalogEntryForApp(app.slug, app.manifest)?.slug === service,
  );
}

/**
 * Whether an app is reached through its service behind a sign-in or key, so
 * the service can say who it is signed in as. A local app is not, since it
 * mostly reaches whatever this computer has.
 */
export function serviceNamesAccount(manifest: AppManifest): boolean {
  return (
    (manifest.type === "mcp" || manifest.type === "api") &&
    manifest.auth.kind !== "none"
  );
}

/**
 * The slugs of those with no account named that a chat can name now: each
 * reached through its service behind a sign-in or key, and connected, so the
 * service can say who it is signed in as. A web app is named only from a
 * page that shows its account, and is left out.
 */
export async function unnamedToAsk(apps: AppInfo[]): Promise<string[]> {
  const { connections } = getWorkspaceConfig().apps;
  const askable = await Promise.all(
    apps.map(async (app) => {
      if (
        !serviceNamesAccount(app.manifest) ||
        app.manifest.account !== undefined
      ) {
        return false;
      }
      const connection = await connections.get(app.slug);
      return (
        connection?.account === undefined &&
        connection?.status === "connected" &&
        connection.manifestHash === app.manifestHash
      );
    }),
  );
  return apps.filter((_, index) => askable[index]).map((app) => app.slug);
}
