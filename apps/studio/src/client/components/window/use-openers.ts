import { ownerOfDrawnPage } from "@/shared/kept-state";
import { openAddressBy } from "@/client/bookmarks/open-address";
import { targetOfAddress } from "@/shared/bookmark-address";
import { openAddBookmark } from "@/client/atoms/add-bookmark-modal";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { takeKeyboardOnArrival } from "@/client/lib/page-keyboard";
import { keepListening } from "@/client/lib/keep-listening";
import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import {
  type ChatId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { type SidebarPlace } from "@/shared/tabs";
import { safe } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import { useEffect, useEffectEvent, useRef } from "react";
import { toast } from "@/client/lib/toast";

import {
  findChatOfSession,
  findMemoryFile,
  findNamedPath,
} from "./find-address";
import { type useAppTabs } from "./use-app-tabs";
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
  type ClickOpens,
  clickPlaceOf,
  isAcross,
  pageTypeOf,
  pickKeepsTab,
  sideAcrossFromChat,
} from "@/shared/window/beside-chat";
import { bringForwardShowing } from "./built-in-pages";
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
import { firstVisitOf, visitIdOf } from "@/shared/window/tab-history";
import { taskHref, tasksOfHref } from "./tab-location";
import {
  isFreshTab,
  isSplit,
  tabNamed,
  sideIndexOf,
} from "@/shared/window/tab-model";
import {
  chatHref,
  chatOfHref,
  chatOfHrefPrefix,
  chatOfSessionPrefix,
  chatSessionOfHref,
  matchScreen,
  showsSame,
} from "@/shared/window/window-href";
import { flashTabOnceDrawn } from "./tab-strip";
import { type useWindowTabs, windowTabsAtom } from "./window-tabs";
import { pageOpenPlaceOf } from "@/shared/window/agent-opens";
import { type WindowTab } from "@/shared/window/window-tab";
import { type ScreenNames } from "./screen-presentation";
import { openLinkAddress, setLinkedShower } from "./open-link-address";

/**
 * What the conversation asks to open, as it asks: a page as a tab, a path
 * of the user's as the tab that shows it. The openers are read at the moment
 * of each ask, since they close over the tabs as they are then.
 */
