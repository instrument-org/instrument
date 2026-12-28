import { lastBrowserAgentActivity } from "../browser-agent-activity";
import { type ChatId } from "../../schemas/chat-id";
import {
  CHAT_HIDDEN_TAB_CAP,
  type ClosedTab,
  type OpenedTab,
} from "../../schemas/chat-state";
import { getChatState, updateChatState } from "../chat-record";
import { chatDir, resolveChat, sessionOfChat } from "../record-folders";
import { actsIn, forgetTab, pageOfTab } from "../tab-activity";
import { type TabHost } from "../tab-host";
import {
  type BrowserConfig,
  type BrowserTargetId,
  parseBrowserTargetId,
} from "../../types";
import {
  type ChatPageTab,
  type ChatTabs,
  type ChatTabsOptions,
  chatTabs,
  openedTabId,
  pageTabNamed,
} from "./chat-tabs";
import { liveTabTitles, tabPage } from "./tab-page";
import { actOnTabs } from "./act-on-tabs";

/** A chat's tabs and the pages they show, with whether each is on screen. */
export type SeenTabsOptions = ChatTabsOptions & {
  browser: Pick<BrowserConfig, "pageSight">;
};

/**
 * Closes the tabs a chat's agents opened that are out of sight past
 * `CHAT_HIDDEN_TAB_CAP`, the one left alone longest first, and leaves a word
 * for the session that worked in each, which its next browser command or
 * message says. A tab is left alone from when it went out of sight or an
 * agent last sent it a command, whichever came later, so a tab an agent is
 * working in behind the chat closes last. Only tabs the person never used
 * count and close: one they used is theirs to keep, and never makes room for
 * itself by closing the tab an agent just opened. A tab whose page is
 * unloaded counts as left alone longer than any with a page. A tab on a
 * file no page draws stays, uncounted and kept, until a page draws it
 * again. A tab the window no longer has is gone already and is forgotten.
 * Tabs are kept by the id agents name them by, which an entry an earlier
 * build kept by its page's id is written as here.
 */
export async function closeTabsOverCap({
  browser,
  chatId,
  tabHost,
}: SeenTabsOptions): Promise<void> {
  await inTurn(chatId, async () => {
    const { openedTabs: kept } = await getChatState(chatDir(chatId));
    if (kept.length <= CHAT_HIDDEN_TAB_CAP) {
      return;
    }
    const window = await chatTabs({ browser, chatId, tabHost });
    const listed = window?.pages;
    const openedTabs = await nameOpenedTabs(chatId, kept, listed);
    const hidden = openedTabs
      .filter((tab) => isListed(listed, tab))
      .filter((tab) => isUnused(browser, tab, window))
      .map((tab) => ({
        leftAloneAt: leftAloneAt(browser, pageOf(listed, tab.id)),
        tab,
      }))
      .toSorted((a, b) => a.leftAloneAt - b.leftAloneAt);
    const over = hidden
      .slice(0, Math.max(0, hidden.length - CHAT_HIDDEN_TAB_CAP))
      .map(({ tab }) => tab);
    await closeOpened({
      browser,
      chatId,
      reason: "tabCap",
      tabHost,
      tabs: over,
      window,
    });
  });
}

/**
 * The chat's opened tabs, each by the id agents name it by: an entry an
 * earlier build kept by its page's id is written under the tab's.
 */
async function nameOpenedTabs(
  chatId: ChatId,
  kept: readonly OpenedTab[],
  listed: ChatPageTab[] | undefined,
): Promise<OpenedTab[]> {
  const renamed = new Map(
    kept.flatMap((tab) => {
      const id = parseBrowserTargetId(openedTabId(listed, tab.id));
      return id === null || id === tab.id ? [] : [[tab.id, id] as const];
    }),
  );
  if (renamed.size === 0) {
    return [...kept];
  }
  let named: OpenedTab[] = [];
  await updateChatState(chatDir(chatId), (state) => {
    named = state.openedTabs.map((tab) => {
      const id = renamed.get(tab.id);
      return id === undefined ? tab : { ...tab, id };
    });
    return { openedTabs: named };
  });
  return named;
}

