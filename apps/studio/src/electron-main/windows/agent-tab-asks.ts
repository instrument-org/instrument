import {
  agentChangeOps,
  allBookmarksAdd,
  bookmarkChangesBetween,
} from "@/shared/bookmark-agent-changes";
import { listedBookmark } from "@/shared/bookmark-listing";
import { freshTabId } from "@/shared/tab-actions";
import { closedGroupTabOf, closedSideOf } from "@/shared/window/closed-entry";
import { joinTabGroups } from "@/shared/window/tab-members";
import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { isFollowedTo } from "@/shared/window/beside-chat";
import { groupLayoutOf, tabNamed } from "@/shared/window/tab-model";
import { type TabOpValue } from "@/shared/window/tab-ops";
import { newGroupKey } from "@/shared/window/window-href";
import { applyBookmarkOpsFromMain } from "@/electron-main/bookmarks/serve-bookmarks";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  agentPageInNamedGroup,
  agentPageOpen,
  chatGroupGiven,
  groupsWorkedIn,
} from "@/electron-main/stores/workspace/agent-page-opens";
import { agentGroupChange } from "@/electron-main/stores/workspace/agent-group-changes";
import {
  agentCloseOnList,
  agentTabClose,
} from "@/electron-main/stores/workspace/agent-tab-closes";
import {
  changeProjectWells,
  hostedPageOwner,
  hostedPagesOfTab,
  isGroupInClosedWindow,
  isGroupWaitingForWindow,
  keptTabsOf,
  putOnClosedList,
} from "@/electron-main/stores/workspace/kept-state";
import { wasPickedSince } from "@/electron-main/stores/workspace/person-picks";
import { askTabsInMain } from "@/electron-main/stores/workspace/serve-tab-asks";
import { makeTabGuest } from "@/electron-main/stores/workspace/tab-guests";
import { tabMembersIn } from "@/electron-main/stores/workspace/tab-service";
import { rememberGivenGroup } from "@/electron-main/stores/workspace/tabless-pages";
import {
  bookmarksOnceRead,
  NO_WINDOW_OPEN,
  readInMain,
} from "@/electron-main/windows/agent-tab-reads";
import {
  askWindow,
  getAppWindows,
  hostWindowForGroup,
  isGroupOnScreen,
  isListedOpen,
  listChatGroupInNextWindow,
  windowWithClosed,
} from "@/electron-main/windows/app-window";
import { pageHostId } from "@/electron-main/windows/page-host";
import { isScheduledRunUnderWay } from "@/electron-main/schedules/runs-under-way";
import { workingTabOf } from "@/shared/working-tab";
import {
  BOOKMARKS_NOT_READ,
  browserTargetOrNull,
  type ChatId,
  StoreId,
  type WindowTabAnswer,
  type WindowTabRequest,
} from "@instrument-org/workspace/electron";
import { BrowserWindow, webContents } from "electron";

/**
 * What an agent asks of the tabs, answered first here, from the tabs and
 * the bookmarks main keeps, whichever window shows them: a page tab's text
 * (`readInMain`); a tab or a tab group closed (`agentTabClose`); a page
 * opened beside its chat's tab or into a group it named, and a page it made
 * given its tab there (`adopt`, `agentPageOpen`); the page it works in
 * brought up over another of its own (`follow`); a page tab's guest brought
 * back (`restore`); a close reopened, by the window whose closed list has
 * it; a group's sides joined, its pin or its name; and the bookmarks
 * listed, kept or changed. Main makes each page's guest, in the
 * window it picks (`hostWindowForGroup`).
 *
 * Undefined for every other ask, which goes to the window main names for
 * the chat (`askWindow`), with the chat's tab main reads (`agentChatTab`):
 * what is drawn on screen or kept by one window (look, showing, placing or
 * making a group, moving tabs, a new window, a step, the closed list and
 * History, a screen opened, handed over or put in a tab's place, a file's
 * page, the window list with what each tab is called).
 *
 * With no window open, main answers every ask: what an agent reads from what
 * it keeps (`readInMain`), and what needs a window on screen with why it did
 * nothing. A chat with no tab in any group is given a group of its own for
 * its pages, which the next window lists (`chatGroupGiven`), and each page is
 * mounted in a window out of sight until a window shows it (`page-host.ts`).
 *
 * A chat whose tabs are only in groups a window closed to come back lists,
 * open windows or none, works in that group: its pages open there, mounted
 * out of sight, and are there when that window comes back or another shows
 * the group.
 */
