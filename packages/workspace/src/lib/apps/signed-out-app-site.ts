import { signedOutAppSiteModelNote } from "../../model-text/notes/signed-out-app-site-model-text";
import { type Role } from "../capabilities/define";
import { type StoreId } from "../../schemas/store-id";
import { type WorkspaceAppsConfig, type BrowserConfig } from "../../types";
import { pageOfTab, tabsActedInBy } from "../tab-activity";
import { splitWay } from "./app-ways";
import { catalogEntryForApp } from "./catalog";
import { type AppConnection } from "./connection";
import { siteOf } from "./same-site";
import { appSiteFor } from "./site";
import { type AppInfo, listApps, withWays } from "./store";

/** How many session-and-app pairs keep that they were told; the oldest go first past it. */
const KEPT = 512;

/** The sessions told of each app's site, as `<session> <slug>`, a further way's under its app's. */
const told = new Set<string>();

/**
 * The sites an app that signs in by itself (MCP or API) is the service of:
 * the registered domain of its site and of the directory's web app for it,
 * so `acme.slack.com` is Slack's, and of the person's own address of it. None for a web app, whose sign-in is
 * its site's, or for one that runs on this computer.
 */
function sitesOf(app: AppInfo): string[] {
  const { manifest } = app;
  if (manifest.type !== "mcp" && manifest.type !== "api") {
    return [];
  }
  const addresses = [
    appSiteFor(app.slug, manifest),
    catalogEntryForApp(app.slug, manifest)?.home,
    manifest.home,
  ];
  return addresses.flatMap((address) => {
    const url = address === undefined ? null : URL.parse(address);
    return url === null ? [] : [siteOf(url.hostname)];
  });
}

/**
 * The app, or the further way of one, needing the user to sign in whose
 * service `hostname` is a site of, where there is one.
 */
export function signedOutAppAt(
  hostname: string,
  apps: readonly AppInfo[],
  connections: Record<string, AppConnection>,
): AppInfo | undefined {
  const site = siteOf(hostname);
  return apps.find(
    (app) =>
      connections[app.slug]?.status === "needs-sign-in" &&
      sitesOf(app).includes(site),
  );
}

/**
 * The line an `agent-browser` result ends with when the tab the session last
 * drove is on the site of an app that needs the user to sign in
 * ({@link signedOutAppNoteFor}).
 */
export async function signedOutAppSiteNote({
  apps,
  browser,
  role,
  sessionId,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  browser: Pick<BrowserConfig, "getTargetAddress">;
  role: Role;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const [tab] = tabsActedInBy(sessionId);
  const targetId = tab === undefined ? undefined : pageOfTab(tab);
  return signedOutAppNoteFor({
    apps,
    address:
      targetId === undefined ? undefined : browser.getTargetAddress(targetId),
    role,
    sessionId,
  });
}

/**
 * The line for a page at `address` the session opened, drove or read, when
 * it is on the site of an app that needs the user to sign in, once per
 * session and app: the page's sign-in does not connect the app, which the
 * chat asks for.
 */
export async function signedOutAppNoteFor({
  apps,
  address,
  role,
  sessionId,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  address: string | undefined;
  role: Role;
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const page = address === undefined ? null : URL.parse(address);
  if (page === null || !/^https?:$/.test(page.protocol)) {
    return undefined;
  }
  const connections = await apps.connections.list();
  // Most commands find nothing signed out, and skip reading the apps.
  if (
    !Object.values(connections).some(
      (connection) => connection.status === "needs-sign-in",
    )
  ) {
    return undefined;
  }
  const { apps: present } = await listApps();
  const app = signedOutAppAt(
    page.hostname,
    await withWays(present),
    connections,
  );
  if (app === undefined) {
    return undefined;
  }
  const key = `${sessionId} ${splitWay(app.slug).app}`;
  if (told.has(key)) {
    return undefined;
  }
  told.add(key);
  for (const oldest of told) {
    if (told.size <= KEPT) {
      break;
    }
    told.delete(oldest);
  }
  return signedOutAppSiteModelNote({
    host: page.hostname,
    name: app.name,
    role,
    slug: app.slug,
  });
}
