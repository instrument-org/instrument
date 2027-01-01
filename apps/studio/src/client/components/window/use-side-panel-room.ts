import { usePageZoom } from "@/client/lib/page-zoom";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useHydrateAtoms } from "jotai/utils";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import {
  sidebarWidthAtom,
  sidePanelWidthAtom,
} from "@/client/atoms/tab-groups";
import { WINDOW_CARD_GAP } from "@/shared/constants";
import { type useWindowTabs } from "./window-tabs";
import {
  sidePanelRoomOf,
  sidesFitBesidePanel,
  splitOpensBesidePanel,
} from "./side-panel";
import {
  heldBackAtom,
  holdBackAtom,
  sidePanelRoomAtomOf,
  sidePanelRoomChangedAtom,
  sidesFitAtomOf,
  sidesResizingAtom,
  takePanelPickAcross,
} from "./side-panel-state";

/** The width a group and its side panel share: the window past the sidebar, less the ground on both sides of the card. */
function roomPastSidebar(sidebarWidth: number) {
  return window.innerWidth - sidebarWidth - 2 * WINDOW_CARD_GAP;
}

/**
 * Decides the side panel's room as the window is first rendered, so a window
 * too narrow for the panel opens without it. Called before anything reads
 * the room (`useSidePanel`); `useSidePanelRoom` decides from then on.
 */
export function useSidePanelRoomAtStart(isSidebarOpen: boolean) {
  const sidebarWidth = useAtomValue(sidebarWidthAtom);
  const panelWidth = useAtomValue(sidePanelWidthAtom);
  const room = roomPastSidebar(isSidebarOpen ? sidebarWidth : 0);
  useHydrateAtoms([
    [sidePanelRoomAtomOf(1), sidePanelRoomOf(room, panelWidth, 1)],
    [sidePanelRoomAtomOf(2), sidePanelRoomOf(room, panelWidth, 2)],
    [sidesFitAtomOf(1), sidesFitBesidePanel(room, panelWidth, 1)],
    [sidesFitAtomOf(2), sidesFitBesidePanel(room, panelWidth, 2)],
  ]);
}