export async function answerAgentTabAsk(
  request: Omit<WindowTabRequest, "requestId">,
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  const isWindowOpen = getAppWindows().length > 0;
  const answer =
    (await readInMain(keptGroups(), groupsWorkedInBy(request.chatId), request, {
      isWindowOpen,
    })) ?? (await answerInMain(request, { isWindowOpen }));
  return answer ?? (isWindowOpen ? undefined : { error: NO_WINDOW_OPEN });
}

/**
 * The tab a chat's agent works from, as main reads it (`groupsWorkedIn`),
 * which an ask a window answers carries (`WorkspaceConfig.chatTabOf`).
 */
export function agentChatTab(chat: ChatId): string | undefined {
  return workingTabOf(keptGroupsTabs(), chat, groupsWorkedInBy(chat))?.id;
}

/** The asks main answers whether or not a window is open (`answerAgentTabAsk`). */
async function answerInMain(
  request: Omit<WindowTabRequest, "requestId">,
  { isWindowOpen }: { isWindowOpen: boolean },
): Promise<Omit<WindowTabAnswer, "requestId"> | undefined> {
  const { action, chatId: chat } = request;
  if (action.kind === "close" || action.kind === "closeGroup") {
    return closeForAgent(request);
  }
  if (action.kind === "reopenClosed" && isWindowOpen) {
    return reopenForAgent(action);
  }
  if (action.kind === "follow") {
    return followAgent(action, chat);
  }
  if (
    action.kind === "joinSides" ||
    action.kind === "pinGroup" ||
    action.kind === "nameGroup" ||
    action.kind === "setGroupProject"
  ) {
    const change = agentGroupChange(keptGroups(), action);
    if ("error" in change) {
      return change;
    }
    askTabsInMain(change.command);
    if (change.wells !== undefined) {
      changeProjectWells(change.wells);
    }
    return {};
  }
  if (action.kind === "addBookmark" || action.kind === "changeBookmarks") {
    return changeBookmarksForAgent(action);
  }
  if (action.kind === "restore") {
    const tab = namedTab(action.tabId);
    const host = guestHostOf(tab?.group, chat);
    // A file's page is its window's. With no window open, a page comes back
    // out of sight.
    if (tab?.kind !== "page" || (host === undefined && isWindowOpen)) {
      return undefined;
    }
    makeTabGuest(
      {
        id: visitIdOf(tab),
        ...(tab.url && tab.url !== "about:blank"
          ? { restoreUrl: tab.url }
          : {}),
      },
      host,
    );
    return { tabId: tab.id, targetId: visitIdOf(tab) };
  }
  const made = { id: StoreId.newTabId(), now: Date.now() };
  const placeOpen = () =>
    agentPageOpen(
      keptGroupsTabs(),
      groupsWorkedInBy(chat),
      request,
      made,
      isGroupOnScreen,
    );
  let open = placeOpen();
  if (
    open === undefined &&
    action.kind === "open" &&
    action.target.kind === "page" &&
    action.group !== undefined
  ) {
    return openInNamedGroup(
      {
        chat,
        front: action.front === true,
        group: action.group,
        url: action.target.url,
      },
      made,
    );
  }
  // A scheduled run's chat gets a group even with a window open, listed in
  // its sidebar only now that the run opened a page.
  if (
    chat !== undefined &&
    (!isWindowOpen || isScheduledRunUnderWay(chat)) &&
    open &&
    "error" in open
  ) {
    const given = chatGroupGiven(keptGroupsTabs(), chat, {
      group: newGroupKey(),
      id: StoreId.newTabId(),
    });
    if (given !== undefined) {
      askTabsInMain(given);
      listChatGroupInNextWindow(chat);
      open = placeOpen();
    }
  }
  if (open === undefined || "error" in open) {
    return open;
  }
  const { command, group, id } = open;
  let tabId: string = id;
  let behind: boolean | undefined;
  if (command !== undefined) {
    // With no window open, none: the page is mounted out of sight.
    const host = guestHostOf(group, chat);
    const placed = askTabsInMain(
      {
        ...command,
        // A page the agent asked to show sounds as one the person opened
        // from a window with focus does.
        ...(command.guest !== undefined &&
        action.kind === "open" &&
        action.show &&
        isFocused(host)
          ? { guest: { ...command.guest, allowSound: true } }
          : {}),
      },
      { host },
    ) as TabOpValue<"adoptPageBesideChat" | "openPageBesideChat">;
    if (placed === undefined) {
      return { error: "the window did not open a tab." };
    }
    // No tab was kept, so no guest was made for one (`applyTabAsk`).
    if ("unopened" in placed) {
      return placed;
    }
    if ("given" in placed) {
      rememberGivenGroup(placed.given);
    }
    tabId = placed.id;
    behind = !placed.front;
  }
  if (chat !== undefined) {
    askTabsInMain({ args: [tabId, chat], op: "markOpenedBy" });
  }
  const kept = keptGroupsTabs().find((tab) => tab.id === tabId);
  return {
    ...(behind === undefined || action.kind !== "open" ? {} : { behind }),
    tabId: kept === undefined ? tabId : kept.id,
    targetId: kept?.kind === "page" ? visitIdOf(kept) : tabId,
  };
}

