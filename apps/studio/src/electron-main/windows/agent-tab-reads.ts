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
import { guestArrived } from "@/electron-main/stores/workspace/tab-guests";
import { SCREENS } from "@/shared/instrument-screens";
import { osConventionsFor } from "@/shared/os-conventions";
import { workingTabOf } from "@/shared/working-tab";
import {
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
  type BrowserTargetId,
  parseBrowserTargetId,
  readActionsNewestFirst,
  tablessPageNamed,
  type WindowTabAnswer,
  type WindowTabRequest,
} from "@instrument-org/workspace/electron";

/** Why an ask that needs a window on screen did nothing while none is open. */
export const NO_WINDOW_OPEN =
  "no window is open, so that waits until the user opens one.";

/** How many actions a history reads at most, as the window's does. */
const HISTORY_READ = 50;

/** How long a read waits for a page just opened to load before reading what it has. */
const READ_WAIT_MS = 10_000;

/** How long a page has to give its text before a read gives up on it. */
export const PAGE_TEXT_WAIT_MS = 5000;

/**
 * A page's text, by its own id, as the tab the agent names it by: waiting
 * for a page opened a moment ago that may still be on its way to its
 * window. Undefined when it has no page loaded to read.
 */
async function readPage(
  target: BrowserTargetId,
  named: string,
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  await guestArrived(target, READ_WAIT_MS);
  const text = await pageTextWithin(target, PAGE_TEXT_WAIT_MS);
  if (text === "timed out") {
    return {
      error: `the page in tab ${named} did not answer a read within ${PAGE_TEXT_WAIT_MS / 1000} seconds; it may be running a script or showing a dialog.`,
    };
  }
  return text === undefined
    ? undefined
    : { tabId: named, targetId: target, text };
}

/**
 * What an agent reads that main answers from what it keeps: a page tab's
 * text (`read`), a page of the chat's with no tab included, and the
 * bookmarks, with or without a window open, and with
 * none open its chat's tab group (`list`) and the places the person visited
 * (`history`, with no closed list, which is a window's), the group said to
 * be out of sight since no window is open (`outOfSight`). With a window open,
 * a tab main does not keep (a page a window's surface draws) or a file's
 * page is read by the window. Undefined for every other ask.
 */
export async function readInMain(
  state: WindowTabs,
  isWorkedIn: (group: string) => boolean,
  { action, chatId: chat }: Omit<WindowTabRequest, "requestId">,
  { isWindowOpen }: { isWindowOpen: boolean },
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  const reading = {
    titleOf,
    windowTabs: {
      allTabs: state.tabs,
      groupOnScreen: undefined,
      layoutOf: (group: string) => groupLayoutOf(state, group),
    },
  };
  if (action.kind === "list" && !isWindowOpen) {
    const own =
      chat === undefined
        ? undefined
        : workingTabOf(state.tabs, chat, isWorkedIn);
    const group = action.group ?? own?.group;
    if (group === undefined) {
      return { windows: [] };
    }
    const read = groupReadOf(
      reading,
      group,
      own?.group === group ? own.id : undefined,
    );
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
      read: {
        ...read,
        layout: { ...read.layout, outOfSight: "noWindow" },
      },
      windows: [],
    };
  }
  if (action.kind === "read") {
    const tab =
      state.tabs.find((each) => agentIdOf(each) === action.tabId) ??
      state.tabs.find((each) => each.id === action.tabId);
    // A page of the chat's with no tab is read from its guest as it is.
    const tabless = tablessPageNamed(action.tabId);
    if (tab === undefined && tabless !== undefined && tabless.chatId === chat) {
      return (
        (await readPage(tabless.targetId, tabless.tabId)) ?? {
          error: `tab ${tabless.tabId} has no page loaded to read.`,
        }
      );
    }
    const target = tab?.kind === "page" ? parseBrowserTargetId(tab.id) : null;
    if (isWindowOpen && target === null) {
      return undefined;
    }
    if (tab === undefined) {
      return { error: `no tab ${action.tabId} is open.` };
    }
    const named = agentIdOf(tab);
    if (target === null) {
      return { error: notAPageToRead(describedTab(reading, tab)) };
    }
    return (
      (await readPage(target, named)) ?? {
        error: isWindowOpen
          ? `tab ${named} has no page loaded to read; \`instrument window show ${named}\` loads it.`
          : `tab ${named} has no page loaded to read.`,
      }
    );
  }
  if (action.kind === "history" && !isWindowOpen) {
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
    const bookmarks = await bookmarksOnceRead();
    return bookmarks === undefined
      ? { error: BOOKMARKS_NOT_READ }
      : { bookmarks: bookmarkListing(bookmarks) };
  }
  return undefined;
}

/**
 * A page's text, or "timed out" when the page does not give it within
 * `waitMs`: a page running a script that never yields, or stopped at a
 * dialog, never answers the script that reads it.
 */
async function pageTextWithin(target: BrowserTargetId, waitMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = await Promise.race([
    getBrowserViewManager().readPageText(target),
    new Promise<"timed out">((resolve) => {
      timer = setTimeout(() => {
        resolve("timed out");
      }, waitMs);
    }),
  ]);
  clearTimeout(timer);
  return text;
}

/**
 * The bookmarks, once main has read them, or undefined when that takes
 * longer than an ask waits (`BOOKMARKS_READ_WAIT_MS`).
 */
export async function bookmarksOnceRead() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = await Promise.race([
    readBookmarks().then(({ bookmarks }) => bookmarks),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
      }, BOOKMARKS_READ_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  return read;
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
