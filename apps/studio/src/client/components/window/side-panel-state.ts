import { visitIdOf } from "@/shared/window/tab-history";
import { browserTargetOf } from "@instrument-org/workspace/client";
import {
  atom,
  type SetStateAction,
  useAtom,
  useAtomValue,
  useSetAtom,
} from "jotai";
import { atomFamily } from "jotai/utils";
import { useEffect, useEffectEvent, useRef } from "react";

import { type ChatsAsk, chatsAskAtom } from "./chats-ask";
import { type ChatFilters, NO_FILTERS } from "./chats";
import {
  closeExtensionSidePanel,
  useExtensionSidePanelOf,
} from "./extension-side-panel";
import { type GroupOwn, isNewChatTab } from "@/shared/window/tab-model";
import { dragAtom } from "./drag/session";
import { keptAtom } from "@/client/lib/kept-state";
import { useWindowTabs, windowTabsAtom } from "./window-tabs";

/**
 * Whether a group's side panel is open, as the person or the group's start
 * left it (`GroupOwn.sidePanel`): a group made as a new chat alone starts
 * with it open, and sending from that new tab puts it away while the group
 * has the one side.
 */
function isSidePanelOpen(own: GroupOwn | undefined): boolean {
  return own?.sidePanel === true;
}

/**
 * Whether the window has room for the side panel beside a group of `sides`
 * sides, which the window decides as a resize, a zoom, the sidebar or the
 * group up's count of sides crosses the line (`sidePanelRoomOf`). Without
 * room an open panel steps out of the way and comes back once there is room
 * again, unless it is held back (`heldBackAtom`); one shown without room floats. Kept for a group of either count,
 * so a group coming up draws its panel where the window's room leaves it.
 */
export const sidePanelRoomAtomOf = atomFamily((_sides: number) => atom(true));

/**
 * Whether a group's `sides` sides fit at their narrowest beside the side
 * panel (`sidesFitBesidePanel`), kept as the window, the sidebar or the
 * group up changes. A panel without it is not shown beside the group; one
 * the person shows floats over it instead.
 */
export const sidesFitAtomOf = atomFamily((_sides: number) => atom(true));

/**
 * Whether the gutter between two sides is being dragged. The window leaves
 * the panel's room undecided until the drag is over, so a rail the drag
 * pushes shut or brings back never brings the panel in or out under it.
 */
export const sidesResizingAtom = atom(false);

/** The group of one side that stands aside for the one a drop would make (`slot`), if any. */
const openingSideAtom = atom((get) => {
  const landing = get(dragAtom)?.landing;
  return landing?.kind === "side" && landing.slot !== undefined
    ? landing.group
    : undefined;
});

/** The groups whose panel the person showed while the window had no room for it, floating until the room changes. */
const shownWithoutRoomAtom = atom<ReadonlySet<string>>(new Set<string>());

/**
 * The groups whose panel stays out of the way though the window has room for
 * it: hiding the sidebar made that room, and the room goes to the group.
 * Showing the panel, or a window wide enough for it beside the sidebar too,
 * brings it back.
 */
export const heldBackAtom = atom<ReadonlySet<string>>(new Set<string>());

/** Holds a group's panel back (`heldBackAtom`), as the sidebar hides. One the person has floating is not held: it goes beside the group. */
export const holdBackAtom = atom(null, (get, set, group: string) => {
  if (!get(shownWithoutRoomAtom).has(group)) {
    set(heldBackAtom, new Set(get(heldBackAtom)).add(group));
  }
});

/** Lets a group's panel show wherever there is room for it again, as one is opened. */
export const releaseHeldBackAtom = atom(null, (get, set, group: string) => {
  if (get(heldBackAtom).has(group)) {
    const held = new Set(get(heldBackAtom));
    held.delete(group);
    set(heldBackAtom, held);
  }
});

/** The window's room for the side panel beside the group up, of `sides` sides, changed: a panel shown without room for it follows the room again. */
export const sidePanelRoomChangedAtom = atom(
  null,
  (get, set, { hasRoom, sides }: { hasRoom: boolean; sides: number }) => {
    set(sidePanelRoomAtomOf(sides), hasRoom);
    if (get(shownWithoutRoomAtom).size > 0) {
      set(shownWithoutRoomAtom, new Set<string>());
    }
  },
);

/** What a side panel shows: its sections, or one of them whole. */
const SIDE_PANEL_VIEWS = [
  "apps",
  "bookmarks",
  "chats",
  "home",
  "outsideLinks",
] as const;
export type SidePanelView = (typeof SIDE_PANEL_VIEWS)[number];

/**
 * Whether the side panel of the group for links from outside is open, as the
 * person last left it: a group a link makes starts with it so.
 */
export const outsideLinksPanelOpenAtom = keptAtom(
  "view",
  "outside-links-panel-open.v1",
  false,
);

/** What the side panel of the group for links shows, as the person last left it, through the panel put away, the group closed and a relaunch. */
const outsideLinksPanelViewAtom = keptAtom<SidePanelView>(
  "view",
  "outside-links-panel-view.v1",
  "home",
  (value, initial) =>
    SIDE_PANEL_VIEWS.find((view) => view === value) ?? initial,
);