/**
 * A page an agent opens into a tab group it named, not its chat's
 * (`agentPageInNamedGroup`), marked as its chat's.
 */
function openInNamedGroup(
  {
    chat,
    front,
    group,
    url,
  }: {
    chat: ChatId | undefined;
    front: boolean;
    group: string;
    url: string | undefined;
  },
  made: { id: StoreId.Tab; now: number },
): Omit<WindowTabAnswer, "requestId"> {
  const open = agentPageInNamedGroup(
    keptGroups(),
    { front, group, isOnScreen: isGroupOnScreen(group), url },
    made,
  );
  if ("error" in open) {
    return open;
  }
  askTabsInMain(open.command, { host: guestHostOf(group, chat) });
  if (chat !== undefined) {
    askTabsInMain({ args: [made.id, chat], op: "markOpenedBy" });
  }
  const kept = keptGroupsTabs().find((tab) => tab.id === made.id);
  return kept === undefined
    ? { error: "the window did not open a tab." }
    : { behind: open.behind, tabId: kept.id, targetId: made.id };
}

/**
 * A bookmark an agent keeps, as a menu's Add to Bookmarks keeps it
 * (`allBookmarksAdd`), or a change it asks of the bookmarks
 * (`agentChangeOps`), made in the bookmarks main keeps and answered with
 * what became of each.
 */
async function changeBookmarksForAgent(
  action: Extract<
    WindowTabRequest["action"],
    { kind: "addBookmark" | "changeBookmarks" }
  >,
): Promise<Omit<WindowTabAnswer, "requestId">> {
  const before = await bookmarksOnceRead();
  if (before === undefined) {
    return { error: BOOKMARKS_NOT_READ };
  }
  const added =
    action.kind === "addBookmark"
      ? allBookmarksAdd(before, action, crypto.randomUUID())
      : undefined;
  const made =
    action.kind === "changeBookmarks"
      ? agentChangeOps(before, action.change)
      : {
          ops: added?.isNew
            ? [{ bookmark: added.bookmark, type: "add" as const }]
            : [],
        };
  if ("error" in made) {
    return { error: made.error };
  }
  if (made.ops.length > 0) {
    await applyBookmarkOpsFromMain(made.ops);
  }
  const after = (await bookmarksOnceRead()) ?? before;
  return {
    bookmarkChanges: bookmarkChangesBetween(before, after),
    ...(added === undefined
      ? {}
      : {
          bookmark: {
            ...listedBookmark(after, added.bookmark),
            isNew: added.isNew,
          },
        }),
  };
}

/**
 * Brings up the page a chat's agent works in where it may (`isFollowedTo`),
 * on its side of its group and nothing more: no window changes the group it
 * shows, and the keyboard stays where it is. A page is the person's once
 * they used it, or picked its tab since the agent's turn began.
 */
function followAgent(
  { since, tabId }: Extract<WindowTabRequest["action"], { kind: "follow" }>,
  chat: ChatId | undefined,
): Omit<WindowTabAnswer, "requestId"> {
  const tab = namedTab(tabId);
  if (tab === undefined) {
    return { error: `no tab ${tabId} is open.` };
  }
  const isPersons = (each: WindowTab) => {
    const target = browserTargetOrNull(visitIdOf(each));
    return (
      wasPickedSince(each.id, since) ||
      (target !== null && getBrowserViewManager().isPageUsedByPerson(target))
    );
  };
  if (
    chat !== undefined &&
    tab.group !== undefined &&
    isFollowedTo(groupLayoutOf(keptGroups(), tab.group), tab.id, {
      chat,
      isPersons,
    })
  ) {
    askTabsInMain({ args: [tab.id], op: "raiseTab" });
  }
  return { tabId: tab.id };
}

