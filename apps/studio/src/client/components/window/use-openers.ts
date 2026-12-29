import { markPutInViewByAgent } from "./agent-in-view";
import { ownerOfDrawnPage } from "@/shared/kept-state";
import { openAddressBy } from "@/client/bookmarks/open-address";
import { openAddBookmark } from "@/client/atoms/add-bookmark-modal";
import { fileUrlOf } from "@/shared/file-url";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import {
  takeKeyboardOnArrival,
  wasPagePressed,
} from "@/client/lib/page-keyboard";
import { captureException } from "@/client/lib/capture-exception";
import { keepListening } from "@/client/lib/keep-listening";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import {
  type ChatId,
  browserTargetOf,
  isFolderPath,
  type LayoutRead,
  type PageMark,
  parseBrowserTargetId,
  StoreId,
  WINDOW_ID,
  type WindowTabAnswer,
  type WindowTabRequest,
} from "@instrument-org/workspace/client";
import { type SidebarPlace } from "@/shared/tabs";
import { safe } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import { sleep } from "radashi";
import { useEffect, useEffectEvent, useRef } from "react";
import { toast } from "@/client/lib/toast";

import { type useAppTabs } from "./app-tabs";
import { type BrowserTabsHandle } from "./browser-tabs";
import { chatListOptions } from "./chat-list-query";
import { type OpenAllTab, type OpenTabsTarget } from "./context";
import {
  askedOfBookmark,
  asksOwnPlace,
  type FileAt,
  fromChatOf,
  fromTabOf,
  gestureAsksOf,
  gestureOfMenuPlace,
  type OpenAsk,
} from "./open-ask";
import { settingsHrefOf } from "@/client/components/settings/settings-href";
import {
  agentOpenOf,
  type ClickOpens,
  clickPlaceOf,
  comesUpOverWorkedIn,
  isAcross,
  pageTypeOf,
  pickKeepsTab,
  sideAcrossFromChat,
} from "@/shared/window/beside-chat";
import { bringForwardShowing } from "./built-in-pages";
import { isInVersionsFolder, versionHref } from "./file-versions";
import { isGroupScreenHref } from "./group-screen";
import { openMenuLink } from "./menu-link";
import {
  type AskedPlace,
  asksOwnTab,
  reuseBlankOf,
  gestureOf,
  inGroup,
  isPlainClick,
  type Placement,
  type PlacementContext,
  placementOf,
} from "./placement";
import {
  firstVisitOf,
  visitIdOf,
  visitInTab,
} from "@/shared/window/tab-history";
import { stepTabNow } from "./use-tab-steps";
import { taskHref, tasksOfHref } from "./tab-location";
import { readTasksOf } from "./child-tasks-query";
import { isTaskStopped } from "./row-lines";
import {
  isChatTab,
  isFreshTab,
  isSplit,
  tabNamed,
  isWorkedInTab,
  pagesDrawnIn,
  pagesOfTab,
  sideIndexOf,
} from "@/shared/window/tab-model";
import {
  chatHref,
  chatOfHref,
  chatOfHrefPrefix,
  chatOfSessionPrefix,
  chatSessionOfHref,
  matchScreen,
} from "@/shared/window/window-href";
import { flashTabOnceDrawn } from "./tab-strip";
import { newScreenId, type useWindowTabs, windowTabsAtom } from "./window-tabs";
import {
  agentChatTabOf,
  notAPageToRead,
  pageOpenPlaceOf,
} from "@/shared/window/agent-opens";
import { noTabAt, tabHrefOfAppAddress } from "./app-address-tabs";
import { type WindowTab } from "@/shared/window/window-tab";
import { osConventions } from "@/client/lib/utils";
import { draftsAtom } from "@/client/drafts/store";
import { appTabsAtom } from "./app-tabs";
import { draftName } from "./chats";
import { type ScreenNames } from "./screen-presentation";
import { closedText } from "./closed-groups";
import { draftOfTab } from "@/shared/window/tab-model";
import {
  closedGroupTabOf,
  closedSideOf,
  closedTabGroupOf,
  closedTabsOf,
} from "@/shared/window/closed-entry";
import {
  describedTab,
  groupLayoutFor,
  groupReadOf,
} from "@/shared/window/group-awareness";
import { groupTitleOf, leadTabOf, rowSidesOf } from "./group-leads";
import { readFileTabTitles } from "./file-tab-titles";
import { historyVisits } from "@/shared/window/history-visits";
import { tabTitle } from "./tab-title";
import { computerTabOf } from "@/shared/window/file-tabs";
import { readWindowLook, windowDraws } from "./window-look";
import { windowTabGroupsAtom } from "./open-groups";
import { tabGroupListCommand } from "@/shared/window/tab-group-list-ops";
import { openLinkAddress, setLinkedShower } from "./open-link-address";
import { agentPageOfTab, pageFileOfTab } from "./hosted-page";

/**
 * How long an agent's ask holds back the ones after it, which otherwise are
 * acted on in the order they came. One waiting on a page that never answers
 * would hold them for good. Shorter than an ask waits for its answer
 * (`WINDOW_TAB_TIMEOUT_MS`), so one right behind it is still answered.
 */
const ASK_HOLD_MS = 1000;

/**
 * What the conversation asks to open, as it asks: a page as a tab, a path
 * of the user's as the tab that shows it. The openers are read at the moment
 * of each ask, since they close over the tabs as they are then.
 */
