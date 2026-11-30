import { type WindowTab } from "@/client/atoms/window";
import { bookmarkListing } from "@/client/bookmarks/listing";
import { notAPageToRead } from "@/client/components/window/agent-opens";
import { pageTabTitle } from "@/client/components/window/file-tabs";
import {
  describedTab,
  groupReadOf,
} from "@/client/components/window/group-awareness";
import { historyVisits } from "@/client/components/window/history-visits";
import { agentIdOf } from "@/client/components/window/tab-history";
import {
  groupLayoutOf,
  type WindowTabs,
} from "@/client/components/window/tab-model";
import { matchScreen } from "@/client/components/window/window-href";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { readBookmarks } from "@/electron-main/bookmarks/serve-bookmarks";
import { SCREENS } from "@/shared/instrument-screens";
import { osConventionsFor } from "@/shared/os-conventions";
import { workingTabOf } from "@/shared/working-tab";
import {
  parseBrowserTargetId,
  readActionsNewestFirst,
  type WindowTabAnswer,
  type WindowTabRequest,
} from "@instrument-org/workspace/electron";

/** Why an ask that needs a window on screen did nothing while none is open. */
export const NO_WINDOW_OPEN =
  "no window is open, so that waits until the user opens one.";

/** How many actions a history reads at most, as the window's does. */
const HISTORY_READ = 50;

/**
 * What an agent reads with no window open, answered by main from what it
 * keeps: its chat's tab group (`list`), a page's text (`read`), the places
 * the person visited (`history`, with no closed list, which is a window's),
 * and the bookmarks. Undefined for every other ask.
 */
export async function readWithNoWindow(
  state: WindowTabs,
  isWorkedIn: (group: string) => boolean,
  { action, chatId: chat }: Omit<WindowTabRequest, "requestId">,
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  const reading = {
    titleOf,
    windowTabs: {
      allTabs: state.tabs,
      groupOnScreen: undefined,
      layoutOf: (group: string) => groupLayoutOf(state, group),
    },
  };
  if (action.kind === "list") {
    const own =
      chat === undefined
        ? undefined
        : workingTabOf(state.tabs, chat, isWorkedIn);
    const group = action.group ?? own?.group;
    if (group === undefined) {
      return { windows: [] };
    }
    return {
      pages: state.tabs.flatMap((tab) =>
        tab.group === group && tab.kind === "page"
          ? [
              {
                id: agentIdOf(tab),
                targetId: tab.id,
                title: tab.title ?? "",
                url: tab.url ?? "about:blank",
              },
            ]
          : [],
      ),
      read: groupReadOf(
        reading,
        group,
        own?.group === group ? own.id : undefined,
      ),
      windows: [],
    };
  }
  if (action.kind === "read") {
    const tab =
      state.tabs.find((each) => agentIdOf(each) === action.tabId) ??
      state.tabs.find((each) => each.id === action.tabId);
    if (tab === undefined) {
      return { error: `no tab ${action.tabId} is open.` };
    }
    const named = agentIdOf(tab);
    const target = parseBrowserTargetId(tab.id);
    if (tab.kind !== "page" || target === null) {
      return { error: notAPageToRead(describedTab(reading, tab)) };
    }
    const text = await getBrowserViewManager().readPageText(target);
    return text === undefined
      ? { error: `tab ${named} has no page loaded to read.` }
      : { tabId: named, targetId: tab.id, text };
  }
  if (action.kind === "history") {
    if (action.closedOnly) {
      return { history: [] };
    }
    const limit = Math.max(action.limit, HISTORY_READ);
    const { actions, more } = await readActionsNewestFirst({
      limit,
      since: 0,
      skip: 0,
      until: Date.now(),
    });
    const { visits } = historyVisits({
      actions,
      isComplete: !more,
      trash: osConventionsFor(process.platform).trash,
    });
    return {
      history: visits.toSorted((a, b) => b.at - a.at).slice(0, action.limit),
    };
  }
  if (action.kind === "bookmarks") {
    return { bookmarks: bookmarkListing((await readBookmarks()).bookmarks) };
  }
  return undefined;
}

/**
 * What a tab is called with no window to name it: a page by its title or
 * address, a built-in page by its name, a chat as a chat.
 */
function titleOf(tab: WindowTab): string {
  if (tab.kind === "page") {
    return pageTabTitle(tab);
  }
  if (matchScreen(tab.href).kind === "chat") {
    return "Chat";
  }
  return (
    Object.values(SCREENS).find(
      (screen) => "href" in screen && screen.href === tab.href,
    )?.title ?? tab.href
  );
}