/**
 * An agent's reopen of a close on the closed list, by its entry, sent to the
 * window whose list has it, which may be another than its chat's. Asked in
 * a turn the person started (`isPersonsTurn`), the window reopens it as
 * their own restore does, switching to it; otherwise it stays on the group
 * it shows, where it is (`byAgent`). Answers the group a tab or side went
 * back into where that group is still open. Undefined where no open
 * window's list has it yet, for the chat's window.
 */
function reopenForAgent({
  entry,
  isPersonsTurn,
}: Extract<WindowTabRequest["action"], { kind: "reopenClosed" }>) {
  const found = windowWithClosed(entry);
  if (found === undefined) {
    return undefined;
  }
  const group =
    closedSideOf(found.closed)?.group ?? closedGroupTabOf(found.closed)?.group;
  const isOpenStill =
    group !== undefined && keptGroups().tabs.some((tab) => tab.group === group);
  askWindow(found.window, {
    ...(isPersonsTurn === true
      ? {}
      : {
          byAgent: true,
          ...(group === undefined
            ? {}
            : { isOnScreen: isGroupOnScreen(group) }),
        }),
    entry,
    type: "reopenClosed",
  });
  return isOpenStill ? { group } : {};
}

/**
 * An agent's close, made by main (`agentTabClose`), what it took out put on
 * the closed list first (`agentCloseOnList`): the list of the window that
 * lists its group, else the next window to open's, so every close an agent
 * makes has an Undo.
 */
function closeForAgent(request: Omit<WindowTabRequest, "requestId">) {
  const state = keptGroups();
  const close = agentTabClose(state, request, {
    hostedPageOwner,
    hostedPagesOf: hostedPagesOfTab,
    isOnScreen: isGroupOnScreen,
    newTabId: StoreId.newTabId(),
    personUsed: (page) => {
      const target = browserTargetOrNull(page);
      return (
        target !== null &&
        getBrowserViewManager().browser.personInputAt(target) !== undefined
      );
    },
  });
  if (close === undefined || "error" in close || "workedIn" in close) {
    return close;
  }
  const { answer, closed, commands } = close;
  const onList =
    closed === undefined
      ? undefined
      : agentCloseOnList(state, closed, freshTabId());
  if (closed !== undefined && onList !== undefined) {
    putOnClosedList(closed.group, onList);
  }
  for (const command of commands) {
    askTabsInMain(command);
  }
  return answer;
}

/**
 * Whether a chat's agent works in a tab group: one an open window lists, or
 * one the app gave a chat with no window open, which the next window lists.
 */
function isWorkedIn(group: string) {
  return isListedOpen(group) || isGroupWaitingForWindow(group);
}

/** The groups a chat's agent works in, as main keeps them (`groupsWorkedIn`). */
function groupsWorkedInBy(chat: ChatId | undefined) {
  return groupsWorkedIn(keptGroupsTabs(), chat, {
    isInClosedWindow: isGroupInClosedWindow,
    isOpen: isWorkedIn,
  });
}

/**
 * The window to mount a page of a tab group in: the window out of sight for
 * a group only a window closed to come back lists, where the page waits for
 * a window to show the group, else the one `hostWindowForGroup` picks.
 */
function guestHostOf(group: string | undefined, chat: string | undefined) {
  return (
    (group !== undefined && isGroupInClosedWindow(group)
      ? pageHostId()
      : undefined) ?? hostWindowForGroup(group, chat)
  );
}

/** The groups every window shares, as main keeps them. */
function keptGroups() {
  return joinTabGroups(
    new Map(tabMembersIn("groups", keptTabsOf(undefined).groups)),
  );
}

/** The tabs of the groups every window shares, as main keeps them. */
function keptGroupsTabs() {
  return keptGroups().tabs;
}

/** The tab an id an agent holds names. */
function namedTab(id: string) {
  return tabNamed(keptGroupsTabs(), id);
}

/** Whether the window a guest goes to has the focus. */
function isFocused(host: number | undefined) {
  const contents = host === undefined ? undefined : webContents.fromId(host);
  return (
    contents !== undefined &&
    BrowserWindow.fromWebContents(contents)?.isFocused() === true
  );
}
