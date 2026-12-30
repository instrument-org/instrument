import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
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
import { guestArrived } from "@/electron-main/stores/workspace/tab-guests";
import { SCREENS } from "@/shared/instrument-screens";
import { osConventionsFor } from "@/shared/os-conventions";
import { workingTabOf } from "@/shared/working-tab";
import {
  type BrowserTargetId,
  parseBrowserTargetId,
  type Refused,
} from "@instrument-org/workspace/schemas";
import {
  type TabAsk,
  type TabRead,
  type WindowTabAnswer,
} from "@instrument-org/workspace/tabs";

/** How long a read waits for a page just opened to load before reading what it has. */
const READ_WAIT_MS = 10_000;

/** How long a page has to give its text before a read gives up on it. */
export const PAGE_TEXT_WAIT_MS = 5000;

/**
 * A page's text, by its own id, as the tab the agent names it by: waiting
 * for a page opened a moment ago that may still be on its way to its
 * window, and for a document still loading.
 */
async function readPage(
  target: BrowserTargetId,
  named: string,
  { isWindowOpen }: { isWindowOpen: boolean },
): Promise<Refused | WindowTabAnswer> {
  const until = Date.now() + READ_WAIT_MS;
  await guestArrived(target, READ_WAIT_MS);
  await getBrowserViewManager().pageLoaded(
    target,
    Math.max(0, until - Date.now()),
  );
  return loadedPageText(target, named, { isWindowOpen });
}

/** The text of the page loaded in the tab the agent names, or why there is none to read. */
export async function loadedPageText(
  target: BrowserTargetId,
  named: string,
  { isWindowOpen = true }: { isWindowOpen?: boolean } = {},
): Promise<Refused | WindowTabAnswer> {
  const text = await pageTextWithin(target, PAGE_TEXT_WAIT_MS);
  if (text === "timed out") {
    return {
      refused: `the page in tab ${named} did not answer a read within ${PAGE_TEXT_WAIT_MS / 1000} seconds; it may be running a script or showing a dialog.`,
    };
  }
  if (text === undefined) {
    return {
      refused: isWindowOpen
        ? `tab ${named} has no page loaded to read; \`instrument window show ${named}\` loads it.`
        : `tab ${named} has no page loaded to read.`,
    };
  }
  return { tabId: named, targetId: target, text };
}

/**
 * What an agent reads that main answers from what it keeps: a page tab's
 * text (`read`), a page of the chat's with no tab (kept in no group)
 * included, with or without a window open, and with none open its chat's tab
 * group (`list`), said to be out of sight since no window is open
 * (`outOfSight`), and its history (`historyOf`), with no closed list, which
 * is a window's. With a window open, which page a tab main does not keep (a
 * page a window's surface draws) or a file's tab draws is the window's to
 * say. Undefined for every other ask.
 */
export async function readInMain(
  state: WindowTabs,
  isWorkedIn: (group: string) => boolean,
  { action, chatId: chat }: Pick<TabAsk<TabRead>, "action" | "chatId">,
  { isWindowOpen }: { isWindowOpen: boolean },
): Promise<Refused | undefined | WindowTabAnswer> {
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
      return { refused: `no tab ${action.tabId} is open.` };
    }
    const named = tab.id;
    if (target === null) {
      return { refused: notAPageToRead(describedTab(reading, tab)) };
    }
    return readPage(target, named, { isWindowOpen });
  }
  if (action.kind === "history" && !isWindowOpen) {
    return { history: historyOf(action, []) };
  }
  return undefined;
}

/**
 * History as an agent reads it, newest first: the places the person visited,
 * as the ask says they did, among `closed`, what a window's list of closed
 * tabs has. No close from before the oldest visit read is among them.
 */
export function historyOf(
  { limit, visited }: Extract<TabRead, { kind: "history" }>,
  closed: NonNullable<WindowTabAnswer["history"]>,
): NonNullable<WindowTabAnswer["history"]> {
  const { readFrom, visits } = historyVisits({
    ...(visited ?? { actions: [], isComplete: true }),
    trash: osConventionsFor(process.platform).trash,
  });
  return [...closed.filter(({ at }) => at >= readFrom), ...visits]
    .toSorted((a, b) => b.at - a.at)
    .slice(0, limit);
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