export function useOpeners({
  appTabs,
  browser,
  closedEntryOf,
  groupTabs,
  isOpen,
  moveTabs,
  names,
  newGroup,
  newWindow,
  openChat,
  reopenClosed,
  showGroup,
  windowTabs,
}: {
  /** The window's tabs: what is not a chat's opens by moving the tab up, or in a tab of its own. */
  appTabs: ReturnType<typeof useAppTabs>;
  /** The window's browser; null until it is mounted. */
  browser: BrowserTabsHandle | null;
  /** The entry of this window's closed list a closed tab group or tab is on, by the group's or the tab's id. */
  closedEntryOf: (kind: "group" | "tab", id: string) => string | undefined;
  /** Makes a new tab group of tabs in this window, as Move to New Tab Group moves one, the window staying on its group; answers the group. */
  groupTabs: (ids: readonly string[]) => string;
  /** Moves tabs into a tab group, onto a side of it or beside a tab there (`useTabGroupActions().moveTabs`). */
  moveTabs: (
    ids: readonly string[],
    group: string,
    placing?: {
      isOnScreen?: boolean;
      place?: { anchor: string; where: "after" | "before" };
      side?: 0 | 1;
    },
  ) => void;
  /** The names of what the window's tabs stand on, which name each tab and group as a chat reads it. */
  names: ScreenNames & { chatTitles: Map<ChatId, string> };
  /** Whether what the window opens on is made; nothing is opened before it is. */
  isOpen: boolean;
  /**
   * Makes a new tab group at the top of the list or the place named, filled by what is given,
   * and brings it up; or, not shown here, only makes it, for a window of its
   * own to open on. Answers the group.
   */
  newGroup: (
    fill: (group: string) => void,
    options?: {
      isShownHere?: boolean;
      place?: SidebarPlace;
      returns?: "untilUnrelated";
    },
  ) => string;
  /**
   * Puts a tab group, or one made of tabs, in a window of its own, for an
   * agent; answers the group, or why none opened.
   */
  newWindow: (
    moving: { group: string } | { tabs: readonly string[] },
  ) => Promise<{ error: string } | { group: string }>;
  /** Opens a chat as a new tab group of its own (`useTabGroupActions().openChat`). */
  openChat: (chat: ChatId) => void;
  /** Brings one entry of this window's closed list back, as Shift+Cmd+T does; for an agent (`byAgent`), with what is in front left as it is. */
  reopenClosed: (
    entry: string,
    options?: { byAgent?: boolean; isOnScreen?: boolean },
  ) => void;
  /** Brings a tab group up, here or in the window that has it open, or moves it to a window of its own. */
  showGroup: (group: string, options?: { newWindow?: boolean }) => void;
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const queryClient = useQueryClient();
  const store = useStore();
  const { active } = windowTabs;
  /** A tab's title as a chat reads it. */
  const titleOf = (tab: WindowTab) => tabTitle(tab, names);
  /** The window as an open is placed against, read at the ask. */
  const placing: PlacementContext = {
    groupOnScreen: windowTabs.groupOnScreen,
    isChatOnScreen: windowTabs.groupOnScreen !== undefined,
    up: active && {
      givesPlace:
        isFreshTab(active) &&
        windowTabs.groupOnScreen !== undefined &&
        !isSplit(windowTabs.layoutOf(windowTabs.groupOnScreen)),
      kind: active.kind,
    },
  };
  /**
   * What each list's last plain click opened across from it, by the list's
   * tab (`replaceAcross`): the tab its next click takes the place of while
   * it is still up there. This window's alone, and gone with it.
   */
  const listOpened = useRef(new Map<string, string>());
  /** What a plain click opened beside the tab `place` names, kept where that tab is a list's. */
  const noteListOpened = (
    place: { after: string; isFromList?: true },
    opened: undefined | { id: string },
  ) => {
    if (place.isFromList && opened) {
      listOpened.current.set(place.after, opened.id);
    }
  };
  /** The ask `openBesideChat` places an open beside the tab `place` names by. */
  const besideAskOf = (
    place: { after: string; replaces?: string },
    asked: OpenAsk,
  ) => ({
    chatTab: place.after,
    gesture: gestureOf(asked),
    ...(place.replaces === undefined ? {} : { replaces: place.replaces }),
  });
  /**
   * Where an open asked from a tab goes, by the one rule for plain clicks
   * (`clickPlaceOf`) over what that tab shows and what is opened: beside the
   * tab (`isBeside`, `openBesideChat`), or a new tab right after it.
   *
   * One a chat asked for (`OpenFrom` `chat`) is placed against the chat's
   * tab it was asked from (`tab`), else the chat's tab the person last sent
   * from (`chatTab`), whatever the gesture, which `openBesideChat` reads.
   * One asked beside a group's tab (`besideTab`) opens beside that tab. A
   * pick over a chat's tab (`pick`) that is no chat, or any pick over a new
   * chat written in (`pickKeepsTab`), goes across from it where its group has
   * one side, and in a split is a new tab right after it, so the other side
   * is left as it is; any other pick stays in place. A
   * plain click in any other tab (`tab`, `isPlainClick`) is placed by what that
   * tab shows; a list's (`replaceAcross`) takes the place of what its last
   * one opened across while that is up there (`replaces`, `listOpened`).
   * Undefined for an open the rule leaves in place, and for a chat with no
   * tab, which open where anything else would.
   */
  const placeOf = (
    options: OpenAsk,
    opens: ClickOpens,
  ): AskedPlace | undefined => {
    const fromTab = fromTabOf(options);
    const asking = windowTabs.allTabs.find((tab) => tab.id === fromTab);
    const chat = fromChatOf(options);
    const { from } = options;
    if (from?.kind === "pick") {
      const picked =
        from.tab === undefined
          ? active
          : windowTabs.allTabs.find((tab) => tab.id === from.tab);
      if (picked?.group === undefined || !pickKeepsTab(picked, opens)) {
        return undefined;
      }
      return {
        after: picked.id,
        group: picked.group,
        ...(isSplit(windowTabs.layoutOf(picked.group))
          ? { isBeside: false, opensAnew: true }
          : { isBeside: true }),
      };
    }
    if (chat === undefined) {
      const beside =
        from?.kind === "besideTab"
          ? windowTabs.allTabs.find((tab) => tab.id === from.tab)
          : undefined;
      if (beside?.group !== undefined) {
        return { after: beside.id, group: beside.group, isBeside: true };
      }
      if (asking?.group === undefined || !isPlainClick(options)) {
        return undefined;
      }
      const place = clickPlaceOf(pageTypeOf(asking), opens);
      if (place === "here") {
        return undefined;
      }
      const replaces = listOpened.current.get(asking.id);
      return {
        after: asking.id,
        group: asking.group,
        isBeside: isAcross(place),
        ...(place === "replaceAcross"
          ? {
              isFromList: true as const,
              ...(replaces === undefined ? {} : { replaces }),
            }
          : {}),
      };
    }
    const tab = asking?.group === undefined ? windowTabs.chatTab(chat) : asking;
    return tab?.group === undefined
      ? undefined
      : {
          after: tab.id,
          group: tab.group,
          isBeside: isAcross(clickPlaceOf(pageTypeOf(tab), opens)),
        };
  };
  /**
   * The chat's tab its agent works from, as main names it with the ask
   * (`WindowTabRequest.chatTab`), while this window has it in a group.
   */
  const askedChatTab = ({
    chatTab,
  }: Pick<WindowTabRequest, "chatTab">):
    | undefined
    | (WindowTab & { group: string }) =>
    windowTabs.allTabs.find(
      (tab): tab is WindowTab & { group: string } =>
        tab.id === chatTab && tab.group !== undefined,
    );
  /**
   * Where what a chat's agent opens goes: beside the chat's tab main names
   * (`askedChatTab`), in that tab's group, or why nothing opens
   * (`agentChatTabOf`). An agent never makes a group.
   */
  const agentPlaceOf = (
    request: Pick<WindowTabRequest, "chatId" | "chatTab">,
  ) => agentChatTabOf(request.chatId, () => askedChatTab(request));
  /**
   * Opens something in a place picked from a menu (`GESTURE_ASKS` `into`):
   * `put` opens it in a group, at a place there. In a split, that is the
   * other side from the tab it was asked from, right after the tab up
   * there, the side made where the group has one.
   */
  const openInto = (
    { from, into }: { from?: string; into: "group" | "split" | "window" },
    put: (place: { after?: string; group: string; side?: 0 | 1 }) => void,
  ) => {
    if (into === "group") {
      // Under the group it was asked from; from a pinned one, or from no
      // group's tab, at the top, which is under the line.
      const source = windowTabs.allTabs.find((tab) => tab.id === from)?.group;
      newGroup(
        (group) => {
          put({ group });
        },
        {
          returns: "untilUnrelated",
          ...(source === undefined || windowTabs.groupOwn[source]?.pinned
            ? {}
            : { place: { after: source } }),
        },
      );
      return;
    }
    if (into === "window") {
      const group = newGroup(
        (made) => {
          put({ group: made });
        },
        { isShownHere: false },
      );
      showGroup(group, { newWindow: true });
      return;
    }
    const tab = windowTabs.allTabs.find((each) => each.id === from) ?? active;
    const group = tab?.group ?? windowTabs.groupOnScreen;
    if (group === undefined) {
      newGroup((made) => {
        put({ group: made });
      });
      return;
    }
    const layout = windowTabs.layoutOf(group);
    const here =
      (tab === undefined ? undefined : sideIndexOf(layout, tab.id)) ??
      layout.focused;
    const there = here === 1 ? 0 : 1;
    const up = layout.sides.length === 2 ? layout.sides[there]?.up : undefined;
    put({ ...(up === undefined ? {} : { after: up }), group, side: there });
  };
  /**
   * Opens several things as one new tab group (`openInto`), up here or as a
   * window of its own: each right after the one before, the first up. A
   * screen no group's tab can stand at, nor a chat, is left out.
   */
  const openAll = (tabs: readonly OpenAllTab[], into: "group" | "window") => {
    const standing = tabs.filter(
      (tab) =>
        tab.kind === "page" ||
        isGroupScreenHref(tab.href) ||
        matchScreen(tab.href).kind === "chat",
    );
    if (standing.length === 0) {
      return;
    }
    openInto({ into }, ({ group }) => {
      let after: string | undefined;
      for (const [index, tab] of standing.entries()) {
        const place = { ...(after === undefined ? {} : { after }), group };
        const isFirst = index === 0;
        after =
          tab.kind === "page"
            ? (browser?.open(tab.url, {
                ...place,
                behind: !isFirst,
                show: isFirst,
              }) ?? after)
            : (windowTabs.openScreen(tab.href, {
                ...place,
                select: isFirst,
              }) ?? after);
      }
    });
  };
  /**
   * The tab up is about to go somewhere asked of the window: one walked by
   * something in a tab (`fromTabOf`), or by the app on its own, goes on as
   * it was.
   */
  const startOver = (ask: OpenAsk) => {
    if (fromTabOf(ask) === undefined && ask.from?.kind !== "app" && active) {
      windowTabs.startedOver(active.id);
    }
  };
  /** Brings a group on screen for something shown into it from outside it. */
  const bringUp = (group: string) => {
    if (group !== windowTabs.groupOnScreen) {
      showGroup(group);
    }
  };
  /**
   * Opens a page: in the tab on screen when it is a page of the window's
   * own, in a tab of its own when asked for one, and into a named group when
   * the open belongs to a group other than the one up, where it waits
   * behind. One a chat asked for opens beside the chat (`placeOf`).
   */
  const openPage = (url: string, opened: OpenAsk = {}) => {
    const asked = reuseBlankOf(opened, placing);
    return openAt(
      pageOpener(url, asked),
      placementOf({ kind: "page" }, asked, placeOf(asked, "web"), placing),
      asked,
    );
  };
  /** How a page is put at each place `placementOf` names, through the browser. */
  const pageOpener = (url: string, asked: OpenAsk): Opener => {
    const options = inGroup(asked);
    return {
      after: (place, up) => {
        const at = {
          after: place.after,
          behind: !up,
          from: { reason: "link" as const, tab: place.after },
          group: place.group,
          show: up,
        };
        return place.opensAnew
          ? browser?.open(url, at)
          : browser?.openOrFocus(url, at);
      },
      beside: (ask) => browser?.openBeside(url, ask),
      menu: (picked) => browser?.open(url, { ...picked, show: true }),
      navigateUp: () => {
        startOver(asked);
        browser?.navigate(url);
        return active?.id;
      },
      newGroup: () => {
        // With no tab group up, the page is the first tab of a new one.
        let id: string | undefined;
        newGroup((group) => {
          id = browser?.open(url, { group });
        });
        if (!asksOwnTab(options) && id !== undefined) {
          takeKeyboardOnArrival(browserTargetOf(firstVisitOf(id)));
        }
        return id;
      },
      newPage: (replacesUp) => {
        startOver(asked);
        const replacing =
          replacesUp && active ? { replacing: active } : undefined;
        const id = browser?.open(url, replacing);
        // A page taking the place of what the person was in takes the
        // keyboard with it; one an agent asked for a tab of its own does not.
        const shown =
          id === undefined
            ? undefined
            : store.get(windowTabsAtom).tabs.find((entry) => entry.id === id);
        if (replacing && !asksOwnTab(options) && shown !== undefined) {
          takeKeyboardOnArrival(browserTargetOf(visitIdOf(shown)));
        }
        return id;
      },
      newTab: (behind) => {
        if (asked.from?.kind === "bookmark") {
          const group = windowTabs.groupOnScreen;
          const { tab } = asked.from;
          const endOf =
            group === undefined || tab === undefined
              ? undefined
              : sideIndexOf(windowTabs.layoutOf(group), tab);
          return browser?.open(url, {
            behind,
            group,
            ...(endOf === undefined ? {} : { side: endOf }),
          });
        }
        const fromTab = fromTabOf(asked);
        return browser?.open(url, {
          behind,
          newTab: true,
          ...(fromTab === undefined
            ? {}
            : { from: { reason: "link", tab: fromTab } }),
        });
      },
      otherGroup: (group, up) => {
        const id = browser?.openOrFocus(url, { group, show: false });
        if (up && id !== undefined) {
          windowTabs.select(id);
        }
        return id;
      },
      ownTab: () => browser?.openOrFocus(url),
    };
  };
  /** How an address of the app's own is put at each place `placementOf` names, through the window's tabs. */
  const screenOpener = (href: string, asked: OpenAsk): Opener => ({
    after: (place, up) => {
      const at = {
        after: place.after,
        from: { reason: "link" as const, tab: place.after },
        group: place.group,
        select: up,
      };
      return place.opensAnew
        ? windowTabs.openScreen(href, at)
        : windowTabs.openOrFocusScreen(href, at);
    },
    beside: (ask) => windowTabs.openScreenBeside(href, ask),
    focus: () => {
      windowTabs.openOrFocusScreen(href, {
        group: windowTabs.groupOnScreen,
        select: true,
      });
    },
    menu: (picked) => windowTabs.openScreen(href, { ...picked, select: true }),
    navigateUp: () => {
      // A file opened from a Finder takes the Finder's place in its tab,
      // the way a folder does, and back returns to the folder, unless
      // another tab of the group already shows it. A built-in page already
      // open comes forward at the part asked for. A pick goes there in
      // place whatever else shows it.
      if (
        asked.from?.kind === "app" ||
        asked.from?.kind === "pick" ||
        !bringForwardShowing(windowTabs, href)
      ) {
        startOver(asked);
        windowTabs.navigateScreen(href);
      }
      return undefined;
    },
    newGroup: () => {
      let id: string | undefined;
      newGroup((group) => {
        id = windowTabs.openScreen(href, { group, select: true });
      });
      return id;
    },
    newTab: (behind) =>
      windowTabs.openScreenInNewTab(href, { behind, ...newTabAskOf(asked) }),
    otherGroup: (group, up) =>
      windowTabs.openOrFocusScreen(href, { group, select: up }),
    ownTab: () => windowTabs.openOrFocusScreen(href),
    windowNavigate: () => {
      appTabs.navigate(href);
    },
  });
  /** How a chat is put at each place `placementOf` names: as a screen is, but a group of its own is the chat's, and its tab in place goes there whatever else shows it. */
  const chatOpener = (chat: ChatId, asked: OpenAsk): Opener => {
    const href = chatHref(chat);
    return {
      ...screenOpener(href, asked),
      after: (place, up) =>
        windowTabs.openScreen(href, {
          after: place.after,
          from: { reason: "link", tab: place.after },
          group: place.group,
          select: up,
        }),
      navigateUp: () => {
        startOver(asked);
        windowTabs.navigateScreen(href);
        return undefined;
      },
      newGroup: () => {
        openChat(chat);
        return undefined;
      },
    };
  };
  /** Puts an open at the place `placementOf` named for it, by its kind's `Opener`; answers the tab it landed in where known. */
  const openAt = (
    opener: Opener,
    placement: Placement,
    asked: OpenAsk,
  ): string | undefined => {
    switch (placement.kind) {
      case "menu": {
        let id: string | undefined;
        openInto({ from: fromTabOf(asked), into: placement.into }, (picked) => {
          id = opener.menu(picked);
        });
        return id;
      }
      case "beside": {
        if (placement.bringUp) {
          bringUp(placement.place.group);
        }
        const opened = opener.beside(besideAskOf(placement.place, asked));
        noteListOpened(placement.place, opened);
        return opened?.id;
      }
      case "after": {
        if (placement.bringUp) {
          bringUp(placement.place.group);
        }
        return opener.after(placement.place, placement.up);
      }
      case "new-tab":
        return opener.newTab(placement.behind);
      case "other-group":
        return opener.otherGroup(placement.group, placement.up);
      case "new-group":
        return opener.newGroup();
      case "navigate-up":
        return opener.navigateUp();
      case "own-tab":
        return opener.ownTab();
      case "new-page":
        return opener.newPage?.(placement.replacesUp);
      case "focus":
        opener.focus?.();
        return undefined;
      case "window-navigate":
        opener.windowNavigate?.();
        return undefined;
    }
  };
  /** Opens a chat as a tab where `placementOf` says. */
  const openChatTab = (chat: ChatId, asked: OpenAsk) => {
    openAt(
      chatOpener(chat, asked),
      placementOf({ kind: "chat" }, asked, placeOf(asked, "chat"), placing),
      asked,
    );
  };
  const openScreen = (href: string, asked: OpenAsk = {}): void => {
    // A chat named by its session, as an older reply's link names it,
    // opens at the chat that session is.
    const session = chatSessionOfHref(href);
    if (session) {
      void queryClient
        .fetchQuery(
          rpcClient.workspace.chats.ofSession.queryOptions({
            input: { sessionId: session },
            staleTime: Number.POSITIVE_INFINITY,
          }),
        )
        .then(
          ({ id }) => id,
          () => null,
        )
        .then((chat) => {
          if (chat) {
            openScreen(chatHref(chat), asked);
          } else {
            sayNoChat();
          }
        });
      return;
    }
    // A whole id, or the start of one the way a reply's link carries it,
    // among the chats the window has: a whole id that names none of them
    // is a link to a chat since deleted, not a chat with nothing in it.
    // Until the list has been read, a whole id is taken on its own.
    const chats = queryClient.getQueryData(chatListOptions().queryKey);
    const chat = chats
      ? (chatOfHrefPrefix(href, names.chatTitles.keys()) ??
        chatOfSessionPrefix(href, chats))
      : chatOfHref(href);
    if (chat) {
      openChatTab(chat, asked);
      return;
    }
    const screen = matchScreen(href);
    // A memory is a file, and opens as one wherever its link was; a name no
    // file has any more is said in Settings, over the memories there are.
    if (screen.kind === "memory") {
      void safe(
        rpcClient.workspace.memory.locate.call({ name: screen.name }),
      ).then(([error, hostPath]) => {
        if (error || hostPath === null) {
          if (placeOf(asked, "inApp") === undefined) {
            openLinkAddress(href);
          } else {
            openScreen(
              settingsHrefOf({ memory: screen.name, tab: "Memory" }),
              asked,
            );
          }
        } else {
          openScreen(fileHref(hostPath), asked);
        }
      });
      return;
    }
    if (
      screen.kind === "chat" ||
      screen.kind === "chatLink" ||
      screen.kind === "chatOfSession"
    ) {
      // A chat's address that names none of the chats here: a screen
      // at it would be a chat with nothing in it.
      sayNoChat();
      return;
    }
    // A setting clicked in a chat, or asked for in a place of its own, is
    // its part of Settings with its row to light, placed as any other screen
    // is. Anywhere else it opens as Settings does (`openLinkAddress`).
    if (
      screen.kind === "setting" &&
      (placeOf(asked, "inApp") !== undefined || asksOwnPlace(asked))
    ) {
      openScreen(settingsHrefOf({ setting: screen.name }), asked);
      return;
    }
    // A skill, a setting or a named screen opens where it lives,
    // which is a route of its own only for some named screens.
    const route = openLinkAddress(href);
    if (route === undefined) {
      return;
    }
    if (route !== href) {
      openScreen(route, asked);
      return;
    }
    // A task is a tab beside the chat it was filed from, in the group with
    // the chat's tab: the tab at that address comes up, or one opens beside
    // the chat as a click in the chat does (`besidePlacementOf`). A task's
    // tab never walks to another task.
    const tasks = tasksOfHref(href);
    const owner = tasks
      ? (tasks.chat ??
        fromChatOf(asked) ??
        (windowTabs.groupOnScreen === undefined
          ? undefined
          : windowTabs.chatUpIn(windowTabs.groupOnScreen)))
      : undefined;
    if (tasks && owner) {
      const at = taskHref(tasks.task, owner);
      const fromTab = fromTabOf(asked);
      const beside = placeOf(
        {
          ...asked,
          from: {
            chat: owner,
            kind: "chat",
            ...(fromTab === undefined ? {} : { tab: fromTab }),
          },
        },
        "inApp",
      );
      // A task whose chat has no tab opens as a tab of its own after the
      // tab up, as anything else would.
      if (beside === undefined) {
        if (
          windowTabs.openScreenInNewTab(at, {
            behind: gestureAsksOf(asked).behind === true,
            ...(fromTab === undefined ? {} : { from: fromTab }),
          }) === undefined
        ) {
          openChat(owner);
        }
        return;
      }
      const isShowing =
        beside.group === windowTabs.groupOnScreen &&
        windowTabs.selectShowing(at);
      if (!isShowing && beside.isBeside) {
        windowTabs.openScreenBeside(at, {
          chatTab: beside.after,
          gesture: gestureOf(asked),
        });
      } else if (!isShowing) {
        windowTabs.openOrFocusScreen(at, {
          after: beside.after,
          from: { reason: "link", tab: beside.after },
          group: beside.group,
          select: true,
        });
      }
      showGroup(beside.group);
      return;
    }
    // A task stands only beside its chat, so one whose chat is not named and
    // not on screen has nowhere to open, and never takes a window tab.
    if (tasks) {
      sayNoChat();
      return;
    }
    // What a chat opened, an app included, lands where the person's gesture
    // there says (`openBesideChat`), and a plain click elsewhere where the
    // tab it was clicked in says (`placeOf`).
    openAt(
      screenOpener(href, asked),
      placementOf(
        { href, kind: "screen" },
        asked,
        placeOf(asked, "inApp"),
        placing,
      ),
      asked,
    );
  };
  /**
   * Where a path a reply or the conversation named is on the computer, as the
   * address of the tab that shows it, or undefined, said to the user, when it
   * names nothing this window can reach.
   *
   * A path a chat named is read against that chat's own record: its own
   * folder and grants decide which paths it can reach. The window's
   * reach reads it where no chat is in view.
   */
  const hrefOfNamedPath = async (
    path: string,
    chat: ChatId | undefined,
    { page, place, time }: FileAt = {},
  ): Promise<string | undefined> => {
    if (!isOpen) {
      return;
    }
    const isFolder = isFolderPath(path);
    const filePath = isFolder ? path.slice(0, -1) : path;
    const chatId =
      chat ??
      (windowTabs.groupOnScreen === undefined
        ? undefined
        : windowTabs.chatUpIn(windowTabs.groupOnScreen));
    const [error, hostPaths] = await safe(
      rpcClient.workspace.chats.files.hostPaths.call({
        filePaths: [filePath],
        chatId: chatId ?? WINDOW_ID,
      }),
    );
    const hostPath = hostPaths?.[filePath];
    if (error || !hostPath) {
      toast.info("Nothing at that path", {
        description: isFolder
          ? "Not a folder Instrument can reach."
          : "Not a file Instrument can reach.",
        line: path,
      });
      return;
    }
    if (isFolder) {
      return folderHref(hostPath);
    }
    // A copy the chat kept of a file, as a reply's card draws one, opens as
    // a version of that file.
    if (chatId !== undefined && isInVersionsFolder(hostPath)) {
      const [, history] = await safe(
        rpcClient.workspace.chats.fileVersions.call({
          id: chatId,
          path: hostPath,
        }),
      );
      if (history?.viewing && history.file !== hostPath) {
        return versionHref(history.file, hostPath);
      }
    }
    return fileHref(hostPath, {
      ...(page === undefined ? {} : { page }),
      ...(place === undefined ? {} : { place }),
      ...(time === undefined ? {} : { time }),
    });
  };
  /**
   * Opens a path a reply named: a file in its viewer, a folder as the folder
   * view standing in it.
   *
   * A reply names a path the way the conversation reaches it, and both tabs
   * are addressed by where the thing sits on the computer, so the translation
   * happens here, against the conversation's own layout. A path under nothing
   * the conversation has is one this window cannot stand in, and saying so
   * beats a tab rooted nowhere.
   */
  const openNamedPath = (path: string, options?: OpenAsk & FileAt) => {
    const chat = options === undefined ? undefined : fromChatOf(options);
    void hrefOfNamedPath(path, chat, options).then((href) => {
      if (href !== undefined) {
        openScreen(href, options);
      }
    });
  };
  /**
   * Opens several pages and paths beside the chat the ask is from, together:
   * the first in front across from the chat, the rest waiting behind it in
   * the order given. Every path's address is found before any tab opens, so
   * where each lands reads the group as the ones before it left it: a page
   * placed ahead of the first tab would find a chat alone and wait behind
   * the chat on its own side.
   */
  const openTabsBesideChat = async (
    targets: readonly OpenTabsTarget[],
    ask: OpenAsk,
  ) => {
    const chat = fromChatOf(ask);
    if (chat === undefined) {
      return;
    }
    const found = await Promise.all(
      targets.map(async (target) =>
        target.kind === "page"
          ? target
          : {
              href: await hrefOfNamedPath(target.path, chat),
              kind: "screen" as const,
            },
      ),
    );
    const opening = found.filter(
      (target) => target.kind === "page" || target.href !== undefined,
    );
    const open = (
      target: (typeof opening)[number],
      gesture: "background" | "newTab",
    ) => {
      if (target.kind === "page") {
        openPage(target.url, { ...ask, gesture });
      } else if (target.href !== undefined) {
        openScreen(target.href, { ...ask, gesture });
      }
    };
    const [first, ...rest] = opening;
    if (first === undefined) {
      return;
    }
    open(first, "newTab");
    // Each waits right after the tab up across from the chat, the first, so
    // the last goes first and they stand in the order given.
    for (const target of rest.toReversed()) {
      open(target, "background");
    }
  };
  /**
   * Brings a tab group up where the person can see it: its window in front,
   * showing it. Which side has the keyboard stays as the group left it.
   */
  const showWholeGroup = (group: string): { error?: string } => {
    if (!windowTabs.allTabs.some((tab) => tab.group === group)) {
      return { error: `no tab group ${group} is open.` };
    }
    showGroup(group);
    if (!document.hasFocus()) {
      void safe(rpcClient.window.bringForward.call());
    }
    return {};
  };
  /**
   * The tab in a group that shows what an agent names by its id: the tab
   * itself, or for a file's page, the file tab it is drawn in.
   */
  const groupTabOf = (tabId: string): undefined | WindowTab =>
    tabNamed(windowTabs.allTabs, tabId);
  /**
   * Brings a tab up on its side of its group and nothing more: the window
   * stays on the group it shows.
   */
  const raiseTabWhereItIs = (
    tabId: string,
  ): { error?: string; shown?: WindowTab } => {
    const tab = groupTabOf(tabId);
    if (tab?.group === undefined) {
      return { error: `no tab ${tabId} is open.` };
    }
    windowTabs.raise(tab.id);
    return { shown: tab };
  };
  /**
   * Brings a tab up on its side, and its group with it when the window
   * shows another: the keyboard stays on the side the group had it.
   */
  const showTabWhereItIs = (
    tabId: string,
  ): { error?: string; shown?: WindowTab } => {
    const raised = raiseTabWhereItIs(tabId);
    const tab = raised.shown;
    if (tab?.group !== undefined && tab.group !== windowTabs.groupOnScreen) {
      return { ...showWholeGroup(tab.group), shown: tab };
    }
    return raised;
  };
  /** The tab a link named in what it reopened, brought up once it is back. */
  const linkedTab = useRef<string>(undefined);
  /**
   * What a link to a tab group or a tab does: brings it up with its group on
   * screen, reopening it first when it is on this window's closed list.
   */
  const showLinked = (kind: "group" | "tab", id: string) => {
    linkedTab.current = undefined;
    if (kind === "tab") {
      const shown = showTabWhereItIs(id);
      if (shown.error === undefined) {
        if (shown.shown) {
          flashTabOnceDrawn(shown.shown);
        }
        return;
      }
    } else if (showWholeGroup(id).error === undefined) {
      return;
    }
    const entry = closedEntryOf(kind, id);
    if (entry === undefined) {
      toast(`That ${kind === "group" ? "tab group" : "tab"} is gone`, {
        description: `It was closed, and it’s no longer in History.`,
      });
      return;
    }
    if (kind === "tab") {
      linkedTab.current = id;
    }
    reopenClosed(entry);
  };
  const showReopened = useEffectEvent(() => {
    const id = linkedTab.current;
    if (id === undefined) {
      return;
    }
    const shown = showTabWhereItIs(id);
    if (shown.error === undefined) {
      linkedTab.current = undefined;
      if (shown.shown) {
        flashTabOnceDrawn(shown.shown);
      }
    }
  });
  useEffect(() => {
    showReopened();
  }, [windowTabs.allTabs]);
  /**
   * Whether a tab group is on screen: shown by an open window, this one or
   * another, that is not minimized or hidden, as main says
   * (`tabGroupsByWindow`, `outOfSight`). Main's own reading of it is its
   * `isGroupOnScreen`. Where main does not answer, whether this window
   * shows it.
   */
  const isGroupOnScreen = async (group: string): Promise<boolean> => {
    const [, windows] = await safe(rpcClient.window.tabGroupsByWindow.call());
    if (windows === undefined) {
      return group === windowTabs.groupOnScreen;
    }
    return windows.some(
      (window) => window.shown === group && window.outOfSight === undefined,
    );
  };
  /**
   * Opens a screen an agent asked for in a tab group it named, not the one
   * its chat is in: after the tab up on the side with the keyboard, up there
   * unless a window shows the group (`isGroupOnScreen`), where it waits
   * behind, or comes up all the same when asked to (`front`). The window
   * stays on the group it shows. A page main opens
   * (`agentPageInNamedGroup`).
   */
  const openInNamedGroup = async (
    group: string,
    target: Exclude<
      Extract<WindowTabRequest["action"], { kind: "open" }>["target"],
      { kind: "page" }
    >,
    { chat, front }: { chat: ChatId | undefined; front: boolean },
  ): Promise<ActAnswer> => {
    if (!windowTabs.allTabs.some((tab) => tab.group === group)) {
      return { error: `no tab group ${group} is open.` };
    }
    const layout = windowTabs.layoutOf(group);
    const after = layout.sides[layout.focused]?.up;
    const behind = !front && (await isGroupOnScreen(group));
    const href =
      target.kind === "app"
        ? tabHrefOfAppAddress(target.address)
        : await hrefOfNamedPath(target.path, chat);
    if (href === undefined) {
      return {
        error:
          target.kind === "app"
            ? noTabAt(target.address)
            : `nothing this window can show is at ${target.path}.`,
      };
    }
    const id = newScreenId();
    windowTabs.openIn(
      { group, href, id, kind: "screen" },
      { ...(after === undefined ? {} : { after }), group, select: !behind },
    );
    if (!behind) {
      markPutInViewByAgent(id);
    }
    return {
      behind,
      made: id,
      ...agentAnswerOf(id, agentPageOf({ group, href, id, kind: "screen" })),
    };
  };
  /**
   * The window's History as its list shows it, newest first: the tabs,
   * sides and groups this window closed, and those of the chat's groups
   * another open window's list has, by the closed list's ids, which a
   * reopen reaches in whichever window has them, and, unless only those are
   * asked for, the places visited, from the log.
   */
  const historyRows = async ({
    chat,
    closedOnly,
    limit,
  }: {
    chat: ChatId | undefined;
    closedOnly: boolean;
    limit: number;
  }): Promise<NonNullable<WindowTabAnswer["history"]>> => {
    const [, elsewhere] =
      chat === undefined
        ? [undefined, []]
        : await safe(rpcClient.window.closedElsewhere.call());
    const ofChat = chat === undefined ? () => false : chatsClosedTest(chat);
    const closed = [
      ...store.get(appTabsAtom).recentlyClosed,
      ...(elsewhere ?? []).filter(ofChat),
    ].flatMap((entry) => {
      const whole = closedTabGroupOf(entry);
      const tabs = closedTabsOf(entry);
      if (entry.closedAt === undefined || tabs.length === 0) {
        return [];
      }
      const kind =
        whole === undefined
          ? ("tab" as const)
          : closedSideOf(entry)
            ? ("side" as const)
            : ("group" as const);
      return [
        {
          at: entry.closedAt,
          ...closedText({
            kind,
            titles: tabs.map((tab) => tabTitle(tab, names)),
          }),
          id: entry.id,
          kind: (
            {
              group: "closedGroup",
              side: "closedSide",
              tab: "closedTab",
            } as const
          )[kind],
        },
      ];
    });
    const [, read] = closedOnly
      ? [undefined, undefined]
      : await safe(
          rpcClient.actions.list.call({ limit: Math.max(limit, 50), since: 0 }),
        );
    const isComplete = closedOnly || read?.next === null;
    // No close from before the oldest action read is listed.
    const { readFrom, visits } = historyVisits({
      actions: read?.actions ?? [],
      isComplete,
      trash: osConventions().trash,
    });
    return [...closed.filter(({ at }) => at >= readFrom), ...visits]
      .toSorted((a, b) => b.at - a.at)
      .slice(0, limit);
  };
  /**
   * Whether a close on another window's list is the chat's: a tab of it is
   * the chat's own or one its agent opened, or stood in a group that has
   * one of those in this window.
   */
  const chatsClosedTest = (chat: ChatId) => {
    const href = chatHref(chat);
    const isChats = (tab: WindowTab) =>
      (tab.kind === "screen" && tab.href === href) ||
      (tab.kind === "page" && tab.openedBy === chat);
    const groups = new Set(
      windowTabs.allTabs.flatMap((tab) =>
        isChats(tab) && tab.group !== undefined ? [tab.group] : [],
      ),
    );
    return (entry: { groupTab?: unknown; groupTabs?: unknown }) =>
      closedTabsOf(entry).some((tab) => isChats(tab) || groups.has(tab.group));
  };
  /**
   * Every open window's tab groups as a chat reads them, the one in front
   * first, its pinned groups before the rest as its sidebar has them, each
   * marked shown where its window shows it, with what its sidebar row and
   * its new tabs say; the chat's own tab marked in whichever group has it.
   */
  const windowsRead = async (
    chatTab: string | undefined,
  ): Promise<NonNullable<WindowTabAnswer["windows"]>> => {
    // The task each task's tab stands on, by the tab's id, for the rows
    // that say a task stopped.
    const taskTabs = new Map(
      windowTabs.allTabs.flatMap((tab) => {
        const named = tab.kind === "screen" ? tasksOfHref(tab.href) : undefined;
        return named?.chat === undefined
          ? []
          : [[tab.id, { chat: named.chat, task: named.task }] as const];
      }),
    );
    const [[, windows], [, pageMarks], tasks] = await Promise.all([
      safe(rpcClient.window.tabGroupsByWindow.call()),
      safe(rpcClient.browser.pageMarks.call()),
      readTasksOf(
        queryClient,
        [...taskTabs.values()].map(({ chat }) => chat),
      ),
    ]);
    /** A tab's marks, by the id the agent reads it by; a page's, by the page the tab draws. */
    const markOf = (id: string): PageMark | undefined => {
      const tab = tabNamed(windowTabs.allTabs, id);
      const page = tab && agentPageOfTab(windowTabs.allTabs, tab);
      const target = parseBrowserTargetId(
        page !== undefined && "id" in page ? page.id : id,
      );
      const using = pageMarks?.using.find((each) => each.targetId === target);
      const failed = pageMarks?.unreached.some((each) => each === target);
      const named = taskTabs.get(id);
      const task = named && tasks.get(named.task);
      const stopped = task !== undefined && isTaskStopped(task);
      return (target === null || (!using && !failed)) && !stopped
        ? undefined
        : {
            ...(failed ? { failed: true as const } : {}),
            ...(stopped ? { stopped: true as const } : {}),
            ...(using
              ? {
                  using: {
                    camera: using.camera,
                    microphone: using.microphone,
                    paused: using.paused,
                  },
                }
              : {}),
          };
    };
    const listedHere = store.get(windowTabGroupsAtom) ?? [];
    const byWindow = windows ?? [
      {
        groups: listedHere,
        isThisWindow: true,
        ...(windowTabs.groupOnScreen === undefined
          ? {}
          : { shown: windowTabs.groupOnScreen }),
      },
    ];
    const hasTabs = (group: string) =>
      windowTabs.allTabs.some((tab) => tab.group === group);
    const isPinned = (group: string) =>
      windowTabs.groupOwn[group]?.pinned === true;
    const pinnedFirst = (groups: readonly string[]) => [
      ...groups.filter(isPinned),
      ...groups.filter((group) => !isPinned(group)),
    ];
    const drafts = store.get(draftsAtom);
    const unsentIn = (group: string): Record<string, string> =>
      Object.fromEntries(
        windowTabs.allTabs.flatMap((tab) => {
          const id = tab.group === group ? draftOfTab(tab) : undefined;
          const draft = drafts.find((each) => each.id === id);
          const name = draft && draftName(draft);
          return name === undefined ? [] : [[tab.id, name]];
        }),
      );
    const heldIn = (group: string) => windowTabs.groupOwn[group]?.lead;
    // A group goes by the title its lead tab's file gives itself, as its row
    // in the sidebar does.
    const fileTitles = await readFileTabTitles(
      queryClient,
      [...listedHere, ...byWindow.flatMap((window) => window.groups)].map(
        (group) => {
          const sides = rowSidesOf(windowTabs.layoutOf(group));
          const lead = sides && leadTabOf(sides, heldIn(group));
          return lead?.kind === "page" ? undefined : lead?.href;
        },
      ),
    );
    const groupNames = { ...names, ...(fileTitles ? { fileTitles } : {}) };
    return byWindow.map((window) => {
      // This window's own list is read here, as fresh as it is.
      const listed = window.isThisWindow ? listedHere : window.groups;
      const shown = window.isThisWindow
        ? windowTabs.groupOnScreen
        : window.shown;
      const outOfSight = "outOfSight" in window ? window.outOfSight : undefined;
      return {
        ...(window.isThisWindow ? { isThisWindow: true } : {}),
        groups: pinnedFirst(listed.filter(hasTabs)).map((group) => {
          const { isShown: _shownHere, ...layout } = groupLayoutFor(
            { titleOf, windowTabs },
            group,
            chatTab,
          );
          const own = windowTabs.groupOwn[group];
          const unsent = unsentIn(group);
          const marks = Object.fromEntries(
            layout.sides
              .flatMap((side) => side.tabs)
              .flatMap(({ id }) => {
                const mark = markOf(id);
                return mark === undefined ? [] : [[id, mark]];
              }),
          );
          return {
            ...layout,
            ...(Object.keys(marks).length === 0 ? {} : { marks }),
            ...(own?.name === undefined ? {} : { name: own.name }),
            title:
              groupTitleOf(
                windowTabs.layoutOf(group),
                heldIn(group),
                groupNames,
              ) ?? "",
            ...(group === shown ? {} : { isShown: false }),
            ...(group === shown && outOfSight !== undefined
              ? { outOfSight }
              : {}),
            ...(Object.keys(unsent).length === 0 ? {} : { drafts: unsent }),
            ...(own?.pinned ? { pinned: true } : {}),
            ...(own?.project === undefined ? {} : { project: own.project }),
            ...(own?.shownAt === undefined ? {} : { shownAt: own.shownAt }),
          };
        }),
      };
    });
  };
  /**
   * A group this window reads, saying why it is out of sight where this
   * window shows it and is minimized or hidden, as its row in the windows
   * read says (`windowsRead`).
   */
  const withOutOfSight = (
    read: LayoutRead,
    windows: Awaited<ReturnType<typeof windowsRead>>,
  ): LayoutRead => {
    const outOfSight = windows
      .find((window) => window.isThisWindow === true)
      ?.groups.find(
        (each) => each.group.id === read.layout.group.id,
      )?.outOfSight;
    return outOfSight === undefined || read.layout.isShown === false
      ? read
      : { ...read, layout: { ...read.layout, outOfSight } };
  };
  /**
   * The page an agent drives in a tab, by the page's id: a page tab's own,
   * or, for a tab standing on a page's file, the page its viewer draws,
   * opened now when the tab has none yet (one opened behind and never
   * drawn). Nothing for any other screen.
   */
  const agentPageOf = (tab: WindowTab): string | undefined => {
    const page = agentPageOfTab(windowTabs.allTabs, tab);
    return page === undefined || "id" in page
      ? page?.id
      : browser?.openOrFocus(page.open.url, { drawnIn: page.open.drawnIn });
  };

  /** The tab an agent names by its id (`tabNamed`), which every action takes. */
  const namedTab = (id: string): undefined | WindowTab =>
    tabNamed(windowTabs.allTabs, id);

  /**
   * The first of these tabs that is the one the person is working in, in a
   * group on screen (`isWorkedInTab`, `isGroupOnScreen`), which an
   * agent's step, page shown in place or move out of its group leaves as it
   * is unless asked to (`anyway`). A file's page is its file tab.
   */
  const workedInOf = async (
    tabs: readonly WindowTab[],
    chat: ChatId | undefined,
  ): Promise<undefined | WindowTab> => {
    for (const named of tabs) {
      const tab = groupTabOf(named.id) ?? named;
      if (
        tab.group !== undefined &&
        isWorkedInTab(windowTabs.layoutOf(tab.group), tab, {
          chat,
          personPressed: (each) =>
            pagesOfTab(each, pagesDrawnIn(windowTabs.allTabs)).some(
              wasPagePressed,
            ),
        }) &&
        (await isGroupOnScreen(tab.group))
      ) {
        return tab;
      }
    }
    return undefined;
  };

  /**
   * The first of these tabs in a group this window does not list: one
   * another window shows, which only that window closes or moves tabs out of,
   * so an agent here never leaves it empty.
   */
  const tabOfOtherWindow = (
    tabs: readonly WindowTab[],
  ): undefined | (WindowTab & { group: string }) => {
    const listed = store.get(windowTabGroupsAtom) ?? [];
    return tabs.find(
      (tab): tab is WindowTab & { group: string } =>
        tab.group !== undefined && !listed.includes(tab.group),
    );
  };

  /**
   * The chat's tab main names (`askedChatTab`) for a tab of its group, which
   * a tab behind it is moved across from (`moveAcrossFromChat`). None for a
   * tab of another group, or of a group another window shows.
   */
  const chatTabBeside = (
    request: Pick<WindowTabRequest, "chatTab">,
    tab: WindowTab,
  ) => {
    const chatTab = askedChatTab(request);
    return chatTab === undefined ||
      tab.group !== chatTab.group ||
      tabOfOtherWindow([tab]) !== undefined
      ? undefined
      : chatTab;
  };

  /**
   * Moves a tab behind the chat's tab main names (`chatTabBeside`), on the
   * chat's own side, across from it (`sideAcrossFromChat`), where it comes up
   * without covering the chat; with `onlyAlone`, only in a group of one side.
   * Any other tab, or one in a group another window shows, stays where it is.
   */
  const moveAcrossFromChat = (
    request: Pick<WindowTabRequest, "chatTab">,
    tab: WindowTab,
    { onlyAlone }: { onlyAlone: boolean },
  ) => {
    const chatTab = chatTabBeside(request, tab);
    if (chatTab === undefined) {
      return;
    }
    const layout = windowTabs.layoutOf(chatTab.group);
    const side = sideAcrossFromChat(layout, chatTab.id, tab.id);
    if (side === undefined || (onlyAlone && layout.sides.length !== 1)) {
      return;
    }
    moveTabs([tab.id], chatTab.group, { side });
  };

  /**
   * What an answer names a tab by, from the tab's own id as the window has
   * it now: the id agents know it by, and the page an agent drives in it,
   * by the page's id, where it has one.
   */
  const agentAnswerOf = (
    id: string,
    page: string | undefined,
  ): Pick<WindowTabAnswer, "tabId" | "targetId"> => {
    const tab = store.get(windowTabsAtom).tabs.find((entry) => entry.id === id);
    return {
      tabId: tab === undefined ? id : tab.id,
      ...(page === undefined ? {} : { targetId: page }),
    };
  };

  /**
   * Moves tabs where an agent asked: into a group, onto a side, or beside a
   * tab. A move onto a side that would leave nothing on the other is refused
   * rather than joining the two, so each split asked for is one. A group
   * some window shows (`isOnScreen`) keeps its keyboard where it is.
   */
  const moveAsked = (
    {
      group,
      place,
      side,
    }: Pick<
      Extract<WindowTabRequest["action"], { kind: "moveTabs" }>,
      "group" | "place" | "side"
    >,
    moving: readonly WindowTab[],
    { isOnScreen }: { isOnScreen: boolean | undefined },
  ): Omit<WindowTabAnswer, "requestId"> => {
    const ids = [...new Set(moving.map((tab) => tab.id))];
    const anchor = place && namedTab(place.anchor);
    if (place && anchor?.group === undefined) {
      return { error: `no tab ${place.anchor} is open.` };
    }
    if (anchor !== undefined && ids.includes(anchor.id)) {
      return {
        error: `${anchor.id} is one of the tabs to move; name another to put them beside.`,
      };
    }
    if (group !== undefined && anchor !== undefined && anchor.group !== group) {
      return {
        error: `tab ${anchor.id} is not in the tab group ${group}.`,
      };
    }
    const into =
      group ??
      anchor?.group ??
      (moving.every((tab) => tab.group === moving[0]?.group)
        ? moving[0]?.group
        : undefined);
    if (into === undefined) {
      return {
        error:
          "those tabs are in different tab groups; name the group to put them in.",
      };
    }
    if (!windowTabs.allTabs.some((tab) => tab.group === into)) {
      return { error: `no tab group ${into} is open.` };
    }
    if (place && anchor) {
      moveTabs(ids, into, {
        place: { anchor: anchor.id, where: place.where },
      });
      return {};
    }
    if (side === undefined) {
      moveTabs(ids, into, isOnScreen === undefined ? {} : { isOnScreen });
      return {};
    }
    const at = side === "left" ? 0 : 1;
    const layout = windowTabs.layoutOf(into);
    // In a group of one side, every tab that stays is the other side.
    const staying = layout.sides.flatMap(({ tabs }, index) =>
      layout.sides.length === 2 && index === at
        ? []
        : tabs.filter((tab) => !ids.includes(tab.id)),
    );
    if (staying.length === 0) {
      return {
        error:
          "that leaves no tab on the other side, so there is nothing to put them beside.",
      };
    }
    moveTabs(ids, into, { side: at });
    return {};
  };

  /** The tab up on a side, as an agent reads it, and where a folder's view starts. */
  const tabUp = (tabId: string) => {
    const up = windowTabs.allTabs.find((each) => each.id === tabId);
    if (up === undefined) {
      return undefined;
    }
    const tab = describedTab({ titleOf, windowTabs }, up);
    const root =
      up.kind === "screen" ? computerTabOf(up.href)?.root : undefined;
    return { ...(root === undefined ? {} : { root }), tab };
  };

  /**
   * Does what an agent asked of the tabs that main leaves to the window it
   * names (`answerAgentTabAsk`), and says what came of it: the tab it made
   * or acted on, or why it did nothing. A tab is any tab of the window's, by
   * its id. What it opens lands beside the chat's tab main names
   * (`agentPlaceOf`), as a click in the chat does; a list is of that tab's
   * group unless another is named.
   */
  const act = async (request: WindowTabRequest): Promise<ActAnswer> => {
    const { action, chatId: chat } = request;
    if (isAnsweredInMain(action)) {
      return { error: NOT_THE_WINDOWS };
    }
    if (action.kind === "open") {
      const { target } = action;
      if (target.kind === "page") {
        return { error: NOT_THE_WINDOWS };
      }
      if (action.group !== undefined) {
        if (action.group !== askedChatTab(request)?.group) {
          return openInNamedGroup(action.group, target, {
            chat,
            front: action.front === true,
          });
        }
      }
      // Only beside the chat's tab, in its group: never a group of its own.
      const place = agentPlaceOf(request);
      if ("error" in place) {
        return { error: place.error };
      }
      const href =
        target.kind === "app"
          ? tabHrefOfAppAddress(target.address)
          : await hrefOfNamedPath(target.path, chat);
      if (href === undefined) {
        return {
          error:
            target.kind === "app"
              ? noTabAt(target.address)
              : `nothing this window can show is at ${target.path}.`,
        };
      }
      const isOnScreen = await isGroupOnScreen(place.group);
      const opened = windowTabs.openAgentScreenBeside(href, {
        agent: agentOpenOf(action),
        chatTab: place.after,
        isOnScreen,
        openedBy: chat,
      });
      if (opened === undefined) {
        return { error: "the window did not open a tab." };
      }
      if ("unopened" in opened) {
        return opened;
      }
      if (opened.front) {
        markPutInViewByAgent(opened.id);
      }
      // A page's file has its page opened at once, for an agent to drive
      // as it drives any page tab.
      return {
        behind: !opened.front,
        made: opened.id,
        ...agentAnswerOf(
          opened.id,
          agentPageOf({ href, id: opened.id, kind: "screen" }),
        ),
      };
    }
    if (action.kind === "handOver") {
      // Only beside a chat's tab in this window; a chat open nowhere here
      // gets nothing.
      const place = agentPlaceOf(request);
      if (chat === undefined || "error" in place) {
        return { error: "the chat has no tab here." };
      }
      const href = await hrefOfNamedPath(action.path, chat);
      const isOnScreen = await isGroupOnScreen(place.group);
      const opened =
        href === undefined
          ? undefined
          : windowTabs.handOverBeside(href, {
              chatTab: place.after,
              isOnScreen,
              openedBy: chat,
            });
      if (opened === undefined) {
        return { error: "the window did not open a tab." };
      }
      if ("unopened" in opened) {
        return opened;
      }
      if (opened.front) {
        markPutInViewByAgent(opened.id);
      }
      return { behind: !opened.front, ...agentAnswerOf(opened.id, undefined) };
    }
    if (action.kind === "groupTabs" || action.kind === "moveTabs") {
      // Read before the tabs are, which another change may close meanwhile.
      const isOnScreen =
        action.kind === "moveTabs" && action.group !== undefined
          ? await isGroupOnScreen(action.group)
          : undefined;
      const missing = action.tabIds.filter(
        (id) => namedTab(id)?.group === undefined,
      );
      if (missing.length > 0) {
        return { error: `no tab ${missing.join(", ")} is open.` };
      }
      const moving = action.tabIds.flatMap((id) => namedTab(id) ?? []);
      const elsewhere = tabOfOtherWindow(moving);
      if (elsewhere !== undefined) {
        return {
          error: `tab ${elsewhere.id} is in the tab group ${elsewhere.group}, which is open in another window; it moves only from its own window.`,
        };
      }
      if (action.anyway !== true) {
        const into =
          action.kind === "moveTabs"
            ? (action.group ??
              (action.place && namedTab(action.place.anchor)?.group))
            : undefined;
        const working = await workedInOf(
          action.kind === "groupTabs"
            ? moving
            : moving.filter((tab) => into !== undefined && tab.group !== into),
          chat,
        );
        if (working !== undefined) {
          return { workedIn: working.id };
        }
      }
      if (action.kind === "groupTabs") {
        return { group: groupTabs(moving.map(({ id }) => id)) };
      }
      return moveAsked(action, moving, { isOnScreen });
    }
    if (action.kind === "newWindow") {
      if (action.group !== undefined) {
        return newWindow({ group: action.group });
      }
      const moving = action.tabIds.map(namedTab);
      const missing = action.tabIds.filter(
        (_id, at) => moving[at]?.group === undefined,
      );
      return missing.length > 0
        ? { error: `no tab ${missing.join(", ")} is open.` }
        : newWindow({
            tabs: [...new Set(moving.flatMap((tab) => tab?.id ?? []))],
          });
    }
    if (action.kind === "placeGroup") {
      const { anchor, group, where } = action;
      const listed = store.get(windowTabGroupsAtom) ?? [];
      const elsewhere = [group, anchor].find((each) => !listed.includes(each));
      if (elsewhere !== undefined) {
        return {
          error: `the tab group ${elsewhere} is not in the sidebar of the window you work in, so it can’t be placed from here.`,
        };
      }
      if (group === anchor) {
        return { error: "a tab group is placed beside another one." };
      }
      const own = windowTabs.groupOwn[group];
      const there = windowTabs.groupOwn[anchor];
      if ((own?.pinned === true) !== (there?.pinned === true)) {
        return {
          error: `one of ${group} and ${anchor} is pinned and the other is not, and the sidebar lists pinned groups apart; pin or unpin one first.`,
        };
      }
      if (own?.project !== there?.project) {
        return {
          error: `${group} and ${anchor} are in different projects, which the sidebar lists apart.`,
        };
      }
      store.set(
        windowTabGroupsAtom,
        tabGroupListCommand("listGroup", {
          group,
          place: { [where]: anchor },
        }),
      );
      return {};
    }
    if (action.kind === "look") {
      return (await windowDraws())
        ? { look: readWindowLook(tabUp) }
        : { error: "the window is not on screen, so there is nothing to see." };
    }
    if (action.kind === "history") {
      return {
        history: await historyRows({ ...action, chat: request.chatId }),
      };
    }
    if (action.kind === "reopenClosed") {
      const entry = store
        .get(appTabsAtom)
        .recentlyClosed.find((each) => each.id === action.entry);
      if (!entry) {
        return {
          error: `nothing in History is ${action.entry}; \`instrument window history --closed\` lists what can come back.`,
        };
      }
      const group =
        closedSideOf(entry)?.group ?? closedGroupTabOf(entry)?.group;
      const isOpenStill =
        group !== undefined &&
        windowTabs.allTabs.some((tab) => tab.group === group);
      reopenClosed(
        entry.id,
        action.isPersonsTurn === true
          ? {}
          : {
              byAgent: true,
              ...(group === undefined
                ? {}
                : { isOnScreen: await isGroupOnScreen(group) }),
            },
      );
      return isOpenStill ? { group } : {};
    }
    if (action.kind === "list") {
      const own = askedChatTab(request);
      const group = action.group ?? own?.group;
      const windows = await windowsRead(own?.id);
      // A tab on a page's file is listed with its page, by the tab's own
      // id and the page's id it is driven by, so the tab an agent
      // drives is the one the person sees.
      const pagesOf = (
        isWanted: (entry: (typeof windowTabs.allTabs)[number]) => boolean,
      ) =>
        windowTabs.allTabs.flatMap((entry) => {
          if (!isWanted(entry)) {
            return [];
          }
          const pageId = agentPageOf(entry);
          const page = windowTabs.allTabs.find(
            (each) => visitIdOf(each) === pageId,
          );
          const file = pageFileOfTab(entry);
          return pageId === undefined
            ? []
            : [
                {
                  id: entry.id,
                  targetId: pageId,
                  title: (page?.kind === "page" && page.title) || "",
                  url:
                    (page?.kind === "page" && page.url) ||
                    (file === undefined ? "about:blank" : fileUrlOf(file)),
                },
              ];
        });
      if (group === undefined) {
        return {
          windows,
          ...(request.chatId === undefined
            ? {}
            : {
                opened: pagesOf(
                  (entry) =>
                    entry.group !== undefined &&
                    entry.openedBy === request.chatId,
                ),
              }),
        };
      }
      return {
        windows,
        pages: pagesOf((entry) => entry.group === group),
        read: withOutOfSight(
          groupReadOf(
            { titleOf, windowTabs },
            group,
            own?.group === group ? own.id : undefined,
          ),
          windows,
        ),
      };
    }
    const tab = namedTab(action.tabId);
    if (!tab) {
      return { error: `no tab ${action.tabId} is open.` };
    }
    switch (action.kind) {
      case "replace": {
        if (isChatTab(tab)) {
          return {
            error: `tab ${tab.id} is a chat, which stays as it is; open the page in a tab of its own.`,
          };
        }
        const working =
          action.anyway === true ? undefined : await workedInOf([tab], chat);
        if (working !== undefined) {
          return { workedIn: working.id };
        }
        const { target } = action;
        if (target.kind === "page") {
          if (target.url === undefined) {
            return { error: "replace needs an address or a path." };
          }
          if (tab.kind === "page") {
            browser?.navigateTab(tab.id, target.url);
            return agentAnswerOf(tab.id, visitIdOf(tab));
          }
          const page = browser?.pageInPlaceOf(tab, target.url);
          return page === undefined
            ? {}
            : { made: tab.id, ...agentAnswerOf(tab.id, page) };
        }
        const href =
          target.kind === "app"
            ? tabHrefOfAppAddress(target.address)
            : await hrefOfNamedPath(target.path, chat);
        if (href === undefined) {
          return {
            error:
              target.kind === "app"
                ? noTabAt(target.address)
                : `nothing this window can show is at ${target.path}.`,
          };
        }
        const next = visitInTab(tab, {
          href,
          kind: "screen",
          visitId: newScreenId(),
        });
        windowTabs.replace(tab.id, next);
        markPutInViewByAgent(next.id);
        return {
          made: next.id,
          tabId: next.id,
          ...withTarget(agentPageOf(next)),
        };
      }
      case "read": {
        const pageId = agentPageOf(tab);
        const named = tab.id;
        if (pageId === undefined) {
          return {
            error: notAPageToRead(describedTab({ titleOf, windowTabs }, tab)),
          };
        }
        const text = await browser?.readPageText(pageId);
        return text === undefined
          ? {
              error: `tab ${named} has no page loaded to read; \`instrument window show ${named}\` loads it.`,
            }
          : { tabId: named, targetId: pageId, text };
      }
      case "restore": {
        const pageId = agentPageOf(tab);
        return pageId !== undefined && browser?.restore(pageId)
          ? { tabId: tab.id, targetId: pageId }
          : { error: `tab ${action.tabId} is not a page.` };
      }
      case "bringAcross": {
        const shown = groupTabOf(tab.id);
        if (shown !== undefined) {
          moveAcrossFromChat(request, shown, { onlyAlone: true });
        }
        return { tabId: tab.id };
      }
      case "show": {
        // Up on its side of its group, never switching the window to that
        // group: a background chat would take the screen from the person.
        // A tab behind the chat comes up across from it, never over it.
        const behind = groupTabOf(tab.id);
        // Nor over the tab the person is working in, in a group on screen,
        // unless asked to.
        if (
          behind?.group !== undefined &&
          action.front !== true &&
          (await isGroupOnScreen(behind.group)) &&
          comesUpOverWorkedIn(windowTabs.layoutOf(behind.group), behind.id, {
            chatTab: chatTabBeside(request, behind)?.id,
          })
        ) {
          return { tabId: tab.id, unshown: true };
        }
        if (behind !== undefined) {
          moveAcrossFromChat(request, behind, { onlyAlone: false });
        }
        const shown = raiseTabWhereItIs(tab.id);
        if (shown.error !== undefined) {
          return shown;
        }
        markPutInViewByAgent(tab.id);
        return { tabId: tab.id };
      }
      case "step": {
        const working =
          action.anyway === true ? undefined : await workedInOf([tab], chat);
        if (working !== undefined) {
          return { workedIn: working.id };
        }
        const stepped = stepTabNow(windowTabs, tab, action.direction);
        if (stepped !== undefined) {
          markPutInViewByAgent(stepped.tab.id);
          return {
            stepped: stepped.layer === "guest" ? "page" : "tab",
            tabId: stepped.tab.id,
          };
        }
        const opener =
          action.direction === "back"
            ? windowTabs.backToOpenerOf(tab.id)
            : undefined;
        return {
          error: opener
            ? `tab ${tab.id} is at its start; a link in tab ${opener.id} opened it, and closing it (\`instrument window close ${tab.id}\`) returns there.`
            : `tab ${tab.id} has nothing to go ${action.direction} to.`,
        };
      }
    }
  };

  /**
   * Does what an agent asked (`act`), marking a tab it made as its chat's:
   * one it opened or adopted, and one that took another's place.
   */
  const actOnTab = async (
    request: WindowTabRequest,
  ): Promise<Omit<WindowTabAnswer, "requestId">> => {
    const { made, ...answer } = await act(request);
    if (made !== undefined && request.chatId !== undefined) {
      windowTabs.markOpenedBy(made, request.chatId);
    }
    return answer;
  };

  /**
   * The tab a page is shown as. A page drawn inside a file tab is that tab:
   * its own group is the tab's alone and draws one page, so a tab opened
   * into it would take the file's place unseen by the tab's row, and showing
   * it would show no group. Quick Look's page has no tab and is none.
   */
  const tabOfPage = (targetId: string) => {
    const page = windowTabs.allTabs.find(
      (tab) => tab.kind === "page" && visitIdOf(tab) === targetId,
    );
    if (page?.drawnIn === undefined) {
      return page;
    }
    const owner = ownerOfDrawnPage(page);
    return owner === undefined
      ? undefined
      : windowTabs.allTabs.find((tab) => tab.id === owner);
  };

  /**
   * A tab a page asked for (a `target=_blank` link, a sign-in button, a
   * middle-, Cmd- or Shift-click, the page's menu) opens right after the page
   * that asked, on its side of its group, so a sign-in started there stays
   * there. Only the page menu's Open Link in New Tab Group or New Window
   * makes a group.
   */
  const openFromPage = ({
    asBookmark = false,
    background,
    byAgent = false,
    here = false,
    into,
    isLoaded = false,
    tabId,
    targetId,
    url,
  }: {
    asBookmark?: boolean;
    background: boolean;
    byAgent?: boolean;
    here?: boolean;
    into?: "group" | "split" | "window";
    isLoaded?: boolean;
    newWindow?: boolean;
    tabId?: StoreId.Tab;
    targetId: string;
    url: string;
  }) => {
    // A popup from an agent's page with no tab, kept in no group, opens
    // behind its chat's tab.
    const opener = tabOfPage(targetId);
    const asking =
      byAgent && opener?.group === undefined && opener?.openedBy !== undefined
        ? windowTabs.chatTab(opener.openedBy)
        : opener;
    // An address the app opens itself, as a bookmark of it opens: in a tab
    // of its own for an extension, and where a page's menu picked for a
    // link into the app, its Open Link in the page's own tab.
    if (asBookmark) {
      openAddressBy(
        url,
        here
          ? { from: { kind: "app" } }
          : into
            ? {
                gesture: gestureOfMenuPlace(into),
                ...(asking === undefined
                  ? {}
                  : { from: { kind: "tab", tab: asking.id } }),
              }
            : askedOfBookmark({
                gesture: background ? "background" : "newTab",
                ...(asking === undefined
                  ? {}
                  : { from: { kind: "tab", tab: asking.id } }),
              }),
        { openPage, openScreen },
      );
      return;
    }
    // A place the page's menu picked, the split across from the page's tab.
    if (into) {
      openPage(url, {
        gesture: gestureOfMenuPlace(into),
        ...(asking === undefined
          ? {}
          : { from: { kind: "tab", tab: asking.id } }),
      });
      return;
    }
    // A tab the workspace names to the session that worked in the page
    // opens under that id: a popup, whose page is open already, or a tab an
    // extension asked for. An agent's popup never makes a group: from a page
    // with no tab it opens behind its chat's tab, else nothing.
    const popup = {
      ...(tabId === undefined ? {} : { id: tabId }),
      ...(isLoaded ? { isLoaded } : {}),
    };
    const isAgent = byAgent;
    const place = pageOpenPlaceOf(asking, { isAgent });
    if (place.kind === "free") {
      if (tabId === undefined) {
        openPage(url, { gesture: background ? "background" : "newTab" });
      } else {
        browser?.open(url, { behind: background, newTab: true, ...popup });
      }
      return;
    }
    if (place.kind === "none") {
      return;
    }
    // An agent's own popup is linked to nothing (`Opening`).
    const from = isAgent
      ? {}
      : { from: { reason: "link" as const, tab: place.after } };
    if (background) {
      browser?.openBehind(url, {
        after: place.after,
        ...from,
        group: place.group,
        isPersons: !isAgent,
        ...popup,
        ...(asking?.openedBy === undefined
          ? {}
          : { openedBy: asking.openedBy }),
      });
    } else {
      // An agent's page waiting behind its chat opens its popup across
      // from the chat, so a sign-in it starts never covers the chat.
      const across = isAgent ? popupSideAcross(place) : undefined;
      browser?.open(url, {
        ...(across === undefined ? { after: place.after } : { side: across }),
        ...from,
        group: place.group,
        isPersons: !isAgent,
        ...popup,
      });
    }
  };

  /**
   * The side across from the chat up on an agent's page's side
   * (`sideAcrossFromChat`), for a popup of that page while it waits behind
   * the chat; undefined while the page is anywhere else.
   */
  const popupSideAcross = ({
    after,
    group,
  }: {
    after: string;
    group: string;
  }): 0 | 1 | undefined => {
    const layout = windowTabs.layoutOf(group);
    const side = sideIndexOf(layout, after);
    const up = side === undefined ? undefined : layout.sides[side]?.up;
    const upTab = windowTabs.allTabs.find((tab) => tab.id === up);
    return upTab !== undefined && pageTypeOf(upTab) === "chat"
      ? sideAcrossFromChat(layout, upTab.id, after)
      : undefined;
  };

  /** A page main is about to ask whether to leave for, up in its window so the person sees the question. */
  const showPage = (targetId: string) => {
    const tab = tabOfPage(targetId);
    if (!tab) {
      return;
    }
    windowTabs.select(tab.id);
    if (tab.group !== undefined) {
      showGroup(tab.group);
    }
  };

  // Each listener calls the latest of these, though it starts listening once.
  const latest = useSteadyCallbacks({
    actOnTab,
    openFromPage,
    pageBecameDownload: windowTabs.pageBecameDownload,
    popupClosed: windowTabs.popupClosed,
    showLinked,
    showPage,
  });
  useEffect(() => {
    setLinkedShower(latest.showLinked);
    return () => {
      setLinkedShower(undefined);
    };
  }, [latest]);
  useEffect(() => {
    const controller = new AbortController();
    // A row of a link in text being edited, picked from the window's native menu.
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.window.events.openMenuLink.call(undefined, { signal }),
      onEach: openMenuLink,
    });
    // A link a person asked a page's menu to keep, in the bookmark editor.
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.bookmarkLink.call(undefined, { signal }),
      onEach: openAddBookmark,
    });
    // A link a person asked a page for in a tab of its own.
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.openInNewTab.call(undefined, { signal }),
      onEach: latest.openFromPage,
    });
    // A popup that closed itself takes its tab with it.
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.popupClosed.call(undefined, { signal }),
      onEach: ({ openerId, targetId }) => {
        latest.popupClosed(targetId, openerId);
      },
    });
    // A page about to ask whether to leave, as a close reaches it.
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.showPage.call(undefined, { signal }),
      onEach: ({ targetId }) => {
        latest.showPage(targetId);
      },
    });
    // A page whose first navigation became a download, left with nothing to show.
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.pageBecameDownload.call(undefined, {
          signal,
        }),
      onEach: ({ targetId }) => {
        latest.pageBecameDownload(targetId);
      },
    });
    return () => {
      controller.abort();
    };
  }, [latest]);
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const controller = new AbortController();
    const answerAsk = async (request: WindowTabRequest) => {
      const answer = await latest.actOnTab(request).catch((error: unknown) => {
        captureException(error);
        return { error: "the window could not do that." };
      });
      // The answer goes back to the command that asked, so the
      // conversation can hand a tab to a task, or say what went wrong,
      // without waiting for the next message's note.
      void rpcClient.workspace.window.tabDone.call({
        requestId: request.requestId,
        ...answer,
      });
    };
    void keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.workspace.window.events.tab.call(undefined, { signal }),
      onEach: async (request) => {
        await Promise.race([answerAsk(request), sleep(ASK_HOLD_MS)]);
      },
    });
    return () => {
      controller.abort();
    };
  }, [isOpen, latest]);
  // Steady, so what they are handed to (the command menu, every screen's
  // window context) is not drawn again each time the window is.
  return useSteadyCallbacks({
    openAll,
    openNamedPath,
    openPage,
    openTabs: (targets: readonly OpenTabsTarget[], ask: OpenAsk = {}) => {
      void openTabsBesideChat(targets, ask);
    },
    openScreen: (href: string, options?: OpenAsk) => {
      openScreen(href, reuseBlankOf(options ?? {}, placing));
    },
  });
}