const viewByGroupAtom = atom<Readonly<Partial<Record<string, SidePanelView>>>>(
  {},
);

/** What a group's side panel shows, its sections until one is opened whole; the group for links keeps its own (`outsideLinksPanelViewAtom`). */
export const sidePanelViewAtom = atomFamily((group: string) =>
  atom(
    (get) =>
      get(windowTabsAtom).groups?.[group]?.forOutsideLinks === true
        ? get(outsideLinksPanelViewAtom)
        : (get(viewByGroupAtom)[group] ?? "home"),
    (get, set, view: SidePanelView) => {
      if (get(windowTabsAtom).groups?.[group]?.forOutsideLinks === true) {
        set(outsideLinksPanelViewAtom, view);
      }
      set(viewByGroupAtom, { ...get(viewByGroupAtom), [group]: view });
    },
  ),
);

const chatFiltersByGroupAtom = atom<
  Readonly<Partial<Record<string, ChatFilters>>>
>({});

/** What a group's side panel narrows its chats to. */
export const sidePanelChatFiltersAtom = atomFamily((group: string) =>
  atom(
    (get) => get(chatFiltersByGroupAtom)[group] ?? NO_FILTERS,
    (get, set, update: SetStateAction<ChatFilters>) => {
      const byGroup = get(chatFiltersByGroupAtom);
      const next =
        typeof update === "function"
          ? update(byGroup[group] ?? NO_FILTERS)
          : update;
      set(chatFiltersByGroupAtom, { ...byGroup, [group]: next });
    },
  ),
);

/** Groups whose side panel puts the caret in its chat search once the search is drawn. */
const searchAskedByGroupAtom = atom<ReadonlySet<string>>(new Set<string>());

/**
 * Whether a group's side panel was asked to put the caret in its chat
 * search; setting it false says the search took it.
 */
export const sidePanelSearchAskedAtom = atomFamily((group: string) =>
  atom(
    (get) => get(searchAskedByGroupAtom).has(group),
    (get, set, isAsked: boolean) => {
      const asked = new Set(get(searchAskedByGroupAtom));
      if (isAsked) {
        asked.add(group);
      } else {
        asked.delete(group);
      }
      set(searchAskedByGroupAtom, asked);
    },
  ),
);

/** Takes the chats asked for (`showChatsInPanel`) to the side panel of `group`, the group up. */
export function useChatsAsks(group: string | undefined) {
  const ask = useAtomValue(chatsAskAtom);
  const setAsk = useSetAtom(chatsAskAtom);
  const { openChats } = useSidePanel(group);
  const take = useEffectEvent((taken: ChatsAsk) => {
    openChats(taken);
  });
  useEffect(() => {
    if (ask === null || group === undefined) {
      return;
    }
    setAsk(null);
    take(ask);
  }, [ask, group, setAsk]);
}

/** Groups whose up tab is changing to a pick from their side panel. */
const pickingIn = new Set<string>();

/** Groups whose side panel opened a pick across from its tab, which keeps the panel if the pick opens a split. */
const pickedAcrossIn = new Set<string>();

/** Notes a pick from `group`'s side panel opening across from its tab. */
export function notePanelPickAcross(group: string) {
  pickedAcrossIn.add(group);
}

/** Whether the last pick from `group`'s side panel opened across from its tab, forgetting it. */
export function takePanelPickAcross(group: string): boolean {
  return pickedAcrossIn.delete(group);
}

/**
 * A group's side panel, shown or not, and the way to open or close it there.
 * Beside the group while the window has room for it; opened without room, it
 * floats over the group's far edge instead (`isFloating`) until a pick, a
 * close or the room changes. An extension's panel beside the tab up on the
 * side with the keyboard shows in it whatever the group left it at, as
 * Chrome shows one, and closing the panel closes that too.
 */
