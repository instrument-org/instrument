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
import { type TabHostState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";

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
 * reads otherwise than it was last sent.
 */
export const tabHostState = readOnChange<TabHostState>({
  onChange: (readSoon) => {
    const stops = [
      onAppWindowsChanged(readSoon),
      onKeptStateSet((file, key) => {
        if (isReadForTabs(file, key)) {
          readSoon();
        }
      }),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  },
  read: () => ({ tabs: tabsNow() }),
});