/**
 * The window's answer to an agent's ask, with the tab it made, by the tab's
 * own id, for the ask's chat to be marked as having opened it: one opened or
 * adopted, or one that took another's place.
 */
type ActAnswer = Omit<WindowTabAnswer, "requestId"> & { made?: string };

/**
 * The asks main answers itself and never names a window for
 * (`answerAgentTabAsk`), with a page opened: what the window says should one
 * reach it.
 */
const ANSWERED_IN_MAIN = [
  "addBookmark",
  "adopt",
  "bookmarks",
  "changeBookmarks",
  "close",
  "closeGroup",
  "follow",
  "joinSides",
  "nameGroup",
  "pinGroup",
  "setGroupProject",
] as const;

function isAnsweredInMain(
  action: WindowTabRequest["action"],
): action is Extract<
  WindowTabRequest["action"],
  { kind: (typeof ANSWERED_IN_MAIN)[number] }
> {
  return ANSWERED_IN_MAIN.some((kind) => kind === action.kind);
}

const NOT_THE_WINDOWS = "the window does not answer that.";

/** An answer's page an agent drives, by the page's id, where there is one. */
function withTarget(page: string | undefined) {
  return page === undefined ? {} : { targetId: page };
}

/**
 * How one kind of open (`Opening`) is put at each place `placementOf`
 * names (`openAt` in `useOpeners`); each answers the tab it landed in where
 * it knows it. `newPage` is a page's alone, `focus` and `windowNavigate` a
 * screen's.
 */
