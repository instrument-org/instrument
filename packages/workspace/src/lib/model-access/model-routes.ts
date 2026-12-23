import { type ModelRouteTable } from "@instrument-org/ai-gateway/electron";

import { publisher } from "../../rpc/publisher";
import { type WorkspaceConfig } from "../../types";

/**
 * Main's side of the routes: the workspace's `state.json` in its machine
 * folder, which main writes with the rest of that file's fields, so it
 * stays the file's one writer.
 */
type StoredRoutes = NonNullable<WorkspaceConfig["storedModelRoutes"]>;

/** The routes this computer settled on, as the host has them; none before `loadModelRoutes`. */
let routes: ModelRouteTable = {};
let stored: StoredRoutes | undefined;

/**
 * Reads the routes from main once a run, in place of what the host had.
 * A read that fails leaves none, so each model goes through the connection
 * `routeModel` picks first and is remembered again.
 */
export async function loadModelRoutes(
  store: StoredRoutes | undefined,
  log: Pick<Console, "error">,
): Promise<void> {
  stored = store;
  routes = {};
  try {
    routes = (await store?.read()) ?? {};
  } catch (error) {
    log.error("Couldn't read the model routes", error);
  }
}

/**
 * The connection this computer settled on for each model a chat names
 * through another computer's connection (`routeModel`), owned by the host
 * and answered from memory. Each one remembered is the host's at once and
 * goes to main to keep (`stored`); main never changes them otherwise.
 */
export const modelRoutes = {
  read: (): ModelRouteTable => routes,
  remember: (key: string, providerConfigId: string): void => {
    if (routes[key] === providerConfigId) {
      return;
    }
    routes = { ...routes, [key]: providerConfigId };
    stored?.remember(key, providerConfigId);
    publisher.publish("models.changed", null);
  },
};
