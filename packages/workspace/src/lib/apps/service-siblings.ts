import { type WorkspaceAppsConfig } from "../../types";
import { accountHere } from "./account";
import { splitWay } from "./app-ways";
import { catalogEntryForApp } from "./catalog";
import { type AppManifest } from "./manifest";
import { type AppInfo, listApps } from "./store";

/**
 * The service an app is an account of, by its slug: the directory's, else the
 * one its setup names, which this build's directory may not list.
 */
export function serviceOfApp(
  app: Pick<AppInfo, "manifest" | "slug">,
): string | undefined {
  return (
    catalogEntryForApp(app.slug, app.manifest)?.slug ?? app.manifest.service
  );
}

/**
 * The apps other than `slug`'s set up for a service, by its slug:
 * other accounts of that service, which only their accounts tell apart. An
 * app and its further ways are one app, whichever of them `slug` names.
 */
export async function otherAppsOfService(
  slug: string,
  service: string,
): Promise<AppInfo[]> {
  return (await listApps()).apps.filter(
    (app) => app.slug !== splitWay(slug).app && serviceOfApp(app) === service,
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
export async function unnamedToAsk(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  siblings: AppInfo[],
): Promise<string[]> {
  const { connections } = apps;
  const askable = await Promise.all(
    siblings.map(async (app) => {
      if (!serviceNamesAccount(app.manifest)) {
        return false;
      }
      const connection = await connections.get(app.slug);
      return (
        connection?.status === "connected" &&
        connection.manifestHash === app.manifestHash &&
        accountHere(app, connection) === undefined
      );
    }),
  );
  return siblings.filter((_, index) => askable[index]).map((app) => app.slug);
}
