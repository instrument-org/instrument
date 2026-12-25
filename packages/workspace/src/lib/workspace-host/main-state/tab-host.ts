import { type TablessPage, type WorkspaceConfig } from "../../../types";

/**
 * Which window and tab each chat works in, and the tabless pages, as main
 * reads them (`WorkspaceConfig.windowForChat`, `chatTabOf` and
 * `tablessPages.list`), for the host to read synchronously.
 */
export interface TabHostState {
  tabs: {
    /**
     * The window that answers each chat whose asks go to a window of its
     * own, by its web contents; every other chat's go to `frontWindow`.
     */
    windowOfChat: Record<string, number>;
    /**
     * The window asks go to for a chat no window shows: the one in front
     * whose page hears them, else the one in front. Absent with no window.
     */
    frontWindow?: number;
    /** The tab each chat's agent works from, by its id, for every chat with one. */
    tabOfChat: Record<string, string>;
    /** The pages agents opened with no tab in the window, oldest first. */
    tabless: TablessPage[];
  };
}

/**
 * `TabHostState` read from a config's own functions, as main or a test has
 * it: every chat's asks go to the window `windowForChat` names for none,
 * and no chat has a tab.
 */
export function tabHostStateOf(
  config: Pick<WorkspaceConfig, "tablessPages" | "windowForChat">,
): TabHostState {
  const frontWindow = config.windowForChat?.(undefined);
  return {
    tabs: {
      tabOfChat: {},
      tabless: [...(config.tablessPages?.list() ?? [])],
      windowOfChat: {},
      ...(frontWindow === undefined ? {} : { frontWindow }),
    },
  };
}

/** The tab host's synchronous reads, answered from `state`. */
export function tabHostReads(state: { current(): TabHostState }): {
  chatTabOf: NonNullable<WorkspaceConfig["chatTabOf"]>;
  tablessPages: Pick<NonNullable<WorkspaceConfig["tablessPages"]>, "list">;
  windowForChat: NonNullable<WorkspaceConfig["windowForChat"]>;
} {
  return {
    chatTabOf: (chatId) => {
      const { tabOfChat } = state.current().tabs;
      return Object.hasOwn(tabOfChat, chatId) ? tabOfChat[chatId] : undefined;
    },
    tablessPages: { list: () => state.current().tabs.tabless },
    windowForChat: (chatId) => {
      const { frontWindow, windowOfChat } = state.current().tabs;
      return chatId !== undefined && Object.hasOwn(windowOfChat, chatId)
        ? windowOfChat[chatId]
        : frontWindow;
    },
  };
}