interface Opener {
  after: (place: AskedPlace, up: boolean) => string | undefined;
  beside: (ask: {
    chatTab: string;
    gesture: ReturnType<typeof gestureOf>;
    replaces?: string;
  }) => undefined | { id: string };
  focus?: () => void;
  menu: (picked: {
    after?: string;
    group: string;
    side?: 0 | 1;
  }) => string | undefined;
  navigateUp: () => string | undefined;
  newGroup: () => string | undefined;
  newPage?: (replacesUp: boolean) => string | undefined;
  newTab: (behind: boolean) => string | undefined;
  otherGroup: (group: string, up: boolean) => string | undefined;
  ownTab: () => string | undefined;
  windowNavigate?: () => void;
}

/**
 * What a new tab right after the tab up is told of where it was asked
 * from: the end of a side for a bookmark's, the side of the tab it was
 * asked from where it names one, else the tab it was asked from, which it
 * is linked to.
 */
function newTabAskOf(ask: OpenAsk): { atEnd?: true; from?: string } {
  if (ask.from?.kind === "bookmark") {
    const { tab } = ask.from;
    return { atEnd: true, ...(tab === undefined ? {} : { from: tab }) };
  }
  const tab = fromTabOf(ask);
  return tab === undefined ? {} : { from: tab };
}

/** Says a chat's address named none of the chats here. */
function sayNoChat() {
  toast("No chat at that address", {
    description: "It may have been deleted, or the link is not for this chat.",
  });
}
