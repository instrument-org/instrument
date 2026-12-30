import { type WorkspaceAppsConfig } from "../../types";
import { accountLabel } from "./account";
import { accountLooks } from "./account-look";
import { type AppTitle, appTitle, type TitledApp } from "./app-title";
import { hasOwnAccount } from "./manifest";
import { serviceOfApp } from "./service-siblings";
import { listApps } from "./store";

export type TitledAppHere = AppTitle & TitledApp;

/** Every app here with its title (`appTitle`), by slug. */
export async function appTitles(
  apps: Pick<WorkspaceAppsConfig, "connections">,
): Promise<Map<string, TitledAppHere>> {
  const { apps: present } = await listApps();
  const [connections, looks] = await Promise.all([
    apps.connections.list(),
    accountLooks(apps, present),
  ]);
  const titled = present.map((app): TitledApp => {
    const called = looks.get(app.slug)?.name;
    return {
      account: called ?? accountLabel(app, connections[app.slug]),
      hasAccount: hasOwnAccount(app.manifest),
      isNamedByPerson: called !== undefined,
      name: app.name,
      neverConnected: app.neverConnected,
      service: serviceOfApp(app),
      slug: app.slug,
    };
  });
  return new Map(
    titled.map((app) => [app.slug, { ...app, ...appTitle(app, titled) }]),
  );
}
