/**
 * A window for a run that has none: the tabs a case says the user had open,
 * answering the conversation's `instrument window` commands the way the app's window does.
 *
 * What it stands in for is the window's bookkeeping, not its pages. A tab id
 * the conversation reads in the note resolves here, `instrument window show <url>` makes a
 * new id and puts it in front, `close` and `show --in` act on the list, and a page tab reads as a live target
 * so the bridge lists it as the chat's. In a group on screen it refuses as
 * the app does over the tab the person is working in: a show that would
 * open on their side or cover it, and a close, step or `--in` of that tab,
 * unless the command's override is given. A task still browses in a Chrome
 * of its own (the run has no guests), so a case scores what the conversation
 * decided, not what a task saw in the tab. Given a shared Chrome
 * (`sharedBrowser`), each page tab is a real page there instead, which every
 * session of the chat reaches through the bridge and `read` reads.
 */
import { chatAddressOf } from "@instrument-org/shared";
import { pageTextOf, READ_PAGE_TEXT } from "@instrument-org/shared/page-text";

import {
  type AgentBookmarks,
  type BookmarkAsk,
  type BookmarkChange,
  type BookmarkSide,
  type ListedBookmark,
} from "../../src/schemas/bookmark-change";
import {
  type LayoutRead,
  type LayoutSnapshot,
  type LayoutTab,
  type ListedGroup,
} from "../../src/schemas/group-layout";
import { decodePng } from "../../src/lib/pictures/png";
import { AbsolutePathSchema } from "../../src/schemas/paths";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { StoreId } from "../../src/schemas/store-id";
import { type Refused } from "../../src/schemas/refused";
import {
  type AgentTabs,
  type TabAsk,
  type WindowTabAction,
  type WindowTabAnswer,
  type WindowTabTarget,
} from "../../src/schemas/window-tab";
import {
  type BrowserConfig,
  browserTargetOf,
  parseBrowserTargetId,
  type TablessPage,
  type WindowCamera,
} from "../../src/types";
import { type WindowLook } from "../../src/schemas/window-look";
import { tabsAnswering } from "../../src/test/helpers/answer-tabs";
import { type WorkspaceServices } from "../../src/lib/workspace-services";
import { createTablessPagesHost } from "../../src/test/helpers/tabless-pages-host";
import { type SharedChrome } from "./shared-chrome";

const isChatAddress = (address: string) =>
  address.startsWith(chatAddressOf(""));

/** The group of the window `window new` opens. */
const NEW_WINDOW_GROUP = "group:stand-in-new-window";

export interface StandInTab {
  at: string;
  id: string;
  kind: "page" | "screen";
}

/**
 * The group a new chat starts in, in the app: the chat alone, up on the one
 * side, with the keyboard. A page the chat opens then lands beside it, as
 * `placed` does.
 */
const CHAT_ALONE: LayoutSnapshot = {
  focused: 0,
  group: { id: "group_stand_in" },
  sides: [
    {
      tabs: [
        {
          address: "instrument://chat/this-chat",
          id: "this-chat",
          isThisChat: true,
          isUp: true,
          kind: "chat",
          title: "New chat",
        },
      ],
    },
  ],
};