/** The page drawing a tab, by the id agents name the tab by, as the window lists it or a command last named it. */
function pageOf(
  listed: ChatPageTab[] | undefined,
  id: BrowserTargetId,
): BrowserTargetId {
  return pageTabNamed(listed, id)?.targetId ?? pageOfTab(id) ?? id;
}

/**
 * Closes the tabs the chat's agents opened as the chat is archived, those
 * the person never used, or put in the trash, every one, since the chat is
 * gone; telling nobody: no session of it works on. `closed` answers how many
 * close once the chat's state no longer lists them, and `done` settles once
 * the window has been asked to close each.
 */
export function closeChatTabs({
  browser,
  chatId,
  tabHost,
  trashed,
}: SeenTabsOptions & { trashed: boolean }): {
  closed: Promise<number>;
  done: Promise<void>;
} {
  let count: (closed: number) => void = () => undefined;
  const closed = new Promise<number>((resolve) => {
    count = resolve;
  });
  const done = inTurn(chatId, async () => {
    const { openedTabs } = await getChatState(chatDir(chatId));
    if (openedTabs.length === 0) {
      count(0);
      return;
    }
    const window = await chatTabs({ browser, chatId, tabHost });
    const listed = window?.pages;
    // A tab the person closed, or moved to a group of their own, is theirs.
    const gone = openedTabs.filter((tab) => isGone(window, tab));
    const closing = openedTabs
      .filter((tab) => !isGone(window, tab))
      .filter((tab) => trashed || isUnused(browser, tab, window));
    if (closing.length === 0 && gone.length === 0) {
      count(0);
      return;
    }
    const ids = new Set([...closing, ...gone].map((tab) => tab.id));
    await updateChatState(chatDir(chatId), (state) => ({
      openedTabs: state.openedTabs.filter((tab) => !ids.has(tab.id)),
    }));
    count(closing.length);
    for (const tab of gone) {
      forgetTab(openedTabId(listed, tab.id));
    }
    for (const tab of closing) {
      forgetTab(openedTabId(listed, tab.id));
      await actOnTabs({
        action: { kind: "close", tabId: openedTabId(listed, tab.id) },
        askedBy: chatId,
        group: resolveChat(chatId),
        tabHost,
      });
    }
  });
  // A close that failed before the state changed closed none.
  void done.catch(() => {
    count(0);
  });
  return { closed, done };
}

/**
 * Since when a tab has been out of sight with no agent's command, by the page
 * drawing it, or since ever for one whose page is unloaded. The commands of
 * this run are its own to know, as main's word of one may be on its way.
 */
function leftAloneAt(
  browser: Pick<BrowserConfig, "pageSight">,
  id: BrowserTargetId,
): number {
  const sight = browser.pageSight(id);
  return Math.max(
    sight === undefined || sight.drawn
      ? Number.NEGATIVE_INFINITY
      : sight.leftAloneAt,
    lastBrowserAgentActivity(id) ?? Number.NEGATIVE_INFINITY,
  );
}

/**
 * Whether a tab is one the person never used, and not on screen: by its
 * page, or for a tab on a file no page draws, by the window's layout.
 */
function isUnused(
  browser: Pick<BrowserConfig, "pageSight">,
  tab: OpenedTab,
  window: ChatTabs | undefined,
): boolean {
  const drawn =
    browser.pageSight(pageOf(window?.pages, tab.id))?.drawn ??
    window?.onScreen.has(openedTabId(window.pages, tab.id));
  return tab.usedByPerson !== true && drawn !== true;
}

/**
 * Whether an opened tab is gone from the chat's tab group, closed or moved
 * out: false with no window to ask, or while the chat is in no group.
 */
function isGone(window: ChatTabs | undefined, tab: OpenedTab): boolean {
  return (
    window?.standing !== undefined &&
    !isListed(window.pages, tab) &&
    !window.standing.has(openedTabId(window.pages, tab.id))
  );
}