export function useSidePanelRoom({
  groupUp,
  isSidebarOpen,
  windowTabs,
}: {
  groupUp: string | undefined;
  isSidebarOpen: boolean;
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const sidebarWidth = useAtomValue(sidebarWidthAtom);
  const sidePanelWidth = useAtomValue(sidePanelWidthAtom);
  // The side panel steps out of the way in a window too narrow for it beside
  // the group, and comes back as the window widens again. What moves the
  // group's room from outside it decides: a resize, a zoom, or the sidebar
  // opening or closing, and a resize or the sidebar only when it crosses the
  // line, so nudging the window in a narrow one leaves the panel be. A
  // second side opening or closing in the group up decides as the sidebar
  // does, so a chat opened beside a page takes the panel's room as it opens.
  // While the gutter between sides is dragged nothing decides, and the
  // drag's end decides as the sidebar does. Under
  // the line, sides too wide to fit beside the panel at all put it away
  // whatever caused it, even one the person showed. A split opening in the
  // group up puts its panel away for good where each side would get less
  // than a group of one side keeps beside it, unless the split is a pick
  // from the panel itself. The sidebar hiding brings back only a panel the
  // sidebar took the room of as it opened; any other is held back in the
  // group up, which takes the room, until the window is wide enough for the
  // panel and the sidebar both. The room is all the
  // window has past the sidebar, counted from the
  // sidebar's width rather than measured, so neither its slide nor the
  // panel's moves it, and the panel coming or going never changes the room
  // that decides it. Each time, the room is kept for a group of the other
  // count of sides as well, so a group of that count coming up draws its
  // panel in or out at once, with nothing left to decide after it is drawn.
  const zoom = usePageZoom();
  const groupUpSides =
    groupUp === undefined ? 1 : windowTabs.layoutOf(groupUp).sides.length;
  const otherSides = groupUpSides === 1 ? 2 : 1;
  const sidePanelRoomChanged = useSetAtom(sidePanelRoomChangedAtom);
  const setOtherSidePanelRoom = useSetAtom(sidePanelRoomAtomOf(otherSides));
  const setSidesFit = useSetAtom(sidesFitAtomOf(groupUpSides));
  const setOtherSidesFit = useSetAtom(sidesFitAtomOf(otherSides));
  const store = useStore();
  const holdBack = useSetAtom(holdBackAtom);
  const setHeldBack = useSetAtom(heldBackAtom);
  // Whether the panel is out of the way because the sidebar opened.
  const sidebarTookRoom = useRef(false);
  /** Whether the room as last decided shows the group up's panel beside it. */
  const isRoomy = () =>
    store.get(sidePanelRoomAtomOf(groupUpSides)) &&
    store.get(sidesFitAtomOf(groupUpSides));
  // The room as last read, by a resize or as the layout settled.
  const sidePanelRoomRead = useRef<boolean>(undefined);
  const readSidePanelRoom = useEffectEvent(() => {
    const room = roomPastSidebar(isSidebarOpen ? sidebarWidth : 0);
    return {
      fits: sidesFitBesidePanel(room, sidePanelWidth, groupUpSides),
      hasRoom: sidePanelRoomOf(room, sidePanelWidth, groupUpSides),
      opensSplit: splitOpensBesidePanel(room, sidePanelWidth),
      otherFits: sidesFitBesidePanel(room, sidePanelWidth, otherSides),
      otherHasRoom: sidePanelRoomOf(room, sidePanelWidth, otherSides),
    };
  });
  const isSidesResizing = useAtomValue(sidesResizingAtom);
  const decideSidePanelRoom = useEffectEvent((isCrossing: boolean) => {
    const read = readSidePanelRoom();
    if (isSidesResizing) {
      return;
    }
    const besideSidebar = roomPastSidebar(sidebarWidth);
    if (
      store.get(heldBackAtom).size > 0 &&
      sidePanelRoomOf(besideSidebar, sidePanelWidth, groupUpSides) &&
      sidesFitBesidePanel(besideSidebar, sidePanelWidth, groupUpSides)
    ) {
      setHeldBack(new Set<string>());
    }
    setSidesFit(read.fits);
    setOtherSidesFit(read.otherFits);
    setOtherSidePanelRoom(read.otherHasRoom);
    if (
      !isCrossing ||
      !read.fits ||
      read.hasRoom !== sidePanelRoomRead.current
    ) {
      sidePanelRoomChanged({ hasRoom: read.hasRoom, sides: groupUpSides });
    }
    sidePanelRoomRead.current = read.hasRoom;
    if (isRoomy()) {
      sidebarTookRoom.current = false;
    }
  });
  // As the window opens and as the app zooms, the room decides outright.
  useEffect(() => {
    decideSidePanelRoom(false);
  }, [zoom]);
  useEffect(() => {
    const resized = () => {
      decideSidePanelRoom(true);
    };
    window.addEventListener("resize", resized);
    return () => {
      window.removeEventListener("resize", resized);
    };
  }, []);
  const sidebarWasOpen = useRef(isSidebarOpen);
  /** Decides for the sidebar having opened or closed, once no gutter is dragged. Answers whether it had. */
  const sidebarMoved = useEffectEvent(() => {
    if (isSidesResizing || sidebarWasOpen.current === isSidebarOpen) {
      return false;
    }
    sidebarWasOpen.current = isSidebarOpen;
    const wasRoomy = isRoomy();
    const { fits, hasRoom } = readSidePanelRoom();
    const makesRoom = !wasRoomy && fits && hasRoom;
    if (
      makesRoom &&
      !sidebarTookRoom.current &&
      groupUp !== undefined &&
      windowTabs.groupOwn[groupUp]?.sidePanel === true
    ) {
      holdBack(groupUp);
    }
    decideSidePanelRoom(true);
    if (isSidebarOpen && wasRoomy && !isRoomy()) {
      sidebarTookRoom.current = true;
    }
    return true;
  });
  // Before the frame the sidebar's slide starts on, so a panel that trades
  // places with it starts its own slide on that frame too.
  useLayoutEffect(() => {
    sidebarMoved();
  }, [isSidebarOpen]);
  const putAwayForSplit = useEffectEvent((group: string) => {
    const read = readSidePanelRoom();
    const own = windowTabs.groupOwn[group];
    // The group for links keeps its panel as the person left it, out of the
    // way while there is no room for it.
    if (
      !read.opensSplit &&
      own?.sidePanel === true &&
      own.forOutsideLinks !== true
    ) {
      windowTabs.setGroupOwn(group, { sidePanel: undefined });
    }
  });
  const sidesWere = useRef({ group: groupUp, sides: groupUpSides });
  // Before the frame a side starts to open or close on, as for the sidebar.
  useLayoutEffect(() => {
    const before = sidesWere.current;
    sidesWere.current = { group: groupUp, sides: groupUpSides };
    if (groupUp !== undefined && before.group === groupUp) {
      const isPanelPick = takePanelPickAcross(groupUp);
      if (before.sides === 1 && groupUpSides === 2 && !isPanelPick) {
        putAwayForSplit(groupUp);
      }
    }
    if (before.sides !== groupUpSides) {
      decideSidePanelRoom(true);
    }
  }, [groupUp, groupUpSides]);
  const wasSidesResizing = useRef(isSidesResizing);
  useEffect(() => {
    if (wasSidesResizing.current && !isSidesResizing && !sidebarMoved()) {
      decideSidePanelRoom(true);
    }
    wasSidesResizing.current = isSidesResizing;
  }, [isSidesResizing]);
  // Anything else that moves the line is read without acting on it, so the
  // next resize acts only where it crosses; whether the sides fit holds at
  // once.
  useEffect(() => {
    const read = readSidePanelRoom();
    sidePanelRoomRead.current = read.hasRoom;
    setSidesFit(read.fits);
    setOtherSidesFit(read.otherFits);
  }, [setOtherSidesFit, setSidesFit, sidePanelWidth, sidebarWidth]);
}