export function useOpeners({
  appTabs,
  browser,
  closedEntryOf,
  isOpen,
  names,
  newGroup,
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
    options?: { isShownHere?: boolean; place?: SidebarPlace },
  ) => string;
  /** Opens a chat as a new tab group of its own (`useTabGroupActions().openChat`). */
  openChat: (chat: ChatId) => void;
  /** Brings one entry of this window's closed list back, as Shift+Cmd+T does. */
  reopenClosed: (entry: string) => void;
  /** Brings a tab group up, here or in the window that has it open, or moves it to a window of its own. */
  showGroup: (
    group: string,
    options?: { at?: readonly string[]; newWindow?: boolean },
  ) => void;
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const queryClient = useQueryClient();
  const store = useStore();
  const { active } = windowTabs;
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
        source === undefined || windowTabs.groupOwn[source]?.pinned
          ? {}
          : { place: { after: source } },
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
  /** Brings a group on screen at a tab shown into it from outside it. */
  const bringUp = (group: string, id: string | undefined) => {
    if (group !== windowTabs.groupOnScreen) {
      showGroup(group, id === undefined ? {} : { at: [id] });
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
          windowTabs.arriveAt(id);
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
        const opened = opener.beside(besideAskOf(placement.place, asked));
        if (placement.bringUp) {
          bringUp(placement.place.group, opened?.id);
        }
        noteListOpened(placement.place, opened);
        return opened?.id;
      }
      case "after": {
        const id = opener.after(placement.place, placement.up);
        if (placement.bringUp) {
          bringUp(placement.place.group, id);
        }
        return id;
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
      void findChatOfSession(queryClient, session).then((chat) => {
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
      void findMemoryFile(screen.name).then((hostPath) => {
        if (hostPath === undefined) {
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
      let opened: string | undefined;
      if (!isShowing && beside.isBeside) {
        opened = windowTabs.openScreenBeside(at, {
          chatTab: beside.after,
          gesture: gestureOf(asked),
        })?.id;
      } else if (!isShowing) {
        opened = windowTabs.openOrFocusScreen(at, {
          after: beside.after,
          from: { reason: "link", tab: beside.after },
          group: beside.group,
          select: true,
        });
      }
      bringUp(beside.group, opened);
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
   * The address of the tab that shows a path a reply or the conversation
   * named (`findNamedPath`), read against its chat, or the chat in view where
   * it names none.
   */
  const hrefOfNamedPath = async (
    path: string,
    chat: ChatId | undefined,
    at?: FileAt,
  ): Promise<string | undefined> =>
    isOpen
      ? findNamedPath(path, {
          at,
          chat:
            chat ??
            (windowTabs.groupOnScreen === undefined
              ? undefined
              : windowTabs.chatUpIn(windowTabs.groupOnScreen)),
        })
      : undefined;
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
  const showWholeGroup = (
    group: string,
    at?: readonly string[],
  ): { error?: string } => {
    if (!windowTabs.allTabs.some((tab) => tab.group === group)) {
      return { error: `no tab group ${group} is open.` };
    }
    showGroup(group, { at });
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
    windowTabs.arriveAt(tab.id, { keepsKeyboard: true });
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
      return { ...showWholeGroup(tab.group, [tab.id]), shown: tab };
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
   * A link into the app an agent pressed on a page (`opensBehindForAgent`):
   * a tab of its own after `beside` in its group, behind whatever is up,
   * unless a tab of the group shows it. A chat there is none of opens nothing.
   */
  const openBehindForAgent = (url: string, beside: WindowTab | undefined) => {
    const target = targetOfAddress(url);
    if (target?.kind !== "screen" || beside?.group === undefined) {
      return;
    }
    const screen = matchScreen(target.href);
    const chats = queryClient.getQueryData(chatListOptions().queryKey);
    if (
      screen.kind === "chat" &&
      chats !== undefined &&
      !names.chatTitles.has(screen.chat)
    ) {
      return;
    }
    const href =
      screen.kind === "setting"
        ? settingsHrefOf({ setting: screen.name })
        : target.href;
    // Settings is one tab at any of its parts (`showsSame`), and a tab at
    // another part does not show what this link names.
    const pathOf = (address: string) => address.split("?")[0];
    const isShown = store
      .get(windowTabsAtom)
      .tabs.some(
        (tab) =>
          tab.kind === "screen" &&
          tab.group === beside.group &&
          pathOf(tab.href) === pathOf(href) &&
          showsSame(tab.href, href),
      );
    if (!isShown) {
      windowTabs.openScreenInNewTab(href, {
        behind: true,
        from: beside.id,
        group: beside.group,
      });
    }
  };

  /**
   * A tab a page asked for (a `target=_blank` link, a sign-in button, a
   * middle-, Cmd- or Shift-click, the page's menu) opens right after the page
   * that asked, on its side of its group, so a sign-in started there stays
   * there. Only the page menu's Open Link in New Tab Group or New Window
   * makes a group.
   */
  const openFromPage = ({
    after,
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
    after?: string;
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
    const asking = tabOfPage(targetId);
    // An address the app opens itself, as a bookmark of it opens: in a tab
    // of its own for an extension, and where a page's menu picked for a
    // link into the app, its Open Link in the page's own tab.
    if (asBookmark && byAgent) {
      openBehindForAgent(
        url,
        asking?.group === undefined
          ? windowTabs.allTabs.find((tab) => tab.id === after)
          : asking,
      );
      return;
    }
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
    // extension asked for. An agent's popup never makes a group.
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
    // An agent's own popup is no link the person followed (`Opening`).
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
    windowTabs.arriveAt(tab.id);
    if (tab.group !== undefined) {
      showGroup(tab.group, { at: [tab.id] });
    }
  };

  // Each listener calls the latest of these, though it starts listening once.
  const latest = useSteadyCallbacks({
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
