import { type TablessPage, type WorkspaceConfig } from "../../../types";

/** The tabless pages, as main reads them (`WorkspaceConfig.tablessPages.list`), for the host to read synchronously. */
export interface TabHostState {
  tabs: {
    /** The pages agents opened with no tab in the window, oldest first. */
    tabless: TablessPage[];
  };
}

/** `TabHostState` read from a config's own functions, as a test has it. */
export function tabHostStateOf(
  config: Pick<WorkspaceConfig, "tablessPages">,
): TabHostState {
  return { tabs: { tabless: [...(config.tablessPages?.list() ?? [])] } };
}

/** The tab host's synchronous reads, answered from `state`. */
export function tabHostReads(state: { current(): TabHostState }): {
  tablessPages: NonNullable<WorkspaceConfig["tablessPages"]>;
} {
  return { tablessPages: { list: () => state.current().tabs.tabless } };
}
