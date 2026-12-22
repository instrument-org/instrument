import {
  APP_TABS_KEY,
  type KeptFile,
  TAB_GROUPS_KEY,
} from "@/shared/kept-state";
import {
  onKeptStateSet,
  PHONE_CHATS_KEY,
} from "@/electron-main/stores/workspace/kept-state";
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";
import { agentChatTabs } from "@/electron-main/windows/agent-tab-asks";
import {
  chatWindows,
  onAppWindowsChanged,
} from "@/electron-main/windows/app-window";
import {
  type MainStateSource,
  type TabHostState,
} from "@instrument-org/workspace/electron";
import { isEqual } from "radashi";

/** Which window and tab each chat works in, and the tabless pages, as main reads them now. */
function tabsNow(): TabHostState["tabs"] {
  return {
    ...chatWindows(),
    tabOfChat: agentChatTabs(),
    tabless: [...tablessPages.list()],
  };
}

/**
 * Whether a kept value is one `tabsNow` reads: the tabs of the tab groups,
 * a window's strip and the groups it lists, and the chats waiting for a
 * window to list their group.
 */
function isReadForTabs(file: KeptFile, key: string) {
  return (
    file === "groups" ||
    key === APP_TABS_KEY ||
    key === TAB_GROUPS_KEY ||
    key === PHONE_CHATS_KEY
  );
}

/**
 * Main's state of which window and tab each chat works in, and the tabless
 * pages, as the host reads it: read again once the windows or the kept tabs
 * change, as many changes as come in one go read once, and pushed when it
 * reads otherwise than it last did.
 */
export const tabHostState: MainStateSource<TabHostState> = {
  changes: (push) => {
    let sent = tabsNow();
    let isQueued = false;
    let isStopped = false;
    const pushChanged = () => {
      isQueued = false;
      if (isStopped) {
        return;
      }
      const tabs = tabsNow();
      if (!isEqual(tabs, sent)) {
        sent = tabs;
        push({ tabs });
      }
    };
    // Queued as the change is made, the read runs before any later step of
    // the call that made it, so the push goes out ahead of its answer.
    const readSoon = () => {
      if (!isQueued) {
        isQueued = true;
        queueMicrotask(pushChanged);
      }
    };
    const stops = [
      onAppWindowsChanged(readSoon),
      onKeptStateSet((file, key) => {
        if (isReadForTabs(file, key)) {
          readSoon();
        }
      }),
    ];
    return () => {
      isStopped = true;
      for (const stop of stops) {
        stop();
      }
    };
  },
  full: () => ({ tabs: tabsNow() }),
};
