import { type WorkspaceConfig } from "../../../types";

/** What main has that a list of apps is made with, for the host to read synchronously. */
export interface AppListsState {
  appLists: {
    /** How macOS styles its apps' icons now (`WorkspaceConfig.macIconStyle`). */
    macIconStyle?: string;
    /** How much each app is used, by slug (`WorkspaceConfig.appUse`). */
    use: Record<string, number>;
  };
}

/** `AppListsState` read from a config's own functions. */
export function appListsStateOf(
  config: Pick<WorkspaceConfig, "appUse" | "macIconStyle">,
): AppListsState {
  const macIconStyle = config.macIconStyle?.();
  return {
    appLists: {
      ...(macIconStyle === undefined ? {} : { macIconStyle }),
      use: config.appUse?.() ?? {},
    },
  };
}

/** What a list of apps is made with, answered from `state`. */
export function appListsReads(state: {
  current(): AppListsState;
}): Required<Pick<WorkspaceConfig, "appUse" | "macIconStyle">> {
  return {
    appUse: () => state.current().appLists.use,
    macIconStyle: () => state.current().appLists.macIconStyle,
  };
}