export function createStandInWindow(
  services: () => Pick<WorkspaceServices, "browser" | "tabHost" | "workspace">,
  chrome?: SharedChrome,
) {
  const tabs = new Map<string, StandInTab>();
  /** The pages the chat's agents opened with no tab, as the app keeps them. */
  const tabless = createTablessPagesHost(
    services,
    chrome && { closePage: chrome.remove, makePage: chrome.ensure },
  );
  /** The websites the case's group shows as it was laid out. */
  let drawn: ReadonlySet<string> = new Set();
  /** The tab in front: the last one opened, shown or moved in. */
  let front: string | undefined;
  /** The case's tab group, where a page the chat opens lands as the app places it (`placed`). */
  let layout: LayoutSnapshot | undefined;
  /**
   * The picture a case's window gives, already blanked as the app blanked it
   * when it was captured; the window names no side, so nothing more is
   * blanked here.
   */
  let picture: Buffer | undefined;
  const look: WindowLook = { fields: [], pictures: [], sides: [] };
  /** The chat's last page in the group, which its next one goes right after. */
  let previous: string | undefined;

  /** The case's bookmarks and folders, as a list answers them. */
  let bookmarks: ListedBookmark[] = [];

  /** A bookmark as a change has it, every one sorting alike. */
  const sideOfBookmark = (id: string): BookmarkSide | null => {
    const found = bookmarks.find((each) => each.id === id);
    if (!found) {
      return null;
    }
    const { folder, kind, root, title, url } = found;
    const inFolder = bookmarks.find(
      (each) =>
        each.kind === "folder" && each.root === root && each.title === folder,
    );
    return {
      kind,
      order: 0,
      place: `${root === "all" ? "All Bookmarks" : "Bookmarks bar"}${folder === undefined ? "" : `/${folder}`}`,
      root,
      title,
      ...(url === undefined ? {} : { url }),
      ...(inFolder ? { folder: inFolder.id } : {}),
    };
  };

  /** Makes a change to the bookmarks, but for their order within a place, which no case scores. */
  const changeBookmarks = (
    change: Exclude<BookmarkAsk, { type: "add" }>,
  ): { changes: BookmarkChange[] } => {
    const before = new Map(
      bookmarks.map(({ id }) => [id, sideOfBookmark(id)] as const),
    );
    if (change.type === "newFolder") {
      bookmarks.push({
        id: crypto.randomUUID(),
        kind: "folder",
        root: change.root,
        title: change.title,
      });
    } else if (change.type === "remove") {
      const gone = bookmarks.filter((each) => change.ids.includes(each.id));
      bookmarks = bookmarks.filter(
        (each) =>
          !gone.some(
            (one) =>
              one.id === each.id ||
              (one.kind === "folder" &&
                one.root === each.root &&
                one.title === each.folder),
          ),
      );
    } else if (change.type === "move") {
      const beside = bookmarks.find(
        (each) => each.id === (change.before ?? change.after),
      );
      const into = bookmarks.find((each) => each.id === change.to);
      for (const each of bookmarks) {
        if (!change.ids.includes(each.id) || each.kind === "folder") {
          continue;
        }
        delete each.folder;
        if (change.to === "all" || change.to === "bar") {
          each.root = change.to;
        } else if (into) {
          each.root = into.root;
          each.folder = into.title;
        } else if (beside) {
          each.root = beside.root;
          if (beside.folder !== undefined) {
            each.folder = beside.folder;
          }
        }
      }
    } else {
      const one = bookmarks.find((each) => each.id === change.id);
      if (one && change.type === "rename") {
        for (const each of bookmarks) {
          if (
            one.kind === "folder" &&
            each.root === one.root &&
            each.folder === one.title
          ) {
            each.folder = change.title;
          }
        }
        one.title = change.title;
      } else if (one && change.type === "setUrl") {
        one.url = change.url;
      }
    }
    const ids = new Set([
      ...before.keys(),
      ...bookmarks.map((each) => each.id),
    ]);
    return {
      changes: [...ids].flatMap((id) => {
        const was = before.get(id) ?? null;
        const is = sideOfBookmark(id);
        return JSON.stringify(was) === JSON.stringify(is)
          ? []
          : [{ after: is, before: was, id }];
      }),
    };
  };

  /** The tabs `window new` took to a window of their own. */
  const apart = new Map<string, StandInTab>();

  /** The user's other tab groups in the case's window, which it lists after the chat's own. */
  let besides: ListedGroup[] | undefined;

  /** A list's answer, with every group of every window once the case names the other groups, or `window new` opened a window behind the case's own. */
  const withApart = (answer: WindowTabAnswer): WindowTabAnswer => {
    const own = answer.read?.layout;
    if ((apart.size === 0 && besides === undefined) || !own) {
      return answer;
    }
    return {
      ...answer,
      windows: [
        // A stand-in group goes by its id, as a list names one it has no row for.
        {
          groups: [{ ...own, title: own.group.id }, ...(besides ?? [])],
          isThisWindow: true,
        },
        ...(apart.size === 0
          ? []
          : [
              {
                groups: [
                  {
                    focused: 0,
                    group: { id: NEW_WINDOW_GROUP },
                    title: NEW_WINDOW_GROUP,
                    sides: [
                      {
                        tabs: [...apart.values()].map((tab, at) => ({
                          address: tab.at,
                          id: tab.id,
                          ...(at === 0 && { isUp: true }),
                          kind:
                            tab.kind === "page"
                              ? ("website" as const)
                              : ("builtIn" as const),
                          title: "",
                        })),
                      },
                    ],
                  },
                ],
              },
            ]),
      ],
    };
  };

  const sideOf = (id: string) =>
    layout?.sides.findIndex((side) => side.tabs.some((tab) => tab.id === id));

  /** Whether a window has the case's group on screen: shown, in a window neither minimized, hidden nor closed. */
  const isOnScreen = () =>
    layout !== undefined &&
    layout.isShown !== false &&
    layout.outOfSight === undefined;

  /** The side the chat's tab is on. */
  const chatSideOf = (of: LayoutSnapshot) =>
    of.sides.findIndex((side) => side.tabs.some((each) => each.isThisChat));

  /** The tab up over the chat in a group of one side, the chat behind it. */
  const overChatOf = (of: LayoutSnapshot) =>
    of.sides.length === 1
      ? of.sides[0]?.tabs.find((each) => each.isUp && !each.isThisChat)
      : undefined;

  /**
   * Whether what `window show` opens opens nowhere, as the app's
   * `agentPlacementOf` answers: in a group on screen, the side it would open
   * on has the keyboard, or a tab is up over the chat alone, and neither
   * `--behind` nor `--front` asked for it there.
   */
  const refusesOpen = ({
    behind,
    front: over,
  }: {
    behind?: boolean;
    front?: boolean;
  }) => {
    if (!layout || !isOnScreen() || behind === true || over === true) {
      return false;
    }
    if (layout.sides.length === 1) {
      return overChatOf(layout) !== undefined;
    }
    return layout.focused === (chatSideOf(layout) === 1 ? 0 : 1);
  };

  /**
   * Whether bringing a tab up by its id would cover the tab the user is
   * working in, as the app's `comesUpOverWorkedIn` answers: the side it comes
   * up on (across from the chat for a tab behind the chat) has the keyboard,
   * with another tab up there, in a group on screen.
   */
  const comesUpOverWorkedIn = (id: string) => {
    if (!layout || !isOnScreen()) {
      return false;
    }
    const own = sideOf(id) ?? -1;
    if (own === -1) {
      return false;
    }
    const chatSide = chatSideOf(layout);
    const isBehindChat =
      own === chatSide &&
      layout.sides[own]?.tabs.find((each) => each.isUp)?.isThisChat === true;
    const side = isBehindChat ? (chatSide === 1 ? 0 : 1) : own;
    const up = layout.sides[side]?.tabs.find((each) => each.isUp);
    return layout.focused === side && up !== undefined && up.id !== id;
  };

  /**
   * Whether a tab is the one the user is working in, which a step, a close
   * or a page shown in its place leaves as it is unless `--anyway`: up on
   * the side with the keyboard of a group on screen, and not an agent's own
   * (`byAgent`), which a case's person never pressed in.
   */
  const isWorkedIn = (id: string) => {
    if (!layout || !isOnScreen()) {
      return false;
    }
    const up = layout.sides[layout.focused]?.tabs.find((each) => each.isUp);
    return up?.id === id && up.byAgent !== true && up.isThisChat !== true;
  };

  /** Takes a closed tab out of the case's group, the last tab left on its side coming up in its place. */
  const unlay = (id: string) => {
    for (const side of layout?.sides ?? []) {
      const was = side.tabs.find((each) => each.id === id);
      side.tabs = side.tabs.filter((each) => each.id !== id);
      const last = side.tabs.at(-1);
      if (was?.isUp === true && last !== undefined) {
        last.isUp = true;
      }
    }
  };

  /** Puts a tab up on its side, the one there before going behind it. */
  const raise = (id: string) => {
    const side = layout?.sides[sideOf(id) ?? -1];
    for (const tab of side?.tabs ?? []) {
      tab.isUp = tab.id === id;
    }
  };

  /**
   * A page the chat opens, placed against the chat's tab as the app's
   * `besidePlacementOf` does: in a group of one side, one it opens to work in
   * (`show` false) waits behind the chat on its side, after the chat's last
   * page there, else right after the chat; otherwise across from the chat
   * (the left for a chat on the right, else the right, made when there is
   * none), after the chat's last page there, else as that side's last tab,
   * up when shown or over its own page, never while the keyboard is there
   * unless `over` (`--front`) or the group is not on screen. What is shown
   * while a tab is up over a chat alone goes on that side after it, up only
   * when `over` or off screen, never on a side made beside it. Answers
   * whether it waits behind.
   */
  const placed = (tab: StandInTab, show: boolean, over = false): boolean => {
    if (!layout) {
      return false;
    }
    const entry: LayoutTab = {
      address: tab.at,
      byAgent: true,
      id: tab.id,
      kind: isChatAddress(tab.at)
        ? "chat"
        : tab.kind === "page"
          ? "website"
          : "file",
      title: tab.at,
    };
    if (!show && layout.sides.length === 1) {
      const own = layout.sides[0]?.tabs ?? [];
      const after =
        own.find((each) => each.id === previous) ??
        own.find((each) => each.isThisChat);
      own.splice(
        after === undefined ? own.length : own.indexOf(after) + 1,
        0,
        entry,
      );
      previous = tab.id;
      return true;
    }
    const overChat = overChatOf(layout);
    if (show && overChat !== undefined) {
      const own = layout.sides[0]?.tabs ?? [];
      own.splice(own.indexOf(overChat) + 1, 0, entry);
      previous = tab.id;
      if (over || !isOnScreen()) {
        raise(tab.id);
      }
      return !entry.isUp;
    }
    const across =
      layout.sides.findIndex((side) =>
        side.tabs.some((each) => each.isThisChat),
      ) === 1
        ? 0
        : 1;
    if (layout.sides.length === 1) {
      layout.sides.push({ tabs: [] });
    }
    const strip = layout.sides[across]?.tabs ?? [];
    const after =
      previous !== undefined && strip.some((each) => each.id === previous)
        ? previous
        : strip.at(-1)?.id;
    const at =
      after === undefined
        ? strip.length
        : strip.findIndex((each) => each.id === after) + 1;
    const isOwnUp = strip.find((each) => each.isUp)?.byAgent === true;
    strip.splice(at, 0, entry);
    previous = tab.id;
    const isWorkedOn = layout.focused === across;
    const isFront = show
      ? !isWorkedOn || over || !isOnScreen()
      : !isWorkedOn && isOwnUp;
    if (isFront || strip.length === 1) {
      raise(tab.id);
    }
    return !entry.isUp;
  };

  /**
   * Moves a tab behind the chat, on the chat's side while the chat is up
   * there, across from it, onto the side made for it where the chat is
   * alone, and puts it up, the keyboard staying where it is, as the app's
   * `sideAcrossFromChat` does. Answers whether it moved.
   */
  const moveAcross = (id: string): boolean => {
    if (!layout) {
      return false;
    }
    const chatSide = chatSideOf(layout);
    const own = layout.sides[chatSide];
    if (
      own === undefined ||
      sideOf(id) !== chatSide ||
      own.tabs.find((each) => each.isUp)?.isThisChat !== true
    ) {
      return false;
    }
    const across = chatSide === 1 ? 0 : 1;
    if (layout.sides.length === 1) {
      layout.sides.push({ tabs: [] });
    }
    const moving = own.tabs.find((each) => each.id === id);
    own.tabs = own.tabs.filter((each) => each.id !== id);
    if (moving) {
      delete moving.isUp;
      layout.sides[across]?.tabs.push(moving);
    }
    raise(id);
    return true;
  };

  /** The page tab showing a file a reply named, by how the path it wrote ends. */
  const tabShowing = (path: string): StandInTab | undefined => {
    const named = path.replace(/^(\.\/|~\/)/, "");
    return [...tabs.values()].findLast((tab) => {
      const at = tab.at.startsWith("file:") ? decodeURI(tab.at) : tab.at;
      return at === path || at.endsWith(`/${named}`);
    });
  };

  const add = (target: WindowTabTarget): StandInTab => {
    const tab: StandInTab =
      target.kind === "page"
        ? {
            at: target.url ?? "about:blank",
            id: StoreId.newTabId(),
            kind: "page",
          }
        : {
            at: target.kind === "app" ? target.address : target.path,
            id: StoreId.newTabId(),
            kind: "screen",
          };
    tabs.set(tab.id, tab);
    return tab;
  };

  const act = (action: WindowTabAction): Refused | WindowTabAnswer => {
    if (action.kind === "open") {
      if (action.show && refusesOpen(action)) {
        return { unopened: true };
      }
      const tab = add(action.target);
      if (action.show) {
        front = tab.id;
      }
      if (layout) {
        return {
          behind: placed(tab, action.show, action.front === true),
          tabId: tab.id,
        };
      }
      return { tabId: tab.id };
    }
    if (action.kind === "list" && layout) {
      return withApart({
        pages: [...tabs.values()].flatMap((tab) =>
          tab.kind === "page" ? [{ id: tab.id, title: "", url: tab.at }] : [],
        ),
        read: { layout: structuredClone(layout), movedIn: {}, movedOut: {} },
      });
    }
    if (action.kind === "list") {
      return withApart({
        pages: [...tabs.values()].flatMap((tab) =>
          tab.kind === "page" ? [{ id: tab.id, title: "", url: tab.at }] : [],
        ),
        read: {
          layout: {
            focused: 0,
            group: { id: "group_stand_in" },
            sides: [
              {
                tabs: [...tabs.values()].map((tab) => ({
                  address: tab.kind === "page" ? tab.at : "instrument://screen",
                  id: tab.id,
                  ...(tab.id === front && { isUp: true }),
                  kind:
                    tab.kind === "page"
                      ? ("website" as const)
                      : ("builtIn" as const),
                  title: "",
                })),
              },
            ],
          },
          movedIn: {},
          movedOut: {},
        },
      });
    }
    if (
      action.kind === "closeGroup" ||
      action.kind === "joinSides" ||
      action.kind === "pinGroup" ||
      action.kind === "nameGroup" ||
      action.kind === "setGroupProject" ||
      action.kind === "placeGroup"
    ) {
      return { refused: `no tab group ${action.group} is open.` };
    }
    if (action.kind === "history") {
      return { history: [] };
    }
    if (action.kind === "look") {
      return picture === undefined
        ? {
            refused: "the window is not on screen, so there is nothing to see.",
          }
        : { look };
    }
    // A file a reply handed over comes up beside the chat: the agent's own
    // tab on it brought across from behind the chat, or a tab of its own.
    if (action.kind === "handOver") {
      const showing = tabShowing(action.path);
      if (showing !== undefined) {
        if (!moveAcross(showing.id)) {
          raise(showing.id);
        }
        return { tabId: showing.id };
      }
      const tab = add({ kind: "path", path: action.path });
      return layout
        ? { behind: placed(tab, true), tabId: tab.id }
        : { tabId: tab.id };
    }
    if (action.kind === "moveTabs") {
      // Its one group keeps the order it has: a case scores what was asked.
      if (action.group === undefined) {
        return {};
      }
      return {
        refused: "the stand-in window has no tab group to move them to.",
      };
    }
    if (action.kind === "newWindow") {
      // Its tabs leave the case's group for a window of their own, which a
      // list then names, so the chat can see the window it opened.
      for (const id of action.tabIds) {
        const tab = tabs.get(id);
        if (tab) {
          apart.set(id, tab);
          tabs.delete(id);
          for (const side of layout?.sides ?? []) {
            side.tabs = side.tabs.filter((each) => each.id !== id);
          }
        }
      }
      if (front !== undefined && apart.has(front)) {
        front = undefined;
      }
      return { group: action.group ?? NEW_WINDOW_GROUP };
    }
    if (action.kind === "groupTabs" || action.kind === "reopenClosed") {
      return { refused: "the stand-in window has one tab group." };
    }
    const tab = tabs.get(action.tabId);
    if (!tab) {
      return { refused: `no tab ${action.tabId} is open.` };
    }
    if (
      (action.kind === "close" ||
        action.kind === "replace" ||
        action.kind === "step") &&
      action.anyway !== true &&
      isWorkedIn(tab.id)
    ) {
      return { workedIn: tab.id };
    }
    switch (action.kind) {
      case "close": {
        tabs.delete(tab.id);
        unlay(tab.id);
        return { tabId: tab.id };
      }
      case "replace": {
        const { target } = action;
        if (target.kind === "page" && tab.kind === "page") {
          tabs.set(tab.id, { ...tab, at: target.url ?? tab.at });
          return { tabId: tab.id };
        }
        tabs.delete(tab.id);
        return { tabId: add(target).id };
      }
      case "bringAcross": {
        // Only from behind a chat alone; every other tab stays where it is.
        if (layout?.sides.length === 1) {
          moveAcross(tab.id);
        }
        return { tabId: tab.id };
      }
      case "follow": {
        // It keeps no record of who opened a tab, so the one up stays up.
        return { tabId: tab.id };
      }
      case "read": {
        return { refused: "the stand-in window has no page to read." };
      }
      case "restore": {
        return { tabId: tab.id };
      }
      case "show": {
        if (action.front !== true && comesUpOverWorkedIn(tab.id)) {
          return { tabId: tab.id, unshown: true };
        }
        front = tab.id;
        // A tab behind the chat comes up across from it, never over it.
        if (!moveAcross(tab.id)) {
          raise(tab.id);
        }
        return { tabId: tab.id };
      }
      case "step": {
        return {
          refused: `tab ${tab.id} has nothing to go ${action.direction} to.`,
        };
      }
    }
  };

  /**
   * The tab a read names: one of the window's, or a page the asking chat's
   * agents opened with no tab, which the app reads as one of its tabs
   * (`readInMain`); another chat's page with no tab is none of this one's.
   */
  const tabToRead = (
    id: string,
    chat: string | undefined,
  ): StandInTab | undefined => {
    const tab = tabs.get(id);
    if (tab) {
      return tab;
    }
    const page = tabless.tablessPages
      .list()
      .find((each) => each.tabId === id && each.chatId === chat);
    // Its page is up already, so `ensure` loads nothing.
    return page && { at: "about:blank", id: page.tabId, kind: "page" };
  };

  /** Gives a page the chat's own browser opened a tab beside the chat, as the app does before an ask acts on it. */
  const giveTab = (page: TablessPage) => {
    const tab: StandInTab = {
      at: services().browser.getTargetAddress(page.targetId) ?? "about:blank",
      id: page.tabId,
      kind: "page",
    };
    tabless.forget(page.tabId);
    tabs.set(tab.id, tab);
    if (layout) {
      placed(tab, false);
    }
  };

  /** Takes the tab a page was given back, so it has none again. */
  const takeTabBack = ({ chatId, tabId }: TablessPage) => {
    tabs.delete(tabId);
    unlay(tabId);
    tabless.keep({ chatId, tabId });
  };

  /**
   * One ask as the app answers it (`agentTabs`): a page of the asking chat's
   * with no tab is given one before an ask that acts on its tab, and has
   * none again where nothing was done, but for a page brought across.
   */
  const answerAsk = async ({
    action,
    askedBy,
    chatId,
  }: TabAsk): Promise<Refused | WindowTabAnswer> => {
    const named =
      action.kind === "handOver"
        ? [action.page]
        : "tabIds" in action
          ? action.tabIds
          : "tabId" in action &&
              action.kind !== "follow" &&
              action.kind !== "read"
            ? [action.tabId]
            : [];
    const pages = tabless.tablessPages
      .list()
      .filter((page) => page.chatId === askedBy && named.includes(page.tabId));
    const [page] = pages;
    if (page !== undefined && action.kind === "close") {
      await chrome?.remove(page.targetId);
      return { tabId: page.tabId };
    }
    if (page !== undefined && action.kind === "restore") {
      return { tabId: page.tabId, targetId: page.targetId };
    }
    pages.forEach(giveTab);
    const answer = await actOnPages(action, chatId);
    const isDone =
      !("refused" in answer) &&
      answer.unshown !== true &&
      answer.unopened !== true &&
      answer.workedIn === undefined;
    if (!isDone && action.kind !== "bringAcross") {
      pages.toReversed().forEach(takeTabBack);
    }
    return answer;
  };

  /**
   * The window's answer, with the shared Chrome (when the run has one) made
   * to match: a page tab opened, sent elsewhere, closed, brought back or read
   * there, so every session of the chat reaches the same page.
   */
  const actOnPages = async (
    action: WindowTabAction,
    chat: string | undefined,
  ): Promise<Refused | WindowTabAnswer> => {
    if (action.kind === "read") {
      const tab = tabToRead(action.tabId, chat);
      if (!tab || (chrome && tab.kind !== "page")) {
        return { refused: `no tab ${action.tabId} is open.` };
      }
      if (!chrome) {
        return { refused: "the stand-in window has no page to read." };
      }
      await chrome.ensure(tab.id, tab.at);
      const text = pageTextOf(await chrome.evaluate(tab.id, READ_PAGE_TEXT));
      return { tabId: tab.id, text: text ?? "" };
    }
    if (!chrome) {
      return act(action);
    }
    const answer = act(action);
    if ("refused" in answer) {
      return answer;
    }
    const { tabId } = answer;
    if (action.kind === "open" && tabId && action.target.kind === "page") {
      await chrome.ensure(tabId, action.target.url ?? "about:blank");
    } else if (
      action.kind === "replace" &&
      tabId &&
      action.target.kind === "page"
    ) {
      await chrome.ensure(tabId);
      await chrome.navigate(tabId, action.target.url ?? "about:blank");
    } else if (action.kind === "restore" && tabId) {
      await chrome.ensure(tabId, tabs.get(tabId)?.at);
    } else if (action.kind === "close" && tabId) {
      await chrome.remove(tabId);
    } else if (action.kind === "list" && answer.pages) {
      const live = new Map(chrome.pages().map((page) => [page.id, page]));
      return {
        ...answer,
        pages: answer.pages.map((tab) => {
          const page = live.get(tab.id);
          return page ? { ...tab, title: page.title, url: page.url } : tab;
        }),
      };
    }
    return answer;
  };

  /** A page tab of the window, by its target id. */
  const pageOf = (targetId: string) => {
    const tab =
      parseBrowserTargetId(targetId) === null ? undefined : tabs.get(targetId);
    return tab?.kind === "page" ? tab : undefined;
  };

  /** Gives the case's picture, blanked as the app blanked it when it was captured, as the pixels main gives. */
  const camera: WindowCamera = {
    capture: () =>
      Promise.resolve(picture === undefined ? undefined : { frameId: "frame" }),
    frame: () =>
      Promise.resolve(
        picture === undefined ? undefined : { ...decodePng(picture), scale: 1 },
      ),
    pageShows: () => Promise.resolve(undefined),
  };

  /** The case's bookmarks, as the app keeps the person's (`PersonData.bookmarks`). */
  const agentBookmarks: AgentBookmarks = {
    change: (ask) =>
      Promise.resolve(
        ask.type === "add"
          ? { refused: "the stand-in window adds no bookmarks." }
          : changeBookmarks(ask),
      ),
    list: () => Promise.resolve({ bookmarks: structuredClone(bookmarks) }),
  };

  const agentTabs: AgentTabs = tabsAnswering((ask) =>
    answerAsk(ask).catch((error: unknown) => ({
      refused: error instanceof Error ? error.message : String(error),
    })),
  );

  return {
    bookmarks: agentBookmarks,
    /** Keeps a page that is up as a chat's with no tab. */
    keepPage: tabless.keep,
    /** The pages with no tab, as the app opens and keeps them (`TabHost.pages`, `tablessPages`). */
    pages: tabless.pages,
    tablessPages: tabless.tablessPages,
    /** The browser config with the window's page tabs live. */
    browser(base: BrowserConfig): BrowserConfig {
      return {
        ...base,
        getTargetMeta: (targetId) => {
          const page = pageOf(targetId);
          const meta = base.getTargetMeta(targetId);
          return page && !meta
            ? // Nothing reads a stand-in tab's storage.
              { partitionDir: AbsolutePathSchema.parse("/") }
            : meta;
        },
        listTargets: async () => [
          ...(await base.listTargets()),
          ...[...tabs.values()].flatMap((tab) => {
            const tabId = StoreId.TabSchema.safeParse(tab.id);
            return tab.kind === "page" && tabId.success
              ? [
                  {
                    id: browserTargetOf(tabId.data),
                    title: "",
                    type: "page" as const,
                    url: tab.at,
                  },
                ]
              : [];
          }),
        ],
      };
    },
    /** The window's tabs, as the run's agents read and change them (`TabHost.tabs`). */
    agentTabs,
    camera,
    /** Sets the picture of the window a case's run gives, a PNG captured from the app; none for a window not on screen. */
    showPicture(png: Buffer | undefined) {
      picture = png;
    },
    /** Opens a page tab under the id given, the way a task's own tab arrives behind. */
    openPage({ at, id }: { at: string; id: string }) {
      tabs.set(id, { at, id, kind: "page" });
    },
    /**
     * Lays the window out as the case's group, which the chat's opens then
     * land in as the app places them. A case with no group and no tabs of
     * its own starts as a new chat does, alone in its group. Given a shared
     * Chrome, each website in the group is a live page there once this
     * resolves, as a page the person left open beside the chat is. The
     * websites the group shows, each the tab up on its side, are drawn from
     * then (`isDrawn`).
     */
    async lay(read: LayoutRead | undefined): Promise<void> {
      const start = read?.layout ?? (tabs.size === 0 ? CHAT_ALONE : undefined);
      layout = start === undefined ? undefined : structuredClone(start);
      previous = undefined;
      const opening: Promise<void>[] = [];
      for (const tab of layout?.sides.flatMap((side) => side.tabs) ?? []) {
        if (!tab.isThisChat) {
          tabs.set(tab.id, {
            at: tab.address,
            id: tab.id,
            kind: tab.kind === "website" ? "page" : "screen",
          });
          if (chrome && tab.kind === "website") {
            opening.push(chrome.ensure(tab.id, tab.address));
          }
        }
      }
      await Promise.all(opening);
      drawn = new Set(
        (layout?.sides ?? []).flatMap(({ tabs: sideTabs }) => {
          const up =
            sideTabs.find((tab) => tab.isUp) ??
            (sideTabs.length === 1 ? sideTabs[0] : undefined);
          return up?.kind === "website" && !up.isThisChat ? [up.id] : [];
        }),
      );
    },
    /** Whether a page is on screen, for what an agent is told only of one that is. */
    isDrawn: (targetId: string) => drawn.has(targetId),
    /** Lists the other tab groups a case says the window has. */
    listBesides(groups: readonly ListedGroup[] | undefined) {
      besides = groups && structuredClone([...groups]);
    },
    /** Keeps the bookmarks a case says the user has. */
    keep(listed: readonly ListedBookmark[] | undefined) {
      if (listed) {
        bookmarks = structuredClone([...listed]);
      }
    },
    /** Opens the tabs a case's note names, under the ids the note gives them. */
    seed(viewing: SessionMessageDataPart.ViewContextDataPart | undefined) {
      for (const tab of [
        ...(viewing?.tabs ?? []),
        ...(viewing?.page?.tabs ?? []).map((page) => ({
          at: page.url,
          id: page.id,
        })),
      ]) {
        if (tab.id) {
          tabs.set(tab.id, {
            at: tab.at,
            id: tab.id,
            // A page is at an address; a file or a screen at a path or route.
            kind: /^[a-z][a-z+.-]*:/i.test(tab.at) ? "page" : "screen",
          });
          if (chrome && /^https?:/i.test(tab.at)) {
            void chrome.ensure(tab.id, tab.at);
          }
        }
      }
    },
    tabs,
  };
}
