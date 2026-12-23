import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { bookmarkListing } from "@/shared/bookmark-listing";
import { notAPageToRead } from "@/shared/window/agent-opens";
import { pageTabTitle } from "@/shared/window/file-tabs";
import { describedTab, groupReadOf } from "@/shared/window/group-awareness";
import { historyVisits } from "@/shared/window/history-visits";
import {
  groupLayoutOf,
  tabNamed,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { matchScreen } from "@/shared/window/window-href";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { readBookmarks } from "@/electron-main/bookmarks/serve-bookmarks";
import { guestArrived } from "@/electron-main/stores/workspace/tab-guests";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { SCREENS } from "@/shared/instrument-screens";
import { osConventionsFor } from "@/shared/os-conventions";
import { workingTabOf } from "@/shared/working-tab";
import {
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
  type BrowserTargetId,
  parseBrowserTargetId,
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
 * window, and for a document still loading. Undefined when it has no page
 * loaded to read.
 */
async function readPage(
  target: BrowserTargetId,
  named: string,
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  const until = Date.now() + READ_WAIT_MS;
  await guestArrived(target, READ_WAIT_MS);
  await getBrowserViewManager().pageLoaded(
    target,
    Math.max(0, until - Date.now()),
  );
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
 * text (`read`), a page of the chat's with no tab (kept in no group)
 * included, and the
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
    const pagesOf = (isWanted: (tab: (typeof state.tabs)[number]) => boolean) =>
      state.tabs.flatMap((tab) =>
        tab.kind === "page" && isWanted(tab)
          ? [
              {
                id: tab.id,
                targetId: visitIdOf(tab),
                title: tab.title ?? "",
                url: tab.url ?? "about:blank",
              },
            ]
          : [],
      );
    if (group === undefined) {
      return {
        ...(chat === undefined
          ? {}
          : {
              opened: pagesOf(
                (tab) => tab.group !== undefined && tab.openedBy === chat,
              ),
            }),
        windows: [],
      };
    }
    const read = groupReadOf(
      reading,
      group,
      own?.group === group ? own.id : undefined,
    );
    return {
      pages: pagesOf((tab) => tab.group === group),
      read: {
        ...read,
        layout: { ...read.layout, outOfSight: "noWindow" },
      },
      windows: [],
    };
  }
  if (action.kind === "read") {
    const found = tabNamed(state.tabs, action.tabId);
    // A page another chat's agent opened with no tab is no tab of this one's.
    const tab =
      found?.group === undefined &&
      found?.drawnIn === undefined &&
      found?.openedBy !== undefined &&
      found.openedBy !== chat
        ? undefined
        : found;
    const target =
      tab?.kind === "page" ? parseBrowserTargetId(visitIdOf(tab)) : null;
    if (isWindowOpen && target === null) {
      return undefined;
    }
    if (tab === undefined) {
      return { error: `no tab ${action.tabId} is open.` };
    }
    const named = tab.id;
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
    const { actions, more } =
      await hostClient().internal.activity.readActionsNewestFirst({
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