export function useSidePanel(group: string | undefined) {
  const windowTabs = useWindowTabs();
  const [shownWithoutRoom, setShownWithoutRoomIn] =
    useAtom(shownWithoutRoomAtom);
  const isShownWithoutRoom = group !== undefined && shownWithoutRoom.has(group);
  const setShownWithoutRoom = (isShown: boolean) => {
    if (group === undefined) {
      return;
    }
    setShownWithoutRoomIn((previous) => {
      if (isShown === previous.has(group)) {
        return previous;
      }
      const next = new Set(previous);
      if (isShown) {
        next.add(group);
      } else {
        next.delete(group);
      }
      return next;
    });
  };
  const heldBack = useAtomValue(heldBackAtom);
  const isHeldBack = group !== undefined && heldBack.has(group);
  const releaseHeldBack = useSetAtom(releaseHeldBackAtom);
  const [view, setView] = useAtom(sidePanelViewAtom(group ?? ""));
  const setChatFilters = useSetAtom(sidePanelChatFiltersAtom(group ?? ""));
  const setSearchAsked = useSetAtom(sidePanelSearchAskedAtom(group ?? ""));
  const layout = group === undefined ? undefined : windowTabs.layoutOf(group);
  // A side about to be made counts, so the panel steps out for it with the
  // side that stands aside.
  const isOpening = useAtomValue(openingSideAtom) === group;
  const sides =
    group !== undefined && isOpening ? 2 : (layout?.sides.length ?? 1);
  const hasRoom = useAtomValue(sidePanelRoomAtomOf(sides));
  const sidesFit = useAtomValue(sidesFitAtomOf(sides));
  const side = layout?.sides[layout.focused];
  const up = side?.tabs.find((tab) => tab.id === side.up);
  const upTarget =
    up?.kind === "page" ? browserTargetOf(visitIdOf(up)) : undefined;
  const extensionPanel = useExtensionSidePanelOf(upTarget);
  const isRoomy = hasRoom && sidesFit;
  const isGroupOpen =
    group !== undefined && isSidePanelOpen(windowTabs.groupOwn[group]);
  const isOpen =
    (group !== undefined && extensionPanel !== undefined) ||
    (isGroupOpen && isRoomy && !isHeldBack);
  const isFloating = !isOpen && isGroupOpen && !isRoomy && isShownWithoutRoom;
  const setLinksPanelOpen = useSetAtom(outsideLinksPanelOpenAtom);
  const isForLinks =
    group !== undefined && windowTabs.groupOwn[group]?.forOutsideLinks === true;
  // Put away, the panel opens next on its sections, but for the group for
  // links, whose panel opens as it was left.
  const setOpen = (open: boolean) => {
    if (!open && extensionPanel && upTarget) {
      closeExtensionSidePanel(upTarget);
    }
    if (group !== undefined) {
      setShownWithoutRoom(open && !isRoomy);
      releaseHeldBack(group);
      windowTabs.setGroupOwn(group, { sidePanel: open });
      if (isForLinks) {
        setLinksPanelOpen(open);
      } else if (!open) {
        setView("home");
      }
    }
  };
  const openChats = ({ focus = false, place, search }: ChatsAsk) => {
    setView("chats");
    setChatFilters({
      ...NO_FILTERS,
      ...(place === undefined ? {} : { place }),
      search: search ?? "",
    });
    if (focus) {
      setSearchAsked(true);
    }
    setOpen(true);
  };
  return {
    isFloating,
    isOpen,
    /** Whether the group stands open for a side a drop would make. */
    isSplitOpening: isOpening,
    /** Whether the panel is on screen, beside the group or floating over it. */
    isShown: isOpen || isFloating,
    /** Whether the panel shows an extension's page rather than the group's own sections. */
    showsExtension: extensionPanel !== undefined,
    setOpen,
    /**
     * Keeps the panel open through a pick from it that lands in the tab
     * up, a new tab's included, which would otherwise put it away. A
     * floating panel closes once the pick lands (`SidePanelFloat`).
     */
    keepForPick: () => {
      if (group !== undefined) {
        pickingIn.add(group);
        windowTabs.setGroupOwn(group, { sidePanel: true });
      }
    },
    /** Opens the panel on the group's chats, every chat or the ones `ask` narrows to. */
    openChats,
    /**
     * Shows every chat in the group's panel, or puts the panel away when it
     * shows them already.
     */
    showChats: () => {
      if ((isOpen || isFloating) && view === "chats") {
        setOpen(false);
        return;
      }
      openChats({});
    },
  };
}

/**
 * Sending from a new tab in a group of one side, or the new tab going to a
 * page, puts the group's side panel away, since what it went to is all the
 * group shows now: one open over the new tab closes, whether the group
 * started with it or the person opened it. A new tab that becomes a page is
 * a tab of a new id in its place, so the tab is followed by its strip key.
 * Beside another side the panel stays as it was, since the chat took its
 * room when it opened, not when it sent. A pick from the panel itself keeps
 * it open, and the group for links keeps its panel as the person left it.
 */
export function useSidePanelUpkeep(group: string | undefined) {
  const windowTabs = useWindowTabs();
  const layout = group === undefined ? undefined : windowTabs.layoutOf(group);
  const side = layout?.sides[layout.focused];
  const up = side?.tabs.find((tab) => tab.id === side.up);
  const upId = up?.id;
  const isNew = up !== undefined && isNewChatTab(up);
  const where =
    up === undefined ? undefined : up.kind === "screen" ? up.href : up.url;
  const was = useRef<{ id: string; isNew: boolean } | undefined>(undefined);
  const sent = useEffectEvent((at: string) => {
    if (
      windowTabs.groupOwn[at]?.sidePanel === true &&
      windowTabs.groupOwn[at].forOutsideLinks !== true &&
      windowTabs.layoutOf(at).sides.length === 1
    ) {
      windowTabs.setGroupOwn(at, { sidePanel: undefined });
    }
  });
  useEffect(() => {
    const before = was.current;
    was.current = upId === undefined ? undefined : { id: upId, isNew };
    if (group === undefined || before === undefined) {
      return;
    }
    const picked = pickingIn.delete(group);
    if (!picked && before.isNew && !isNew && before.id === upId) {
      sent(group);
    }
  }, [group, isNew, upId, where]);
}
