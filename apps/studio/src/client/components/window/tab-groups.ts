import { NEW_TAB_HREF, type WindowTab } from "@/shared/window/window-tab";
import { draftsAtom, draftsLoadedAtom } from "@/client/drafts/store";
import { keptInOtherWindows } from "@/client/lib/kept-state";
import { freshTabId } from "@/shared/tab-actions";
import { rpcClient } from "@/client/rpc/client";
import { walkedToPlace } from "@/shared/computer-href";
import { type Draft, holdsSomething, isOnItsWay } from "@/shared/drafts";
import { type GettingStartedGroups } from "@/shared/getting-started";
import { keptTabGroupsOf, TAB_GROUPS_KEY } from "@/shared/kept-state";
import { SCREENS } from "@/shared/instrument-screens";
import { asksMoreThan } from "@/shared/tab-identity";
import { neighborAt, type SidebarPlace } from "@/shared/tabs";
import {
  type ChatId,
  type Refused,
  StoreId,
} from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { omit, unique } from "radashi";
import { atom, useAtomValue, useStore } from "jotai";
import { useEffect, useEffectEvent, useRef } from "react";

import { appTabCommand, INBOX_HREF } from "@/shared/window/app-tab-ops";
import { newTabHrefOn } from "@/shared/window/beside-chat";
import { starterNoteAtom } from "./starter-note";
import { tabGroupListCommand } from "@/shared/window/tab-group-list-ops";
import { appTabsAtom, groupOfHref, openInNewWindow } from "./app-tabs";
import { useAppTabs } from "./use-app-tabs";
import {
  groupArrivalsAtom,
  groupLastUp,
  openedGroupsAtom,
  shownAfterAll,
} from "./group-return";
import { chatListOptions } from "./chat-list-query";
import { type Chat, draftName } from "./chats";
import { isGroupScreenHref } from "./group-screen";
import { sidebarRowOrderAtom, sidebarWellGroupsAtom } from "./held-chord-hints";
import { useTabGroupsElsewhere, windowTabGroupsAtom } from "./open-groups";
import {
  besideOf,
  chatOfTab,
  chatUpIn,
  draftOfTab,
  groupLayoutOf,
  groupsOfOneTab,
  isBlankNewTab,
  isNewChatTab,
  isProjectsTab,
  projectPageOf,
  projectsGroupIn,
  projectsGroupUpkeep,
  selectedTabIn,
  sideIndexOf,
  tabShowing,
  tabsIn,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { type ChatNeed, chatNeedOf } from "@/shared/chat-need";
import { openLinkAddress } from "./open-link-address";
import {
  asksForStart,
  chatHref,
  groupHref,
  LINK_ADDRESSES,
  matchScreen,
  newChatHref,
  newGroupKey,
} from "@/shared/window/window-href";
import {
  glintingNewChatTabsAtom,
  groupOnScreenAtom,
  newScreenId,
  useTabDrafts,
  useTabsAtom,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

/**
 * One tab group as the sidebar lists it. Its row is titled by the tab up on
 * its side with the keyboard; `kind` says what else it shows: a chat up on
 * either side (the side with the keyboard first), whose latest line and
 * state its row shows, a new chat its draft names up with the keyboard, or
 * tabs alone. A chat's state is the chat's own, so every row with a tab up
 * on one chat shows it. A group is `pinned` by its own pin, and listed in
 * its `project`, whatever its chats are filed under. `need` is the strongest
 * thing any chat in it has for the person, whichever tab is up (`chatNeedOf`).
 */
export type TabGroup =
  | {
      chat: Chat;
      group: string;
      kind: "chat";
      need?: ChatNeed;
      pinned: boolean;
      project?: string;
      title: string;
    }
  | {
      draft: Draft;
      group: string;
      kind: "draft";
      need?: ChatNeed;
      pinned: boolean;
      project?: string;
      title: string;
    }
  | {
      group: string;
      kind: "tabs";
      need?: ChatNeed;
      pinned: boolean;
      project?: string;
      title: string;
    };

/**
 * A window that has kept no tab groups yet starts from none: no chat open,
 * and the one tab it has at the inbox, where a new group opens for it. What
 * an earlier build left in its tabs is not carried in.
 */
export function startTabGroupsFromZero(store: ReturnType<typeof useStore>) {
  if (store.get(windowTabGroupsAtom) !== null) {
    return;
  }
  store.set(windowTabGroupsAtom, tabGroupListCommand("startOver", null));
  const id = freshTabId();
  store.set(
    appTabsAtom,
    appTabCommand("startOver", { id, pathname: INBOX_HREF }),
  );
}

/** Whether a group is pinned above the line, by its own pin. */
export function isPinnedGroup(entry: TabGroup): boolean {
  return entry.pinned;
}

/**
 * Whether a draft is worth keeping: a new chat's, not on its way, with
 * words or files in it.
 */
export function isWorthKeeping(draft: Draft): boolean {
  return (
    draft.chatId === undefined && !isOnItsWay(draft) && holdsSomething(draft)
  );
}

/** One open group, as its row lists it (see `TabGroup`). */
function openEntry(
  group: string,
  {
    byId,
    drafts,
    state,
  }: {
    byId: ReadonlyMap<string, Chat>;
    drafts: readonly Draft[];
    state: WindowTabs;
  },
): TabGroup {
  const need = chatNeedOf(
    tabsIn(state, group).map((tab) => byId.get(chatOfTab(tab) ?? "")),
  );
  const own = {
    group,
    ...(need === undefined ? {} : { need }),
    pinned: state.groups?.[group]?.pinned === true,
    project: state.groups?.[group]?.project,
  };
  const up = selectedTabIn(state, group);
  const upChat = chatUpIn(state, group);
  const chat = upChat === undefined ? undefined : byId.get(upChat);
  if (chat) {
    return { ...own, chat, kind: "chat", title: chat.title };
  }
  const draftId =
    up === undefined || drafts.length === 0 ? undefined : draftOfTab(up);
  const draft =
    draftId === undefined
      ? undefined
      : drafts.find((entry) => entry.id === draftId);
  const title = draft && draftName(draft);
  if (draft && title !== undefined) {
    return { ...own, draft, kind: "draft", title };
  }
  return { ...own, kind: "tabs", title: "New Tab" };
}

/**
 * The tab groups as this window lists them (`groupLists`). Every hook is read
 * ahead of the lists, so the React Compiler keeps them until one of these
 * changes: built among the calls, they would be new on every render of the
 * window, and every sidebar row with them.
 */
export function useOpenGroups(): GroupLists {
  const chats = useQuery(chatListOptions()).data;
  const drafts = useTabDrafts();
  const elsewhere = useTabGroupsElsewhere();
  const listed = useAtomValue(windowTabGroupsAtom);
  const state = useAtomValue(useTabsAtom());
  return groupLists({
    chats: chats ?? [],
    drafts,
    elsewhere,
    listed: listed ?? [],
    state,
  });
}

interface GroupLists {
  elsewhere: TabGroup[];
  open: TabGroup[];
}

/**
 * The tab groups as a window lists them: its own open ones in its order,
 * and the groups another open window has open.
 */
export function groupLists({
  chats,
  drafts,
  elsewhere,
  listed,
  state,
}: {
  chats: readonly Chat[];
  drafts: readonly Draft[];
  /** The groups the other open windows have open, as main says; undefined until it answers. */
  elsewhere: readonly string[] | undefined;
  listed: readonly string[];
  state: WindowTabs;
}): GroupLists {
  const byId = new Map<string, Chat>(chats.map((chat) => [chat.id, chat]));
  const isListed = new Set(listed);
  return {
    elsewhere: (elsewhere ?? [])
      .filter(
        (group) => !isListed.has(group) && tabsIn(state, group).length > 0,
      )
      .map((group) => openEntry(group, { byId, drafts, state })),
    open: listed.map((group) => openEntry(group, { byId, drafts, state })),
  };
}

/** The chats no tab group in this window has a tab on. */
export function chatsWithNoTab(
  chats: readonly Chat[],
  state: WindowTabs,
): Chat[] {
  const withTabs = new Set(
    state.tabs.flatMap((tab) =>
      tab.group === undefined ? [] : [chatOfTab(tab)],
    ),
  );
  return chats.filter((chat) => !withTabs.has(chat.id));
}

/** Groups in the order the sidebar lists them: pinned ones first, whatever their places in the window's own list. */
export function inSidebarOrder(open: readonly TabGroup[]): TabGroup[] {
  return [
    ...open.filter((entry) => isPinnedGroup(entry)),
    ...open.filter((entry) => !isPinnedGroup(entry)),
  ];
}

/**
 * The group a step down (1) or up (-1) the sidebar's rows (`rows`, by group)
 * lands on from `from`; from no group, or one with no row, the first or the
 * last.
 */
export function groupAlong(
  rows: readonly string[],
  from: string | undefined,
  direction: -1 | 1,
): string | undefined {
  const at = from === undefined ? -1 : rows.indexOf(from);
  if (at === -1) {
    return direction === 1 ? rows[0] : rows.at(-1);
  }
  return rows[at + direction];
}

/**
 * A window's list as upkeep keeps it: every listed group with tabs, and each
 * pinned one with none, which gets a new tab (`opening`). The rest leave the
 * list, so a pinned group never does.
 */
export function upkeptList(
  listed: readonly string[],
  state: WindowTabs,
): { kept: string[]; opening: { group: string; href: string }[] } {
  const opening: { group: string; href: string }[] = [];
  const kept = listed.filter((group) => {
    if (tabsIn(state, group).length > 0) {
      return true;
    }
    const isPinned = state.groups?.[group]?.pinned === true;
    if (isPinned) {
      opening.push({ group, href: NEW_TAB_HREF });
    }
    return isPinned;
  });
  return { kept, opening };
}

/**
 * A group's tabs as its copy starts with them, in their order and each
 * under a new id (`newId`), in `group`: a page at the address it shows,
 * with its title and icon until it loads, and a screen at its own address,
 * a chat's included, since a chat may have any number of tabs. A new chat
 * is copied as a new chat with nothing in it, since its draft is one
 * composer's, and a project's page as that project's page. None takes its history. `up` and `beside` are the copies of
 * the tabs they name: the tab up on the side with the keyboard, and on the
 * other side.
 */
export function copiedTabs(
  tabs: readonly WindowTab[],
  {
    beside,
    group,
    newId,
    now,
    up,
  }: {
    beside?: string;
    group: string;
    newId: () => string;
    now: number;
    up?: string;
  },
): { beside: string | undefined; tabs: WindowTab[]; up: string | undefined } {
  let upCopy: string | undefined;
  let besideCopy: string | undefined;
  const copies = tabs.map((tab): WindowTab => {
    const id = newId();
    if (tab.id === up) {
      upCopy = id;
    }
    if (tab.id === beside) {
      besideCopy = id;
    }
    const side = tab.side === 1 ? { side: 1 as const } : {};
    if (tab.kind === "screen") {
      const href = isNewChatTab(tab)
        ? newChatHref(undefined, { project: projectPageOf(tab) })
        : tab.href;
      return { group, href, id, kind: "screen", ...side };
    }
    const address = tab.url ?? tab.openedUrl;
    return {
      ...(tab.favicon === undefined ? {} : { favicon: tab.favicon }),
      group,
      id,
      kind: "page",
      openedAt: now,
      ...(address === undefined ? {} : { openedUrl: address, url: address }),
      ...side,
      ...(tab.title === undefined ? {} : { title: tab.title }),
    };
  });
  return { beside: besideCopy, tabs: copies, up: upCopy };
}

/** How soon after one New another is a held key's repeat. */
const NEW_REPEAT_MS = 150;

/** How long a tab New made counts as just made: as long as its glint runs. */
const JUST_MADE_MS = 750;

/** When New was last asked for in the window, and the tab it made, if it made one. */
type LastNew = { at: number; made: string | undefined };

const lastNewAtom = atom<LastNew | undefined>(undefined);

/**
 * Whether New, asked for over `over` (`emptyNewChatUp`), glints a composer:
 * only over an empty new chat, where nothing else on screen would change,
 * and never on a held key's repeat or over a tab New itself just made. New
 * that opens a tab skips one still glinting too; New that brings up the tab
 * already up plays its glint again.
 */
export function glintsForNew(
  over: string | undefined,
  {
    glinting,
    last,
    now,
    opensTab,
  }: {
    glinting: ReadonlyMap<string, number>;
    last: LastNew | undefined;
    now: number;
    opensTab: boolean;
  },
): boolean {
  if (over === undefined) {
    return false;
  }
  if (last !== undefined) {
    const since = now - last.at;
    if (since < NEW_REPEAT_MS || (last.made === over && since < JUST_MADE_MS)) {
      return false;
    }
  }
  return !(opensTab && glinting.has(over));
}

/** The group's tab up when it is an empty new chat, where a new tab or New changes nothing on screen. */
export function emptyNewChatUp(
  state: WindowTabs,
  group: string | undefined,
): WindowTab | undefined {
  const up = group === undefined ? undefined : selectedTabIn(state, group);
  return up !== undefined && isNewChatTab(up) && draftOfTab(up) === undefined
    ? up
    : undefined;
}

/** A screen tab at an address, in a group. */
function screenTab(group: string, href: string): WindowTab {
  return { group, href, id: newScreenId(), kind: "screen" };
}

/**
 * What the window does with its tab groups: make one, bring one up (in the
 * window that has it open, when another does), close one, open a chat or a
 * draft as a group of its own, and move one to a window of its own.
 */
export function useTabGroupActions() {
  const store = useStore();
  const appTabs = useAppTabs();
  const windowTabs = useWindowTabs();

  /**
   * The group the window shows now, read at the call (`groupOnScreenAtom`):
   * a second Cmd+W right after the first acts on the group that came up.
   */
  const groupUp = () => store.get(groupOnScreenAtom);

  /** Glints the composer of a tab, again when it already is (`glintingNewChatTabsAtom`). */
  const glint = (tab: string | undefined) => {
    if (tab !== undefined) {
      store.set(glintingNewChatTabsAtom, (ids) =>
        new Map(ids).set(tab, (ids.get(tab) ?? 0) + 1),
      );
    }
  };

  /**
   * New asked for over `over`, the empty new chat up if any: whether it
   * glints (`glintsForNew`), noted as the last New with the tab it made.
   */
  const askNew = (
    over: string | undefined,
    { opensTab }: { opensTab: boolean },
  ) => {
    const now = Date.now();
    const glints = glintsForNew(over, {
      glinting: store.get(glintingNewChatTabsAtom),
      last: store.get(lastNewAtom),
      now,
      opensTab,
    });
    return {
      glints,
      made: (tab: string | undefined) => {
        store.set(lastNewAtom, { at: now, made: tab });
      },
    };
  };

  /** Lists a group in this window, at the top or at a place, moving it there when it is listed. */
  const listHere = (group: string, place?: SidebarPlace) => {
    store.set(
      windowTabGroupsAtom,
      tabGroupListCommand("listGroup", {
        group,
        ...(place === undefined ? {} : { place }),
      }),
    );
  };
  /** Takes a group off this window's list. */
  const unlistHere = (group: string) => {
    store.set(
      windowTabGroupsAtom,
      tabGroupListCommand("unlistGroups", { groups: [group] }),
    );
  };

  const isListedHere = (group: string) =>
    store.get(windowTabGroupsAtom)?.includes(group) === true;

  /** Whether another window, open or closed to come back, lists a group. */
  const isListedElsewhere = (group: string) =>
    keptInOtherWindows(TAB_GROUPS_KEY).some((kept) =>
      keptTabGroupsOf(kept)?.includes(group),
    );

  /** The group up last of those this window lists, `group` aside (`groupLastUp`). */
  const lastUpBesides = (group: string | undefined) =>
    groupLastUp(
      store.get(windowTabsAtom).groups,
      (store.get(windowTabGroupsAtom) ?? []).filter((each) => each !== group),
    );

  /** Keeps that a group came up, on its own record. */
  const noteUp = (group: string) => {
    windowTabs.setGroupOwn(group, {
      shownAt: shownAfterAll(store.get(windowTabsAtom).groups, Date.now()),
    });
  };

  /**
   * The window onto a group of its list, kept as the one up last as it is
   * asked for: two can be asked for before the window draws either.
   */
  const goTo = (group: string, { replace = false } = {}) => {
    if (groupUp() !== group) {
      noteUp(group);
    }
    appTabs.navigate(groupHref(group), { replace });
  };

  /**
   * Keeps what brings a group up: something that came up at tabs of it
   * (`at`, `groupArrivalsAtom`), or the person's own switch, which ends
   * every arrival. Asked before the group is up.
   */
  const noteArrival = (group: string, at: readonly string[] | undefined) => {
    const arrivals = store.get(groupArrivalsAtom);
    const was = arrivals[group];
    if (groupUp() === group && (at === undefined || was === undefined)) {
      return;
    }
    store.set(
      groupArrivalsAtom,
      at === undefined
        ? {}
        : {
            ...arrivals,
            [group]: {
              shownAt: was
                ? was.shownAt
                : store.get(windowTabsAtom).groups?.[group]?.shownAt,
              tabs: unique([...(was?.tabs ?? []), ...at]),
            },
          },
    );
  };

  /** A tab found open brought up in its group (`arriveAt`), one more of the group's arrival when the group is up by one. */
  const arriveIn = (group: string, id: string) => {
    if (groupUp() === group) {
      noteArrival(group, [id]);
    }
    windowTabs.arriveAt(id);
  };

  /** Brings a group up here, at the top of the list when it was not open here. */
  const showHere = (
    group: string,
    { at, replace = false }: { at?: readonly string[]; replace?: boolean } = {},
  ) => {
    noteArrival(group, at);
    listHere(group);
    goTo(group, { replace });
  };

  /**
   * Brings a group up: here when it is open here or in no other window, and
   * otherwise in the window that has it open, which comes forward, since a
   * group is open in one window at a time. `at` names the tabs it comes up
   * at for anything but the person's own switch to it (`noteArrival`).
   */
  const show = (group: string, { at }: { at?: readonly string[] } = {}) => {
    if (isListedHere(group)) {
      noteArrival(group, at);
      goTo(group);
      return;
    }
    // Closed windows that can come back are among these; main looks only
    // at the open ones, and says no for the rest.
    if (!isListedElsewhere(group)) {
      showHere(group, { at });
      return;
    }
    void rpcClient.window.showInOtherWindow
      .call({ href: groupHref(group) })
      .then((shown) => {
        if (!shown) {
          showHere(group, { at });
        }
      });
  };

  /** A group off this window's list, its tabs and its own record gone with it. */
  const drop = (group: string) => {
    unlistHere(group);
    windowTabs.dropGroup(group);
  };

  /**
   * A new tab beside the last tab of a pinned group, which an agent is about
   * to take out of it, so the group and its pin stay. Answers whether the
   * group needed one.
   */
  const keepPinned = (tab: WindowTab): boolean => {
    const state = store.get(windowTabsAtom);
    const { group } = tab;
    if (
      group === undefined ||
      state.groups?.[group]?.pinned !== true ||
      tabsIn(state, group).some((each) => each.id !== tab.id)
    ) {
      return false;
    }
    windowTabs.openIn(screenTab(group, NEW_TAB_HREF), {
      group,
      select: false,
    });
    return true;
  };

  /**
   * A tab into another group, up there with the keyboard, at the end of the
   * side with it, or of the side `placing` names, made there when it
   * `split`s. A group the tab leaves with nothing closes, unless it is
   * pinned and the move `keepsPinned`, which leaves it a new tab. With
   * `keepsKeyboard`, the group's tab with the keyboard keeps it and stays up:
   * the tab moved comes up only on the other side.
   */
  const moveTab = (
    id: string,
    group: string,
    placing?: { index?: number; side: 0 | 1; split: boolean },
    {
      keepsKeyboard = false,
      keepsPinned = false,
    }: { keepsKeyboard?: boolean; keepsPinned?: boolean } = {},
  ) => {
    const found = store
      .get(windowTabsAtom)
      .tabs.find((entry) => entry.id === id);
    if (keepsPinned && found !== undefined && found.group !== group) {
      keepPinned(found);
    }
    const state = store.get(windowTabsAtom);
    const tab = state.tabs.find((entry) => entry.id === id);
    const sideWas = sideIndexOf(groupLayoutOf(state, group), id);
    const inUse = keepsKeyboard ? selectedTabIn(state, group)?.id : undefined;
    const isInUse = inUse === undefined || inUse === id;
    windowTabs.moveTo({
      group,
      id,
      select: isInUse,
      side: placing?.side ?? groupLayoutOf(state, group).focused,
      ...(placing?.index === undefined ? {} : { index: placing.index }),
      ...(placing?.split === true ? { split: true } : {}),
    });
    if (!isInUse) {
      const layout = groupLayoutOf(store.get(windowTabsAtom), group);
      const side = sideIndexOf(layout, id);
      if (side !== sideWas && side !== layout.focused) {
        windowTabs.arriveAt(id, { keepsKeyboard: true });
      }
    }
    const from = tab?.group;
    if (from !== undefined && from !== group) {
      const left = tabsIn(state, from).filter((entry) => entry.id !== id);
      if (left.length === 0) {
        drop(from);
      }
    }
  };

  /** All of the tabs on one side of a split into another group, in their order, the one up still up. */
  const moveSide = (from: string, side: 0 | 1, group: string) => {
    const { sides } = groupLayoutOf(store.get(windowTabsAtom), from);
    const moving = sides.length === 2 ? sides[side] : undefined;
    if (moving?.up === undefined) {
      return;
    }
    for (const tab of moving.tabs) {
      moveTab(tab.id, group);
    }
    windowTabs.arriveAt(moving.up);
  };

  /**
   * Moves tabs as an agent asks, in the order given (`moveTab`): into a
   * group, onto a side of one, or to a place beside a tab. The tab the
   * person has the keyboard in, in a group on screen (`isOnScreen`, by
   * default whether this window shows it) or one the tabs are placed in,
   * keeps it, and the window goes where its tabs went when the group it
   * shows is left none.
   */
  const moveTabs = (
    ids: readonly string[],
    group: string,
    {
      isOnScreen,
      place,
      side,
    }: {
      isOnScreen?: boolean;
      place?: { anchor: string; where: "after" | "before" };
      side?: 0 | 1;
    } = {},
  ) => {
    const onScreen = groupUp();
    const keeps = {
      keepsKeyboard:
        place !== undefined ||
        side !== undefined ||
        (isOnScreen ?? group === onScreen),
      keepsPinned: true,
    };
    let anchor = place?.anchor;
    for (const id of ids) {
      const layout = groupLayoutOf(store.get(windowTabsAtom), group);
      const anchorSide =
        anchor === undefined ? undefined : sideIndexOf(layout, anchor);
      if (place && anchorSide !== undefined) {
        // Its place along the strip it goes into, counted without it.
        const at = (layout.sides[anchorSide]?.tabs ?? [])
          .filter((tab) => tab.id !== id)
          .findIndex((tab) => tab.id === anchor);
        moveTab(
          id,
          group,
          {
            index: place.where === "after" ? at + 1 : at,
            side: anchorSide,
            split: false,
          },
          keeps,
        );
        anchor = place.where === "after" ? id : anchor;
      } else if (side === undefined) {
        moveTab(id, group, undefined, keeps);
      } else if (layout.sides.length < 2 || sideIndexOf(layout, id) !== side) {
        moveTab(id, group, { side, split: layout.sides.length < 2 }, keeps);
      }
    }
    if (onScreen !== undefined && onScreen !== group && !hasTabs(onScreen)) {
      show(group);
    }
  };

  /** Keeps that a group was made to show the person something (`openedGroupsAtom`). */
  const noteOpened = (group: string) => {
    store.set(openedGroupsAtom, (groups) => new Set([...groups, group]));
  };

  /**
   * A new group at the top of the list, under New, or at a place in it,
   * pinned there when the place is among the pinned rows: one side with a
   * new chat in it, unless something else is to open in it. It is listed in
   * the project named, or the place's, and at the root when neither names
   * one; that is where its row is, and files no chat.
   */
  const make = ({
    fill,
    href,
    isOpened,
    isShownHere = true,
    moving,
    pinned = false,
    place,
    project,
    replace = false,
  }: {
    /** Opens what the group starts with. */
    fill?: (group: string) => void;
    /** A screen the group starts on, as a tab. */
    href?: string;
    /** Whether it was made to show the person something (`openedGroupsAtom`): one that starts on more than a new tab, unless what it starts on was open. */
    isOpened?: boolean;
    /** Whether this window comes up on it: not for one a window of its own is opening on. */
    isShownHere?: boolean;
    /** A tab to move into the new group in place of opening one. */
    moving?: string;
    /** Whether it is pinned, wherever it goes. */
    pinned?: boolean;
    /** Where it goes in the list, when not at the top. */
    place?: SidebarPlace;
    /** The project it is listed in, or null for the root; the place's when not given. */
    project?: null | string;
    /** Takes the place of the window's address rather than stepping on from it. */
    replace?: boolean;
  } = {}) => {
    const group = newGroupKey();
    const before = store.get(windowTabsAtom).tabs;
    const into = project === undefined ? place?.project : project;
    if (into) {
      windowTabs.setGroupOwn(group, { project: into });
    }
    if (isShownHere) {
      listHere(group, place);
    }
    if (pinned || place?.pinned === true) {
      windowTabs.setGroupOwn(group, { pinned: true });
    }
    if (fill) {
      fill(group);
    } else if (moving !== undefined) {
      moveTab(moving, group);
    } else {
      const tab = screenTab(group, href ?? NEW_TAB_HREF);
      windowTabs.openIn(tab, { group, select: true });
    }
    // A group that starts as a new chat alone, where something is about to
    // start, starts with its side panel open, however the person left the
    // panel elsewhere: it is where they find their earlier chats. One brought
    // back keeps its panel as it closed.
    const [first, ...rest] = tabsIn(store.get(windowTabsAtom), group);
    if (
      first !== undefined &&
      rest.length === 0 &&
      isNewChatTab(first) &&
      store.get(windowTabsAtom).groups?.[group]?.sidePanel === undefined
    ) {
      windowTabs.setGroupOwn(group, { sidePanel: true });
    }
    if (isShownHere) {
      const startsOnMore = fill !== undefined || href !== undefined;
      if (
        (isOpened ?? startsOnMore) &&
        !before.some((tab) => tab.id === first?.id)
      ) {
        noteOpened(group);
      }
      // From a screen that is no tab group's, the new group takes its place.
      goTo(group, { replace: replace || groupUp() === undefined });
    }
    return group;
  };

  /**
   * New, as the person asks for it: a group made at the top of the list,
   * up with its box's keyboard, as a new tab always is. Asked over an empty
   * new chat, the composer that comes up glints. New in a project lists the
   * group in it and opens the project's page in it. `leaving`, the group it
   * was asked in where that one gives way to it, closes behind it.
   */
  const openNew = (
    project?: string,
    { leaving }: { leaving?: string | undefined } = {},
  ) => {
    const asked = askNew(
      emptyNewChatUp(store.get(windowTabsAtom), groupUp())?.id,
      {
        opensTab: true,
      },
    );
    const group = make({
      ...(project === undefined
        ? {}
        : { href: newChatHref(undefined, { project }) }),
      isOpened: false,
      project: project ?? null,
      replace: leaving !== undefined,
    });
    if (leaving !== undefined) {
      closeAll([leaving], group);
    }
    const tab = selectedTabIn(store.get(windowTabsAtom), group)?.id;
    asked.made(tab);
    if (asked.glints) {
      glint(tab);
    }
  };

  /**
   * A copy of a group just below it, up in this window: its tabs copied
   * (`copiedTabs`) on the same sides, the same one up on each and the
   * keyboard on the same side, pinned as the group is.
   */
  const duplicate = (entry: TabGroup) => {
    const tabs = store.get(windowTabsAtom);
    const up = selectedTabIn(tabs, entry.group)?.id;
    make({
      fill: (group) => {
        const copied = copiedTabs(tabsIn(tabs, entry.group), {
          beside: up === undefined ? undefined : besideOf(tabs, up)?.id,
          group,
          newId: () => StoreId.newTabId(),
          now: Date.now(),
          up,
        });
        windowTabs.restoreGroup(group, copied.tabs);
        if (copied.up !== undefined) {
          windowTabs.bringUp(copied.up);
        }
        if (copied.beside !== undefined) {
          windowTabs.raise(copied.beside);
        }
      },
      place: { after: entry.group, ...(entry.pinned ? { pinned: true } : {}) },
      project: entry.project ?? null,
    });
  };

  /**
   * The group to show once `group` is gone: the one up last before it. With
   * none left that has ever been up, for a group in a well the next of that
   * well's groups, else its previous one, a folded well's hidden ones
   * included, so the window stays in the project. Past those, the row under
   * it in the sidebar, else the one above, else none. The rows are read as
   * the sidebar shows them, a folded well's hidden ones left out, or worked
   * out from `list` where no row of it shows the group, pinned ones first. A
   * row can outlast its group until the next render, so only groups still on
   * this window's list count.
   */
  const nextAfter = (group: string, list: readonly TabGroup[]) => {
    const last = lastUpBesides(group);
    if (last !== undefined) {
      return last;
    }
    const rows = store.get(sidebarRowOrderAtom);
    const order = rows?.includes(group)
      ? rows
      : inSidebarOrder(list).map((entry) => entry.group);
    const isLeft = (each: string) => each === group || isListedHere(each);
    const left = order.filter(isLeft);
    const well = store
      .get(sidebarWellGroupsAtom)
      ?.find((groups) => groups.includes(group))
      ?.filter(isLeft);
    if (well !== undefined && well.length > 1) {
      return neighborAt(well, well.indexOf(group));
    }
    const at = left.indexOf(group);
    return at === -1 ? left[0] : neighborAt(left, at);
  };

  /**
   * Closes a group: it leaves this window's list and goes, tabs and all. Its
   * chats go on with whatever they were doing, and one with no tab left
   * anywhere is in the side panel's chat list. The window goes back to the
   * group up before it when it was showing this one (`nextAfter`).
   */
  const close = (group: string, list: readonly TabGroup[]) => {
    drop(group);
    moveOff(group, list);
  };

  /**
   * Closes several groups at once, each as `close` does, the way a row's
   * menu closes the rows around it: when the window was showing one of
   * them, it moves to `keep`, the group whose menu asked.
   */
  const closeAll = (groups: readonly string[], keep: string) => {
    const up = groupUp();
    for (const group of groups) {
      drop(group);
    }
    if (up !== undefined && groups.includes(up)) {
      goTo(keep, { replace: true });
    }
  };

  /** A group off this window's list, for another window to have open, with nothing about it changed. */
  const letGo = (group: string, list: readonly TabGroup[]) => {
    unlistHere(group);
    moveOff(group, list);
  };

  /**
   * A group into a window of its own, which has it open from then on: off
   * this window's list once the new one lists it, so it is never listed
   * nowhere.
   */
  const moveToNewWindow = (group: string, list: readonly TabGroup[]) => {
    void openInNewWindow(groupHref(group)).then((opened) => {
      if (opened) {
        letGo(group, list);
      }
    });
  };

  /**
   * A group, or tabs as a group of their own, put in a new window for an
   * agent; answers the group the window opened on, or why none did. Only
   * what this window has, and never all of it, which is in a window of its
   * own already. Tabs that are a whole group go as that group, with its pin
   * and project, and a pinned group that loses some but not all keeps its own.
   */
  const openWindowFor = async (
    moving: { group: string } | { tabs: readonly string[] },
    list: readonly TabGroup[],
  ): Promise<Refused | { group: string }> => {
    const state = store.get(windowTabsAtom);
    const listed = store.get(windowTabGroupsAtom) ?? [];
    const ids =
      "group" in moving
        ? tabsIn(state, moving.group).map((tab) => tab.id)
        : moving.tabs;
    const isMoving = (tab: { id: string }) => ids.includes(tab.id);
    const forms = [
      ...new Set(state.tabs.filter(isMoving).flatMap((tab) => tab.group ?? [])),
    ];
    if (ids.length === 0 || forms.some((group) => !listed.includes(group))) {
      return {
        refused:
          "that is not in the window you work in, so no window opened; it goes to a new one from its own.",
      };
    }
    const emptied = forms.filter((group) =>
      tabsIn(state, group).every(isMoving),
    );
    if (listed.every((group) => emptied.includes(group))) {
      return {
        refused:
          "that is everything the window has, so it is in a window of its own already.",
      };
    }
    const [from] = forms;
    const isWhole = forms.length === 1 && emptied.length === 1;
    const group = isWhole && from !== undefined ? from : undefined;
    if (group === undefined) {
      const leaving = emptied.filter(
        (each) => state.groups?.[each]?.pinned !== true,
      );
      for (const each of leaving) {
        unlistHere(each);
      }
      for (const each of leaving) {
        moveOff(each, list);
      }
    }
    const opening =
      group ??
      make({
        fill: (made) => {
          for (const id of ids) {
            moveTab(id, made, undefined, { keepsPinned: true });
          }
        },
        isShownHere: false,
      });
    const opened = await rpcClient.window.openNew
      .call({
        byAgent: true,
        tabs: [{ id: freshTabId(), pathname: groupHref(opening) }],
      })
      .catch(() => false);
    if (!opened) {
      if (group === undefined) {
        place(opening, {});
      }
      return { refused: "no window could be opened." };
    }
    letGo(opening, list);
    return { group: opening };
  };

  /** Pins a group above the line, or takes it back down to the top of the groups below it, by its own pin. */
  const pin = (group: string, pinned: boolean) => {
    windowTabs.setGroupOwn(group, { pinned: pinned ? true : undefined });
    if (!pinned && isListedHere(group)) {
      listHere(group, {});
    }
  };

  /**
   * A group to a place in this window's list, pinned there or unpinned when
   * the place says (`pin`), and listed in the place's project or at the root
   * when it names either, which files no chat.
   */
  const place = (group: string, at: SidebarPlace) => {
    if (at.pinned !== undefined) {
      pin(group, at.pinned);
    }
    if (at.project !== undefined) {
      windowTabs.setGroupOwn(group, { project: at.project ?? undefined });
    }
    listHere(group, at);
  };

  /** The window off a group that is going, when it was showing it (`nextAfter`). */
  const moveOff = (group: string, list: readonly TabGroup[]) => {
    if (groupUp() !== group) {
      return;
    }
    const next = nextAfter(group, list);
    if (next === undefined) {
      make();
    } else {
      goTo(next, { replace: true });
    }
  };

  /**
   * Opens a chat as a new tab group of its own, at the top of the list and
   * up in the window, however many tabs it has elsewhere: a chat opens as
   * often as it is asked for, and no tab already on it is brought up in its
   * place.
   */
  const openChat = (chat: ChatId, options: { replace?: boolean } = {}) => {
    make({ href: chatHref(chat), ...options });
  };

  /**
   * Brings forward a chat asked for from outside the window's own clicks (a
   * notification, Help, a link from another app, its address): the tab
   * on it the person last sent from comes up in its group, here or in the
   * window that has it, and a chat with no tab opens as a group of its own
   * (`openChat`). With `replace`, the window's address it was asked at is
   * replaced rather than walked past.
   */
  const revealChat = (chat: ChatId, options: { replace?: boolean } = {}) => {
    const tab = windowTabs.chatTab(chat);
    if (tab?.group === undefined) {
      openChat(chat, options);
      return;
    }
    arriveIn(tab.group, tab.id);
    if (options.replace === true && isListedHere(tab.group)) {
      noteArrival(tab.group, [tab.id]);
      goTo(tab.group, { replace: true });
      return;
    }
    show(tab.group, { at: [tab.id] });
  };

  /**
   * Lists a chat nobody asked to look at (one a phone started on this
   * computer) as a group of its own at the top of the list, outside any
   * project, with the group up left up. Nothing for a chat with a tab in any
   * group, here or in another window, but the group the app gave it with no
   * window open (`given`), which no window lists and this one does.
   */
  const listChat = (chat: ChatId, given?: string) => {
    if (
      given !== undefined &&
      tabsIn(store.get(windowTabsAtom), given).length > 0
    ) {
      listHere(given);
      return;
    }
    const isOpen = store
      .get(windowTabsAtom)
      .tabs.some((tab) => tab.group !== undefined && chatOfTab(tab) === chat);
    if (isOpen) {
      return;
    }
    const group = make({
      href: chatHref(chat),
      isShownHere: false,
      project: null,
    });
    listHere(group);
  };

  /**
   * Lists Getting started's groups, one per draft, in its project's well,
   * top to bottom in the order given, each holding one new chat on its
   * draft and named for it until the group shows a chat (`namedForDraft`). The groups this window lists showing a draft it replaces
   * close first. With `show` the window comes up on the first, which takes
   * the place of the group up when that is a lone new tab nobody wrote in
   * (a new person's window opens on one); otherwise the group up stays up.
   * The project's well shows the starter note from here on
   * (`starterNoteAtom`).
   */
  const listGettingStarted = ({
    groups,
    project,
    replacing,
    show: isShown,
  }: Pick<
    GettingStartedGroups,
    "groups" | "project" | "replacing" | "show"
  >) => {
    store.set(starterNoteAtom, project);
    const blank = isShown ? loneBlankGroupUp() : undefined;
    const replaced = new Set(replacing);
    const listed = store.get(windowTabGroupsAtom) ?? [];
    const old = new Set(
      store.get(windowTabsAtom).tabs.flatMap((tab) => {
        const draft = draftOfTab(tab);
        return tab.group !== undefined &&
          draft !== undefined &&
          replaced.has(draft) &&
          listed.includes(tab.group)
          ? [tab.group]
          : [];
      }),
    );
    // Listed last to first, since each goes to the top of the well.
    const made = groups.toReversed().map(({ draft, name }) => {
      const group = make({
        href: newChatHref(draft),
        isShownHere: false,
        project,
      });
      windowTabs.setGroupOwn(group, { name, namedForDraft: draft });
      listHere(group);
      return group;
    });
    const first = made.at(-1);
    if (old.size > 0 && first !== undefined) {
      closeAll([...old], first);
    }
    if (isShown && first !== undefined) {
      show(first);
      if (blank !== undefined) {
        closeAll([blank], first);
      }
    }
  };

  /** The group up, where it is one new tab nobody wrote in or walked from, outside any project and not pinned. */
  const loneBlankGroupUp = (): string | undefined => {
    const up = groupUp();
    if (up === undefined) {
      return undefined;
    }
    const state = store.get(windowTabsAtom);
    const [only, ...more] = tabsIn(state, up);
    return only !== undefined &&
      more.length === 0 &&
      isBlankNewTab(only) &&
      state.groups?.[up]?.pinned !== true &&
      state.groups?.[up]?.project === undefined
      ? up
      : undefined;
  };

  /**
   * Brings up a tab in one of this window's groups already showing exactly
   * what an address shows (`tabShowing`) in its group, walked to the part
   * asked for where it stands elsewhere in it (another part of Settings),
   * and gives it back for the window to light; undefined where no tab shows
   * it. With `alone`, only a tab that is the one tab of its group counts,
   * since a group the person added a tab or a side to is theirs.
   */
  const bringUp = (
    href: string,
    { alone = false }: { alone?: boolean } = {},
  ): undefined | WindowTab => {
    const state = store.get(windowTabsAtom);
    const here = store.get(windowTabGroupsAtom) ?? [];
    const tab = tabShowing(
      state,
      alone ? groupsOfOneTab(state, here) : here,
      href,
      { exact: true, onScreen: groupUp() },
    );
    if (tab?.group === undefined) {
      return undefined;
    }
    arriveIn(tab.group, tab.id);
    // A place in a page's file keeps the folder beside it as it was.
    const walked =
      tab.kind === "screen" ? walkedToPlace(href, tab.href) : undefined;
    if (walked !== undefined) {
      windowTabs.visitHref(tab.id, walked);
    } else if (tab.kind === "screen" && asksElsewhereThan(href, tab.href)) {
      windowTabs.visitHref(tab.id, href);
    }
    show(tab.group, { at: [tab.id] });
    return tab;
  };

  /**
   * Puts up one thing handed over from outside the app (a link, a file from
   * the Finder) in the tab already showing it (`bringUp`), and otherwise as
   * a new group of its own, since something from outside never joins a
   * group the person has.
   */
  const showOrMake = (href: string): undefined | WindowTab => {
    const tab = bringUp(href);
    if (tab === undefined) {
      make({ href });
    }
    return tab;
  };

  /**
   * Brings up the tab already writing a draft, so one draft is never in two
   * composers: up in its group, here or in the window that lists the group,
   * which comes forward (`show`). Every window's group tabs are one record,
   * so a tab in another window's group is found here too. Answers with the
   * tab, or undefined where no tab is writing the draft. With `replace`, the
   * window's address the draft was asked at is replaced rather than walked
   * past, and a window that hands the draft to another goes back to the
   * group it had up last.
   */
  const revealDraft = (
    draft: string,
    { replace = false }: { replace?: boolean } = {},
  ): undefined | WindowTab => {
    const state = store.get(windowTabsAtom);
    const here = store.get(windowTabGroupsAtom) ?? [];
    const tab = tabShowing(
      state,
      unique([...here, ...state.tabs.flatMap((each) => each.group ?? [])]),
      newChatHref(draft),
      { exact: true, onScreen: groupUp() },
    );
    if (tab?.group === undefined) {
      return undefined;
    }
    arriveIn(tab.group, tab.id);
    if (replace && isListedHere(tab.group)) {
      noteArrival(tab.group, [tab.id]);
      goTo(tab.group, { replace: true });
      return tab;
    }
    if (replace) {
      const back = lastUpBesides(undefined) ?? here[0];
      if (back === undefined) {
        make({ replace: true });
      } else {
        goTo(back, { replace: true });
      }
    }
    show(tab.group, { at: [tab.id] });
    return tab;
  };

  /**
   * Brings up a kept draft's new chat: the tab already writing it
   * (`revealDraft`), or else a new tab group of its own (`openChat`).
   */
  const openDraft = (draft: string, options: { replace?: boolean } = {}) => {
    if (revealDraft(draft, options) === undefined) {
      make({ href: newChatHref(draft), ...options });
    }
  };

  /**
   * A new chat in a group, up at once with the keyboard: at the end of the
   * side with the keyboard, as a browser's new tab is. In a new group when
   * none is up, or when the group only ever shows one page
   * (`GroupOwn.showsOnly`), as New makes one. Opened over an empty new
   * chat, its composer glints.
   */
  const newTab = (group = groupUp()) => {
    if (
      group !== undefined &&
      store.get(windowTabsAtom).groups?.[group]?.showsOnly !== undefined
    ) {
      openNew();
      return;
    }
    if (group === undefined) {
      const asked = askNew(undefined, { opensTab: true });
      const made = make();
      asked.made(selectedTabIn(store.get(windowTabsAtom), made)?.id);
      return;
    }
    const asked = askNew(emptyNewChatUp(store.get(windowTabsAtom), group)?.id, {
      opensTab: true,
    });
    const state = store.get(windowTabsAtom);
    const tab = windowTabs.openScreen(
      newTabHrefOn(state, group, groupLayoutOf(state, group).focused),
      { from: { reason: "newTab" }, group, select: true },
    );
    asked.made(tab);
    if (asked.glints) {
      glint(tab);
    }
  };

  /**
   * Brings up the group the sidebar's Projects row stands for
   * (`projectsGroupIn`), one per window: the one this window has, else a
   * group that is nothing but the Projects page, which becomes it, else a
   * new one. Closing it goes back to the group up now, as Back from its page
   * does (`openedGroupsAtom`).
   */
  const showProjects = () => {
    const state = store.get(windowTabsAtom);
    const listed = store.get(windowTabGroupsAtom) ?? [];
    const found =
      projectsGroupIn(state, listed) ??
      groupsOfOneTab(state, listed).find((group) => {
        const own = state.groups?.[group];
        return (
          own?.pinned !== true &&
          own?.project === undefined &&
          tabsIn(state, group).every(isProjectsTab)
        );
      });
    if (found === undefined) {
      const made = make({ href: SCREENS.projects.href, project: null });
      windowTabs.setGroupOwn(made, { showsOnly: "projects" });
      return;
    }
    if (state.groups?.[found]?.showsOnly === undefined) {
      windowTabs.setGroupOwn(found, { showsOnly: "projects" });
    }
    noteOpened(found);
    const page = tabsIn(state, found).find(isProjectsTab);
    if (
      page?.kind === "screen" &&
      asksForStart(SCREENS.projects.href, page.href)
    ) {
      windowTabs.visitHref(page.id, SCREENS.projects.href);
    }
    show(found);
  };

  /**
   * Keeps this window's Projects group to its one page
   * (`projectsGroupUpkeep`): every other tab that came into it, by a +, a
   * split, a drop, a link or an agent, goes to a group of its own, up when
   * the Projects group was, and a group that stops being it is listed as any
   * other.
   */
  const keepProjectsGroup = () => {
    const state = store.get(windowTabsAtom);
    const { group, lets, strays } = projectsGroupUpkeep(
      state,
      store.get(windowTabGroupsAtom) ?? [],
    );
    for (const each of lets) {
      windowTabs.setGroupOwn(each, { showsOnly: undefined });
    }
    if (group === undefined || strays.length === 0) {
      return;
    }
    const isUp = groupUp() === group;
    const made = make({
      fill: (into) => {
        for (const tab of strays) {
          moveTab(tab.id, into);
        }
      },
      isShownHere: isUp,
      project: null,
    });
    if (isUp) {
      noteOpened(made);
    } else {
      listHere(made);
    }
  };

  /** Whether a group has tabs, read now. */
  const hasTabs = (group: string) =>
    store.get(windowTabsAtom).tabs.some((tab) => tab.group === group);

  return {
    bringUp,
    close,
    closeAll,
    duplicate,
    goTo,
    groupUp,
    hasTabs,
    keepPinned,
    keepProjectsGroup,
    lastUpBesides,
    letGo,
    listChat,
    listGettingStarted,
    make,
    moveOff,
    moveSide,
    moveTab,
    moveTabs,
    moveToNewWindow,
    newTab,
    noteArrival,
    noteUp,
    openChat,
    openNew,
    openWindowFor,
    openDraft,
    pin,
    place,
    revealChat,
    show,
    showHere,
    showProjects,
    revealDraft,
    showOrMake,
  };
}

/**
 * Whether an address asks the tab already showing its thing to go somewhere
 * it is not: another part of Settings, or a selection or layout the tab does
 * not have (`asksMoreThan`). A file's tab with its folder and layout as the
 * person left them asks nothing more of a bare link to the file, and a tab
 * at one of the debug pages nothing more of their bare address (`/debug`).
 * Any other built-in page's asks for its start (`asksForStart`).
 */
export function asksElsewhereThan(asked: string, shown: string): boolean {
  const pathOf = (href: string) =>
    new URL(href, "http://tabs").pathname.replace(/\/$/, "");
  const path = pathOf(asked);
  return (
    asksForStart(asked, shown) ||
    (path !== pathOf(shown) && path.split("/").filter(Boolean).length > 1) ||
    asksMoreThan(asked, shown)
  );
}

/** Whether an address asks for a draft by its id, which upkeep can act on only once main has read the drafts. Every other address, a new tab's included, is kept without them. */
export function asksForDraft(href: string): boolean {
  const screen = matchScreen(href);
  return screen.kind === "inbox" && screen.draft !== undefined;
}

/**
 * Takes the person back to the group up before as the last tab an arrival
 * brought up closes (`groupArrivalsAtom`), whatever closed it, the group
 * staying in the list with its other tabs and as it was up before.
 */
export function useGroupArrivals() {
  const store = useStore();
  const windowTabs = useWindowTabs();
  const groups = useTabGroupActions();
  const follow = useEffectEvent((was: WindowTabs, now: WindowTabs) => {
    const group = groups.groupUp();
    const arrivals = store.get(groupArrivalsAtom);
    const arrival = group === undefined ? undefined : arrivals[group];
    if (group === undefined || arrival === undefined) {
      return;
    }
    const others = omit(arrivals, [group]);
    const before = selectedTabIn(was, group)?.id;
    const up = selectedTabIn(now, group)?.id;
    if (before === undefined || before === up) {
      return;
    }
    const keep = (id: string) => {
      store.set(groupArrivalsAtom, {
        ...others,
        [group]: { ...arrival, tabs: unique([...arrival.tabs, id]) },
      });
    };
    const isCovered = arrival.tabs.includes(before);
    if (up === undefined || !isCovered) {
      if (up === undefined || !arrival.tabs.includes(up)) {
        store.set(groupArrivalsAtom, others);
      }
      return;
    }
    if (arrival.tabs.includes(up)) {
      return;
    }
    const isNew = !was.tabs.some((tab) => tab.id === up);
    if (isNew || was.openers?.openers[up]?.opener === before) {
      keep(up);
      return;
    }
    if (now.tabs.some((tab) => tab.id === before)) {
      // Another tab of the group came up: the person's pick of it, unless it
      // was just linked over the one it covered (`arriveAt`).
      const link = now.openers?.openers[up];
      if (link !== undefined && link !== was.openers?.openers[up]) {
        keep(up);
      } else {
        store.set(groupArrivalsAtom, others);
      }
      return;
    }
    const left = tabsIn(now, group).findLast((tab) =>
      arrival.tabs.includes(tab.id),
    );
    if (left !== undefined) {
      windowTabs.bringUp(left.id);
      return;
    }
    store.set(groupArrivalsAtom, others);
    const back = groups.lastUpBesides(group);
    if (back !== undefined) {
      windowTabs.setGroupOwn(group, { shownAt: arrival.shownAt });
      groups.goTo(back, { replace: true });
    }
  });
  useEffect(() => {
    let last = store.get(windowTabsAtom);
    return store.sub(windowTabsAtom, () => {
      const was = last;
      last = store.get(windowTabsAtom);
      follow(was, last);
    });
  }, [store]);
}

/** The groups this window lists with no tabs, as one key, which changes only as one is left with none or leaves the list. */
const listedWithNoTabsAtom = atom((get) => {
  const state = get(windowTabsAtom);
  return (get(windowTabGroupsAtom) ?? [])
    .filter((group) => tabsIn(state, group).length === 0)
    .join("\n");
});

/**
 * The groups this window lists that only ever show the Projects page, with
 * their tabs' ids and addresses, as one key, which changes as a tab comes
 * into one, leaves it or moves on.
 */
const projectsGroupTabsAtom = atom((get) => {
  const state = get(windowTabsAtom);
  return (get(windowTabGroupsAtom) ?? [])
    .filter((group) => state.groups?.[group]?.showsOnly !== undefined)
    .map((group) =>
      [
        group,
        ...tabsIn(state, group).map(
          (tab) => `${tab.id}@${tab.kind === "screen" ? tab.href : ""}`,
        ),
      ].join(" "),
    )
    .join("\n");
});

/**
 * Keeps what the window's one app tab stands on a tab group of this
 * window's list. A group the tab came to some other way than through the
 * list (a step back) joins it at the top. A chat's or a draft's address
 * opens it as a group of its own, once per ask. A listed group with no tabs
 * leaves the list, unless it is pinned, which gets a new tab: on a new
 * address, and as soon as a change from anywhere (an agent's close, another
 * window's move) leaves it with none, the window moving off it when it
 * stands on it. Everything else sits inside a group too: a screen, a page
 * or an address no screen
 * answers that the app tab came to on its own (a launch, a script) becomes a
 * tab of the group last up, or of a new group, a link address opens where it
 * lives, and the inbox shows the group last up, or the first, or a new one.
 * Groups another
 * window has open too leave this one's list once, as it opens, unless this
 * window is showing them: a window closed with them and brought back since
 * they were opened elsewhere. A draft's address waits until main has read
 * the drafts, since a draft missing before then may only be unread; nothing
 * else here reads a draft, so the window never waits on them for a group to
 * show.
 */
export function useTabGroupUpkeep(href: string, open: readonly TabGroup[]) {
  const store = useStore();
  const appTabs = useAppTabs();
  const windowTabs = useWindowTabs();
  const groups = useTabGroupActions();
  const drafts = useAtomValue(draftsAtom);
  const draftsLoaded = useAtomValue(draftsLoadedAtom);
  const elsewhere = useTabGroupsElsewhere();
  const lastUp = useRef<string>(undefined);
  const asked = useRef<string>(undefined);

  /** The list as upkeep keeps it (`upkeptList`), written when it changes. */
  const keepList = () => {
    const listed = store.get(windowTabGroupsAtom) ?? [];
    const state = store.get(windowTabsAtom);
    const { kept, opening } = upkeptList(listed, state);
    for (const { group, href: tabHref } of opening) {
      windowTabs.openIn(screenTab(group, tabHref), { group, select: true });
    }
    if (kept.length !== listed.length) {
      store.set(
        windowTabGroupsAtom,
        tabGroupListCommand("unlistGroups", {
          groups: listed.filter((group) => !kept.includes(group)),
        }),
      );
    }
    return { kept, state };
  };

  const keep = useEffectEvent(() => {
    const screen = matchScreen(href);
    const isDraftAsked = asksForDraft(href);
    if (isDraftAsked && !draftsLoaded) {
      return;
    }
    const { kept, state } = keepList();
    // A chat or a draft asked for by its address, once per ask: a chat open
    // in a tab comes up there.
    if (screen.kind === "chat" || isDraftAsked) {
      if (asked.current === href) {
        return;
      }
      asked.current = href;
      if (screen.kind === "chat") {
        groups.revealChat(screen.chat, { replace: true });
      } else if (screen.kind === "inbox" && screen.draft !== undefined) {
        groups.openDraft(screen.draft, { replace: true });
      }
      return;
    }
    asked.current = undefined;
    const group = groupOfHref(href);
    if (group !== undefined) {
      if (!kept.includes(group)) {
        if (tabsIn(state, group).length === 0) {
          groups.moveOff(group, open);
          return;
        }
        store.set(
          windowTabGroupsAtom,
          tabGroupListCommand("listGroup", { group }),
        );
      }
      // One the window came to by its address alone, a launch's first above
      // all, is not kept as up yet (`goTo`).
      if (
        lastUp.current !== group &&
        (lastUp.current === undefined ||
          groups.lastUpBesides(undefined) !== group)
      ) {
        groups.noteUp(group);
      }
      lastUp.current = group;
      return;
    }
    const into =
      lastUp.current !== undefined &&
      open.some((entry) => entry.group === lastUp.current)
        ? lastUp.current
        : undefined;
    const back = into ?? groups.lastUpBesides(undefined) ?? open[0]?.group;
    if (screen.kind === "inbox") {
      if (back === undefined) {
        groups.make();
      } else {
        appTabs.navigate(groupHref(back), { replace: true });
      }
      return;
    }
    if (!isGroupScreenHref(href)) {
      if (!Object.hasOwn(LINK_ADDRESSES, screen.kind)) {
        return;
      }
      // A link address the window itself was sent to (a restored tab, a
      // script's goto) opens where it lives, as from any opener, and the
      // window stands on a group again, or at the screen the link names.
      const at = openLinkAddress(href);
      if (at !== undefined) {
        appTabs.navigate(at, { replace: true });
      } else if (back === undefined) {
        groups.make();
      } else {
        appTabs.navigate(groupHref(back), { replace: true });
      }
      return;
    }
    // A screen, or an address no screen answers, which its tab says.
    if (into === undefined) {
      groups.make({ href });
    } else {
      windowTabs.openOrFocusScreen(href, { group: into, select: true });
      appTabs.navigate(groupHref(into), { replace: true });
    }
  });
  useEffect(() => {
    keep();
  }, [href, drafts, draftsLoaded]);

  // A listed group left with no tabs by a change that came from anywhere,
  // main's word of an agent's close above all, which moves no address.
  const emptied = useAtomValue(listedWithNoTabsAtom);
  const leaveEmptied = useEffectEvent(() => {
    const { kept, state } = keepList();
    const group = groupOfHref(href);
    if (
      group !== undefined &&
      !kept.includes(group) &&
      tabsIn(state, group).length === 0
    ) {
      groups.moveOff(group, open);
    }
  });
  useEffect(() => {
    if (emptied !== "") {
      leaveEmptied();
    }
  }, [emptied]);

  // A tab that came into the Projects group from anywhere, which goes to a
  // group of its own.
  const projectsGroupTabs = useAtomValue(projectsGroupTabsAtom);
  const keepProjects = useEffectEvent(() => {
    groups.keepProjectsGroup();
  });
  useEffect(() => {
    if (projectsGroupTabs !== "") {
      keepProjects();
    }
  }, [projectsGroupTabs]);

  const isDeduped = useRef(false);
  useEffect(() => {
    if (isDeduped.current || elsewhere === undefined) {
      return;
    }
    isDeduped.current = true;
    const listed = store.get(windowTabGroupsAtom);
    const up = groupOfHref(href);
    const kept = listed?.filter(
      (group) => group === up || !elsewhere.includes(group),
    );
    if (listed && kept && kept.length !== listed.length) {
      store.set(
        windowTabGroupsAtom,
        tabGroupListCommand("unlistGroups", {
          groups: listed.filter((group) => !kept.includes(group)),
        }),
      );
    }
  }, [elsewhere, href, store]);
}