/** Each chat's closing in progress, so two never close or note one tab twice. */
const closingByChat = new Map<ChatId, Promise<void>>();

/** Runs a close of a chat's tabs after any already under way for it. */
async function inTurn(chatId: ChatId, close: () => Promise<void>) {
  const before = closingByChat.get(chatId) ?? Promise.resolve();
  const running = before.then(close, close);
  closingByChat.set(chatId, running);
  try {
    await running;
  } finally {
    if (closingByChat.get(chatId) === running) {
      closingByChat.delete(chatId);
    }
  }
}

/**
 * Closes tabs the chat's agents opened, telling the session that worked in
 * each, and forgets those already gone from the window. A tab another close
 * took meanwhile is left to it.
 */
async function closeOpened({
  browser,
  chatId,
  reason,
  tabHost,
  tabs,
  window,
}: Omit<ChatTabsOptions, "tabHost"> & {
  reason: ClosedTab["reason"];
  tabHost: Pick<TabHost, "tabs">;
  tabs: readonly OpenedTab[];
  window: ChatTabs | undefined;
}): Promise<void> {
  const listed = window?.pages;
  // A tab the person closed already has nothing left to close.
  const open = tabs.filter((tab) => isListed(listed, tab));
  const gone = window
    ? (await getChatState(chatDir(chatId))).openedTabs.filter((tab) =>
        isGone(window, tab),
      )
    : [];
  if (open.length === 0 && gone.length === 0) {
    return;
  }
  const notes = await Promise.all(
    open.map(async (tab) => ({
      note: await closedTab({ browser, chatId, listed, reason, tab }),
      tab,
    })),
  );
  const ids = new Set([...open, ...gone].map((tab) => tab.id));
  let closing: OpenedTab[] = [];
  await updateChatState(chatDir(chatId), (state) => {
    const still = new Set<string>(state.openedTabs.map((tab) => tab.id));
    closing = open.filter((tab) => still.has(tab.id));
    const told = new Set(state.closedTabs.map((tab) => tab.id));
    return {
      closedTabs: [
        ...state.closedTabs,
        ...notes
          .filter(({ note, tab }) => still.has(tab.id) && !told.has(note.id))
          .map(({ note }) => note),
      ],
      openedTabs: state.openedTabs.filter((tab) => !ids.has(tab.id)),
    };
  });
  for (const tab of gone) {
    forgetTab(openedTabId(listed, tab.id));
  }
  for (const tab of closing) {
    forgetTab(openedTabId(listed, tab.id));
    await actOnTabs({
      action: { kind: "close", tabId: openedTabId(listed, tab.id) },
      askedBy: chatId,
      group: resolveChat(chatId),
      tabHost,
    });
  }
}

/** Whether the window lists an opened tab among the chat's page tabs, or can't say, where they could not be read. */
function isListed(listed: ChatPageTab[] | undefined, tab: OpenedTab) {
  return listed === undefined || pageTabNamed(listed, tab.id) !== undefined;
}

/**
 * What the session that worked in a tab last (else the one that opened it,
 * else the chat) is told of it, by the id agents name the tab by: where it
 * was, from its page, or from the window's list for a tab whose page was
 * unloaded.
 */
async function closedTab({
  browser,
  chatId,
  listed,
  reason,
  tab,
}: Omit<ChatTabsOptions, "tabHost"> & {
  listed: ChatPageTab[] | undefined;
  reason: ClosedTab["reason"];
  tab: OpenedTab;
}): Promise<ClosedTab> {
  const id = openedTabId(listed, tab.id);
  const { title, url } = tabPage(browser, pageOf(listed, tab.id), {
    listed: pageTabNamed(listed, tab.id),
    titles: await liveTabTitles(browser),
  });
  const own = sessionOfChat(chatId);
  const session =
    actsIn(id).find((act) => act.chatId === chatId)?.sessionId ?? tab.openedIn;
  return {
    id,
    reason,
    ...(session !== undefined && session !== own ? { session } : {}),
    ...(title ? { title } : {}),
    url: url ?? "",
  };
}
