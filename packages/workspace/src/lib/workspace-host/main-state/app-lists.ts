import { type WorkspaceAppsConfig } from "../../../types";

/** What main has that a list of apps is made with, for the host to read synchronously. */
export interface AppListsState {
  appLists: {
    /**
     * The country the directory's services are listed for, by its two-letter
     * code (`setAppCatalogCountry`); none where the computer names none.
     */
    country?: string;
    /** How macOS styles its apps' icons now (`WorkspaceAppsConfig.macIconStyle`). */
    macIconStyle?: string;
    /** How much each app is used, by slug (`WorkspaceAppsConfig.appUse`). */
    use: Record<string, number>;
  };
}

/** `AppListsState` read from the `apps` service's own functions. */
export function appListsStateOf(
  apps: Pick<WorkspaceAppsConfig, "appUse" | "macIconStyle">,
): AppListsState {
  const macIconStyle = apps.macIconStyle?.();
  return {
    appLists: {
      ...(macIconStyle === undefined ? {} : { macIconStyle }),
      use: apps.appUse?.() ?? {},
    },
  };
}

/** What a list of apps is made with, answered from `state`. */
export function appListsReads(state: {
  current(): AppListsState;
}): Required<Pick<WorkspaceAppsConfig, "appUse" | "macIconStyle">> {
  return {
    appUse: () => state.current().appLists.use,
    macIconStyle: () => state.current().appLists.macIconStyle,
  };
}
