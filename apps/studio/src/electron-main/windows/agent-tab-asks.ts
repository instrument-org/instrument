import {
  type AgentTabAsk,
  type PageMarks,
} from "@/shared/window/agent-tab-ask";
import { workingTabOf } from "@/shared/working-tab";
import { freshTabId } from "@/shared/tab-actions";
import { closedInGroup } from "@/shared/window/closed-entry";
import { joinTabGroups } from "@/shared/window/tab-members";
import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { isFollowedTo } from "@/shared/window/beside-chat";
import {
  groupLayoutOf,
  type PageGivenGroup,
  tabNamed,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { type TabOpValue } from "@/shared/window/tab-ops";
import { newGroupKey } from "@/shared/window/window-href";
import { noteAgentWork } from "@/electron-main/browser-view/agent-work";
import {
  notePageOpening,
  notePageSession,
} from "@/electron-main/browser-view/page-sessions";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { listCaptures } from "@/electron-main/browser-view/page-capture";
import { isScheduledRunUnderWay } from "@/electron-main/lib/agent-facts";
import { browserSessionDir } from "@/electron-main/lib/main-place";
import {
  agentPageInNamedGroup,
  agentPageOpen,
  chatGroupGiven,
  groupsWorkedIn,
  tablessPagePlace,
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
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";
import {
  historyOf,
  loadedPageText,
  readInMain,
} from "@/electron-main/windows/agent-tab-reads";
import {
  askWindow,
  closedInOtherWindows,
  getAppWindows,
  hostWindowForGroup,
  isGroupOnScreen,
  isListedOpen,
  listChatGroupInNextWindow,
  pageHearingAgents,
  tabGroupsByWindow,
  reopenWhereGroupMoved,
  windowWithClosed,
} from "@/electron-main/windows/app-window";
import { askWindowTabs } from "@/electron-main/windows/ask-window-tabs";
import { pageHostId } from "@/electron-main/windows/page-host";
import {
  AbsolutePathSchema,
  browserTargetOf,
  browserTargetOrNull,
  type BrowserTargetId,
  type ChatId,
  parseBrowserTargetId,
  StoreId,
  type Refused,
} from "@instrument-org/workspace/schemas";
import {
  type AgentTabs,
  NO_WINDOW_OPEN,
  type TabAct,
  type TabAsk,
  type TabRead,
  WINDOW_DID_NOT_ANSWER,
  type WindowTabAnswer,
} from "@instrument-org/workspace/tabs";
import { type TablessPage } from "@instrument-org/workspace/workspace-host-protocol";
import { BrowserWindow, type WebContents, webContents } from "electron";
import { noop } from "radashi";

/**
 * What an agent asks of the tabs (`TabHost.tabs`), answered here,
 * from the tabs main keeps, whichever window shows them, where it can be: a
 * page tab's text (`readInMain`); a tab or a tab group closed
 * (`agentTabClose`); a page opened beside its chat's tab or into a group it
 * named (`agentPageOpen`); the page it works in brought up over another of its
 * own (`follow`); a page tab's guest brought back (`restore`); a
 * close reopened, by the window whose closed list has it; and a group's
 * sides joined, its pin or its name. Main makes each page's guest, in the
 * window it picks (`hostWindowForGroup`).
 *
 * Every other ask goes to the window that shows the chat, or the one in
 * front (`askWindowTabs`), with what main knows that it needs: what is drawn
 * on screen or kept by one window (look, showing, placing or making a group,
 * moving tabs, a new window, a step, the closed list, a screen opened,
 * handed over or put in a tab's place, a file's page, the window list with
 * what each tab is called).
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
export const agentTabs = { act, read: readTabs } satisfies AgentTabs;

/**
 * One thing done to the tabs. A page of the chat's with no tab
 * (`tablessPages`) that the ask acts on is given its tab first, and has none
 * again where the act was refused, did nothing, was taken back or went
 * unanswered, its group as it was (`pageBackToNoGroup`, which leaves a group
 * that changed since as it is). One brought across keeps its tab whatever
 * the window makes of the move, since the agent is working in it.
 */
async function act(
  ask: TabAsk<TabAct>,
  signal?: AbortSignal,
): ReturnType<AgentTabs["act"]> {
  signal?.throwIfAborted();
  const { action } = ask;
  const isWindowOpen = getAppWindows().length > 0;
  const own = ownTablessPages(ask);
  const [page] = own;
  if (page !== undefined && action.kind === "close") {
    // The tab goes as its guest does; one gone already is closed.
    await getBrowserViewManager()
      .browser.closeTarget(page.targetId)
      .catch(() => undefined);
    return { answer: { tabId: page.tabId } };
  }
  if (page !== undefined && action.kind === "restore") {
    return { answer: { tabId: page.tabId, targetId: page.targetId } };
  }
  if (action.kind === "restore") {
    return onceItsPageIsUp(await actOnTabs(ask, { isWindowOpen, signal }));
  }
  const isWorkedInNow = action.kind === "bringAcross";
  const given =
    isWindowOpen || isWorkedInNow
      ? own.flatMap(
          (each) =>
            tabGivenTo(each, { isWindowOpen, waits: isWorkedInNow }) ?? [],
        )
      : [];
  const takeTabsBack = () => {
    for (const each of given.toReversed()) {
      askTabsInMain({ args: [each], op: "pageBackToNoGroup" });
    }
  };
  let came: Awaited<ReturnType<AgentTabs["act"]>>;
  try {
    came = await actOnTabs(ask, { isWindowOpen, signal });
  } catch (error) {
    takeTabsBack();
    throw error;
  }
  if (!isWorkedInNow && !isDone(came)) {
    takeTabsBack();
  }
  return came;
}

/**
 * What a page tab's `restore` came to, answered once the guest it brings
 * back has attached, so the agent's next command finds it. Asking the
 * browser for a guest already on its way waits for that one.
 */
async function onceItsPageIsUp(
  came: Awaited<ReturnType<AgentTabs["act"]>>,
): ReturnType<AgentTabs["act"]> {
  const targetId =
    "answer" in came ? parseBrowserTargetId(came.answer.targetId ?? "") : null;
  if (targetId === null) {
    return came;
  }
  return getBrowserViewManager()
    .browser.createTarget(
      targetId,
      AbsolutePathSchema.parse(browserSessionDir()),
    )
    .then(
      () => came,
      () => ({ refused: "its page did not come back." }),
    );
}

/** An act on tabs that each have one, by main or by a window. */
async function actOnTabs(
  ask: TabAsk<TabAct>,
  {
    isWindowOpen,
    signal,
  }: { isWindowOpen: boolean; signal: AbortSignal | undefined },
): ReturnType<AgentTabs["act"]> {
  const inMain = actInMain(ask, { isWindowOpen });
  if (inMain !== undefined) {
    return "refused" in inMain ? inMain : { answer: inMain };
  }
  if (!isWindowOpen) {
    return { refused: NO_WINDOW_OPEN };
  }
  const contents = windowAsked(ask);
  if (contents === undefined) {
    return { refused: WINDOW_DID_NOT_ANSWER };
  }
  const comesBackAt = unloadedPageAt(ask.action);
  const answer = await askWindowTabs(contents, askOf(ask, contents), signal);
  if (answer === undefined) {
    return { noAnswer: true };
  }
  if ("refused" in answer) {
    return answer;
  }
  noteSentInPlace(ask, answer, { comesBackAt });
  return { answer };
}

/** The address of the page of a tab an agent sends elsewhere (`replace`), where the page is unloaded. */
function unloadedPageAt(action: TabAct): string | undefined {
  const tab = action.kind === "replace" ? namedTab(action.tabId) : undefined;
  const page =
    tab?.kind === "page" ? browserTargetOrNull(visitIdOf(tab)) : null;
  return tab?.kind === "page" &&
    page !== null &&
    getBrowserViewManager().browser.getTargetMeta(page) === null
    ? tab.url
    : undefined;
}

/**
 * Notes the page a window sent to an address in a tab that was there already
 * (`replace`) as its session's, on its way there, as `openInMain` notes one in
 * a tab of its own. The window answers as it sends the page, before anything
 * can come back from the address.
 */
function noteSentInPlace(
  { action, opensFor }: TabAsk<TabAct>,
  { targetId, workedIn }: WindowTabAnswer,
  { comesBackAt }: { comesBackAt: string | undefined },
) {
  const page = parseBrowserTargetId(targetId ?? "");
  if (
    action.kind !== "replace" ||
    action.target.kind !== "page" ||
    action.target.url === undefined ||
    opensFor === undefined ||
    workedIn !== undefined ||
    page === null
  ) {
    return;
  }
  notePageSession(page, opensFor);
  notePageOpening(page, {
    address: action.target.url,
    goBack: () => showBefore(page, { comesBackAt }),
  });
}

/**
 * Has the tab a page was sent in, where the address was a file to download,
 * show what it did before: the page still up in it, that page loaded again
 * where it was unloaded (`comesBackAt`), or the step before it in the tab.
 * Answers the tab's id; nothing where the tab had shown nothing.
 */
function showBefore(
  page: BrowserTargetId,
  { comesBackAt }: { comesBackAt: string | undefined },
): string | undefined {
  const tab = tabShowing(page);
  if (tab === undefined) {
    return undefined;
  }
  const manager = getBrowserViewManager();
  const shown = manager.browser.getTargetAddress(page);
  const isUp = shown !== undefined && shown !== "" && shown !== "about:blank";
  const address = isUp ? shown : comesBackAt;
  if (address !== undefined) {
    askTabsInMain({ args: [tab.id, address], op: "pageNavigated" });
    if (!isUp) {
      manager.loadPage(page, address).catch(noop);
    }
    return tab.id;
  }
  if (!tab.past?.length) {
    return undefined;
  }
  askTabsInMain({ args: [page], op: "pageBecameDownload" });
  return tab.id;
}

/** Something read from the tabs, by main or by a window. */
async function readTabs(
  ask: TabAsk<TabRead>,
  signal?: AbortSignal,
): ReturnType<AgentTabs["read"]> {
  signal?.throwIfAborted();
  const { action } = ask;
  const isWindowOpen = getAppWindows().length > 0;
  const inMain = await readInMain(
    keptGroups(),
    groupsWorkedInBy(ask.chatId),
    ask,
    { isWindowOpen },
  );
  if (inMain !== undefined) {
    return "refused" in inMain ? inMain : { answer: inMain };
  }
  if (!isWindowOpen) {
    return { refused: NO_WINDOW_OPEN };
  }
  const contents = windowAsked(ask);
  const answer =
    contents &&
    (await askWindowTabs(
      contents,
      askOf(
        // Main has the places visited already, and a window only what closed.
        action.kind === "history"
          ? { ...ask, action: { kind: "history", limit: action.limit } }
          : ask,
        contents,
      ),
      signal,
    ));
  if (answer === undefined) {
    return { refused: WINDOW_DID_NOT_ANSWER };
  }
  if ("refused" in answer) {
    return answer;
  }
  if (action.kind === "history") {
    return {
      answer: { ...answer, history: historyOf(action, answer.history ?? []) },
    };
  }
  // A window names the page a file's tab draws, whose text main reads.
  const target = parseBrowserTargetId(answer.targetId ?? "");
  if (action.kind === "read" && target !== null) {
    const text = await loadedPageText(target, answer.tabId ?? action.tabId);
    return "refused" in text ? text : { answer: text };
  }
  return { answer };
}

/** Whether an act did what it was asked. */
function isDone(came: Awaited<ReturnType<AgentTabs["act"]>>) {
  return (
    "answer" in came &&
    came.answer.unshown !== true &&
    came.answer.unopened !== true &&
    came.answer.workedIn === undefined
  );
}

/** The page of the window an ask goes to: the one it names, else its chat's; none for a chat that is gone. */
function windowAsked({ chatId, window }: TabAsk) {
  if (window !== undefined) {
    return pageHearingAgents({ window });
  }
  return chatId === undefined ? undefined : pageHearingAgents({ chatId });
}

/** An ask as its window hears it, with what main knows that the window needs. */
function askOf(
  { action, chatId, deadline, file }: TabAsk,
  contents: WebContents,
): Omit<AgentTabAsk, "id"> {
  const chatTab = chatId === undefined ? undefined : agentChatTab(chatId)?.id;
  return {
    action,
    ...(chatId === undefined ? {} : { chatId }),
    ...(chatTab === undefined ? {} : { chatTab }),
    ...(action.kind === "history" && chatId !== undefined
      ? { closedElsewhere: closedInOtherWindows(contents.id) }
      : {}),
    deadline,
    ...(file === undefined ? {} : { file }),
    ...(action.kind === "list" ? { pageMarks: pageMarks() } : {}),
    windows: tabGroupsByWindow(contents.id),
  };
}

/** What the pages in every window's tabs are marked with: using the microphone or camera, or not reached. */
function pageMarks(): PageMarks {
  return {
    unreached: getBrowserViewManager().unreachedTargets(),
    using: listCaptures().flatMap(({ paused, targetId, using }) =>
      using.audio || using.video
        ? [
            {
              camera: using.video,
              microphone: using.audio,
              paused,
              targetId,
            },
          ]
        : [],
    ),
  };
}

/**
 * The pages with no tab an act is asked of, of the asking chat's own. A
 * `follow` gives a page none: it only brings up a tab already there.
 */
function ownTablessPages({ action, askedBy }: TabAsk<TabAct>): TablessPage[] {
  const named =
    "tabIds" in action
      ? action.tabIds
      : "tabId" in action && action.kind !== "follow"
        ? [action.tabId]
        : action.kind === "handOver" && action.page !== undefined
          ? [action.page]
          : [];
  if (named.length === 0) {
    return [];
  }
  const own = tablessPages.list().filter(({ chatId }) => chatId === askedBy);
  return named.flatMap(
    (id) =>
      own.find(({ tabId, targetId }) => tabId === id || targetId === id) ?? [],
  );
}

/**
 * Gives a page with no tab its tab beside its chat's (`tablessPagePlace`),
 * its id and its guest kept, so nothing loads again; with `waits`, behind any
 * tab up across from the chat. Answers its group as it
 * was before and after, for taking it back; nothing for a page that stays
 * without one, whose act then says no such tab is open.
 */
function tabGivenTo(
  { chatId, tabId }: TablessPage,
  { isWindowOpen, waits }: { isWindowOpen: boolean; waits: boolean },
): PageGivenGroup | undefined {
  const place = placeWithGroup(
    chatId,
    () =>
      tablessPagePlace(keptGroupsTabs(), groupsWorkedInBy(chatId), {
        chatId,
        tabId,
        waits,
      }),
    { isWindowOpen },
  );
  if (place === undefined || "refused" in place) {
    return undefined;
  }
  const placed = askTabsInMain(
    place.command,
    // What the op answers (`tab-ops.ts`), which an ask by its name loses.
  ) as TabOpValue<"adoptPageBesideChat">;
  if (placed === undefined || !("given" in placed)) {
    return undefined;
  }
  askTabsInMain({ args: [placed.id, chatId], op: "markOpenedBy" });
  return placed.given;
}

/**
 * Where a page goes beside its chat's tab (`place`), once the chat has a tab
 * group: one with no tab in any is given a group of its own where no window
 * is open, or its scheduled run is under way, whose group is listed in the
 * sidebar only now that the run opened a page.
 */
function placeWithGroup(
  chat: ChatId | undefined,
  place: () => ReturnType<typeof agentPageOpen>,
  { isWindowOpen }: { isWindowOpen: boolean },
): ReturnType<typeof agentPageOpen> {
  const first = place();
  if (
    chat === undefined ||
    (isWindowOpen && !isScheduledRunUnderWay(chat)) ||
    first === undefined ||
    !("refused" in first)
  ) {
    return first;
  }
  const given = chatGroupGiven(keptGroupsTabs(), chat, {
    group: newGroupKey(),
    id: StoreId.newTabId(),
  });
  if (given === undefined) {
    return first;
  }
  askTabsInMain(given);
  listChatGroupInNextWindow(chat);
  return place();
}

/** The tab a chat's agent works from, in one of the groups it works in; none for a chat with no tab in any. */
export function agentChatTab(chat: ChatId) {
  return workingTabOf(keptGroupsTabs(), chat, groupsWorkedInBy(chat));
}

/** The acts main does itself, whether or not a window is open (`agentTabs`). */
function actInMain(
  ask: TabAsk<TabAct>,
  { isWindowOpen }: { isWindowOpen: boolean },
): Refused | undefined | WindowTabAnswer {
  const { action, chatId: chat } = ask;
  if (action.kind === "close" || action.kind === "closeGroup") {
    return closeForAgent(ask);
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
    if ("refused" in change) {
      return change;
    }
    askTabsInMain(change.command);
    if (change.wells !== undefined) {
      changeProjectWells(change.wells);
    }
    return {};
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
  return action.kind === "open"
    ? openInMain(ask, action, { isWindowOpen })
    : undefined;
}

/** A page an agent opens, main's to place (`agentPageOpen`). The agent opening a page is its first work in it. */
function openInMain(
  { chatId: chat, opensFor }: TabAsk<TabAct>,
  action: Extract<TabAct, { kind: "open" }>,
  { isWindowOpen }: { isWindowOpen: boolean },
): Refused | undefined | WindowTabAnswer {
  const made = { id: StoreId.newTabId(), now: Date.now() };
  // Before the page is made, so what it downloads or opens as it loads is
  // its session's.
  if (opensFor !== undefined && action.target.kind === "page") {
    const page = browserTargetOf(made.id);
    notePageSession(page, opensFor);
    if (action.target.url !== undefined) {
      notePageOpening(page, { address: action.target.url });
    }
  }
  const place = placeWithGroup(
    chat,
    () =>
      agentPageOpen(
        keptGroupsTabs(),
        groupsWorkedInBy(chat),
        { action, ...(chat === undefined ? {} : { chatId: chat }) },
        made,
        isGroupOnScreen,
      ),
    { isWindowOpen },
  );
  if (place === undefined) {
    return action.target.kind === "page" && action.group !== undefined
      ? openInNamedGroup(
          {
            chat,
            front: action.front === true,
            group: action.group,
            url: action.target.url,
          },
          made,
        )
      : undefined;
  }
  if ("refused" in place) {
    return place;
  }
  const { command, group } = place;
  // With no window open, none: the page is mounted out of sight.
  const host = guestHostOf(group, chat);
  const placed = askTabsInMain(
    {
      ...command,
      // A page the agent asked to show sounds as one the person opened
      // from a window with focus does.
      ...(command.guest !== undefined && action.show && isFocused(host)
        ? { guest: { ...command.guest, allowSound: true } }
        : {}),
    },
    { host },
    // What the op answers (`tab-ops.ts`), which an ask by its name loses.
  ) as TabOpValue<"openPageBesideChat">;
  if (placed === undefined) {
    return { refused: "the window did not open a tab." };
  }
  // No tab was kept, so no guest was made for one (`applyTabAsk`).
  if ("unopened" in placed) {
    return placed;
  }
  if (chat !== undefined) {
    askTabsInMain({ args: [placed.id, chat], op: "markOpenedBy" });
  }
  const kept = keptGroupsTabs().find((tab) => tab.id === placed.id);
  return pageOpened({
    behind: !placed.front,
    tabId: kept === undefined ? placed.id : kept.id,
    targetId: kept?.kind === "page" ? visitIdOf(kept) : placed.id,
  });
}

/** What an agent is told of a page it opened, its work in it begun. */
function pageOpened(
  answer: Required<Pick<WindowTabAnswer, "behind" | "tabId" | "targetId">>,
): WindowTabAnswer {
  const page = parseBrowserTargetId(answer.targetId);
  if (page !== null) {
    noteAgentWork(page);
  }
  return answer;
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
): Refused | WindowTabAnswer {
  const open = agentPageInNamedGroup(
    keptGroups(),
    { front, group, isOnScreen: isGroupOnScreen(group), url },
    made,
  );
  if ("refused" in open) {
    return open;
  }
  askTabsInMain(open.command, { host: guestHostOf(group, chat) });
  if (chat !== undefined) {
    askTabsInMain({ args: [made.id, chat], op: "markOpenedBy" });
  }
  const kept = keptGroupsTabs().find((tab) => tab.id === made.id);
  return kept === undefined
    ? { refused: "the window did not open a tab." }
    : pageOpened({ behind: open.behind, tabId: kept.id, targetId: made.id });
}

/**
 * Brings up the page a chat's agent works in where it may (`isFollowedTo`),
 * on its side of its group and nothing more: no window changes the group it
 * shows, and the keyboard stays where it is. A page is the person's once
 * they used it, or picked its tab since the agent's turn began.
 */
function followAgent(
  { since, tabId }: Extract<TabAct, { kind: "follow" }>,
  chat: ChatId | undefined,
): Refused | WindowTabAnswer {
  const tab = namedTab(tabId);
  if (tab === undefined) {
    return { refused: `no tab ${tabId} is open.` };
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
 * window whose list has it, which may be another than its chat's, or to the
 * one its tab group moved to since (`reopenWhereGroupMoved`). Asked in
 * a turn the person started (`isPersonsTurn`), the window reopens it as
 * their own restore does, switching to it; otherwise it stays on the group
 * it shows, where it is (`byAgent`). Answers the group a tab or side went
 * back into where that group is still open. Undefined where no open
 * window's list has it yet, for the chat's window.
 */
function reopenForAgent({
  entry,
  isPersonsTurn,
}: Extract<TabAct, { kind: "reopenClosed" }>) {
  const found = windowWithClosed(entry);
  if (found === undefined) {
    return undefined;
  }
  const group = closedInGroup(found.closed);
  const isOpenStill =
    group !== undefined && keptGroups().tabs.some((tab) => tab.group === group);
  const asked: { byAgent?: true; isOnScreen?: boolean } =
    isPersonsTurn === true
      ? {}
      : {
          byAgent: true,
          ...(group === undefined
            ? {}
            : { isOnScreen: isGroupOnScreen(group) }),
        };
  if (!reopenWhereGroupMoved(entry, found.window, asked)) {
    askWindow(found.window, { ...asked, entry, type: "reopenClosed" });
  }
  return isOpenStill ? { group } : {};
}

/**
 * An agent's close, made by main (`agentTabClose`), what it took out put on
 * the closed list first (`agentCloseOnList`): the list of the window that
 * lists its group, else the next window to open's, so every close an agent
 * makes has an Undo.
 */
function closeForAgent(ask: TabAsk<TabAct>) {
  const state = keptGroups();
  const close = closeOf(state, ask);
  if (close === undefined || "refused" in close || "workedIn" in close) {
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

/** What an agent's close of a tab or a group is, in the tabs as main keeps them (`agentTabClose`). */
function closeOf(
  state: WindowTabs,
  ask: Pick<TabAsk<TabAct>, "action" | "chatId">,
) {
  return agentTabClose(state, ask, {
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
}

/**
 * Closes the tab showing a page that has nothing to show, as an agent's close
 * does but for the closed list, which it is not put on. Answers whether a tab
 * had the page up.
 */
export function closeTabOfPage(page: BrowserTargetId): boolean {
  const tab = tabShowing(page);
  if (tab === undefined) {
    return false;
  }
  const close = closeOf(keptGroups(), {
    action: { anyway: true, kind: "close", tabId: tab.id },
  });
  for (const command of close !== undefined && "commands" in close
    ? close.commands
    : []) {
    askTabsInMain(command);
  }
  return true;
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
export function guestHostOf(
  group: string | undefined,
  chat: string | undefined,
) {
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

/** The tab that has a page up. */
export function tabShowing(page: BrowserTargetId) {
  return keptGroupsTabs().find(
    (tab) =>
      tab.kind === "page" && browserTargetOrNull(visitIdOf(tab)) === page,
  );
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
