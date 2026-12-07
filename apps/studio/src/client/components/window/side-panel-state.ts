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
import { type GroupOwn, isNewChatTab } from "./tab-model";
import { useWindowTabs } from "./window-tabs";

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
 * Whether the window has room for the side panel beside the group up, which
 * the window decides as a resize, a zoom, the sidebar or the group up's
 * count of sides crosses the line (`sidePanelRoomOf`). Without room an open
 * panel steps out of the way and comes back once there is room again; one
 * shown without room floats.
 */
const sidePanelRoomAtom = atom(true);

/**
 * Whether the group up's sides fit at their narrowest beside the side panel
 * (`sidesFitBesidePanel`), kept as the window, the sidebar or the group up
 * changes. A panel without it is not shown beside the group; one the
 * person shows floats over it instead.
 */
export const sidesFitAtom = atom(true);

/**
 * Whether the gutter between two sides is being dragged. The window leaves
 * the panel's room undecided until the drag is over, so a rail the drag
 * pushes shut or brings back never brings the panel in or out under it.
 */
export const sidesResizingAtom = atom(false);

/** A panel the person showed while the window had no room for it, floating until the room changes. */
const shownWithoutRoomAtom = atom(false);

/** The window's room for the side panel changed: a panel shown without room for it follows the room again. */
export const sidePanelRoomChangedAtom = atom(
  null,
  (_get, set, hasRoom: boolean) => {
    set(sidePanelRoomAtom, hasRoom);
    set(shownWithoutRoomAtom, false);
  },
);

/** What a side panel shows: its sections, or one of them whole. */
export type SidePanelView = "apps" | "bookmarks" | "chats" | "home";

const viewByGroupAtom = atom<Readonly<Partial<Record<string, SidePanelView>>>>(
  {},
);

/** What a group's side panel shows, its sections until one is opened whole. */
export const sidePanelViewAtom = atomFamily((group: string) =>
  atom(
    (get) => get(viewByGroupAtom)[group] ?? "home",
    (get, set, view: SidePanelView) => {
      set(viewByGroupAtom, { ...get(viewByGroupAtom), [group]: view });
    },
  ),
);

/** Groups whose side panel lists every scheduled chat, past the first few. */
const scheduledWholeAtom = atom<ReadonlySet<string>>(new Set<string>());

/** Whether a group's side panel lists every scheduled chat in its Scheduled section. */
export const sidePanelScheduledWholeAtom = atomFamily((group: string) =>
  atom(
    (get) => get(scheduledWholeAtom).has(group),
    (get, set, update: SetStateAction<boolean>) => {
      const whole = new Set(get(scheduledWholeAtom));
      const isWhole =
        typeof update === "function" ? update(whole.has(group)) : update;
      if (isWhole) {
        whole.add(group);
      } else {
        whole.delete(group);
      }
      set(scheduledWholeAtom, whole);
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
 * close or the room changes. An extension's panel open in the tab up on the
 * side with the keyboard shows in it whatever the group left it at, as
 * Chrome shows one, and closing the panel closes that too.
 */
export function useSidePanel(group: string | undefined) {
  const windowTabs = useWindowTabs();
  const hasRoom = useAtomValue(sidePanelRoomAtom);
  const sidesFit = useAtomValue(sidesFitAtom);
  const [isShownWithoutRoom, setShownWithoutRoom] =
    useAtom(shownWithoutRoomAtom);
  const [view, setView] = useAtom(sidePanelViewAtom(group ?? ""));
  const setChatFilters = useSetAtom(sidePanelChatFiltersAtom(group ?? ""));
  const setSearchAsked = useSetAtom(sidePanelSearchAskedAtom(group ?? ""));
  const setScheduledWhole = useSetAtom(
    sidePanelScheduledWholeAtom(group ?? ""),
  );
  const layout = group === undefined ? undefined : windowTabs.layoutOf(group);
  const side = layout?.sides[layout.focused];
  const up = side?.tabs.find((tab) => tab.id === side.up);
  const extensionPanel = useExtensionSidePanelOf(
    up?.kind === "page" ? browserTargetOf(up.id) : undefined,
  );
  const isRoomy = hasRoom && sidesFit;
  const isGroupOpen =
    group !== undefined && isSidePanelOpen(windowTabs.groupOwn[group]);
  const isOpen =
    (group !== undefined && extensionPanel !== undefined) ||
    (isGroupOpen && isRoomy);
  const isFloating = !isOpen && isGroupOpen && !isRoomy && isShownWithoutRoom;
  // Put away, the panel opens next on its sections.
  const setOpen = (open: boolean) => {
    if (!open && extensionPanel) {
      closeExtensionSidePanel(extensionPanel.targetId);
    }
    if (group !== undefined) {
      setShownWithoutRoom(open && !isRoomy);
      windowTabs.setGroupOwn(group, { sidePanel: open });
      if (!open) {
        setView("home");
      }
    }
  };
  const openChats = ({
    focus = false,
    place,
    scheduled = false,
    search,
  }: ChatsAsk) => {
    if (scheduled) {
      setView("home");
      setScheduledWhole(true);
      setOpen(true);
      return;
    }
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
    /** Whether the panel is on screen, beside the group or floating over it. */
    isShown: isOpen || isFloating,
    /** Whether the panel shows an extension's page rather than the group's own sections. */
    showsExtension: extensionPanel !== undefined,
    setOpen,
    /** Puts a floating panel away and leaves the group's panel as it was. */
    dismissFloat: () => {
      setShownWithoutRoom(false);
    },
    /**
     * Keeps the panel open through a pick from it that lands in the tab
     * up, a new tab's included, which would otherwise put it away. A
     * floating panel goes once the pick lands (`SidePanelFloat`).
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
 * Sending from a new tab in a group of one side puts the group's side panel
 * away, since the chat is all the group shows now: one open over the new tab
 * closes, whether the group started with it or the person opened it. Beside
 * another side the panel stays as it was, since the chat took its room when
 * it opened, not when it sent. A pick from the panel itself keeps it open.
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
