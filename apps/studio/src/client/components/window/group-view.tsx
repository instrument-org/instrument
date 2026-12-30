import { isPageElement } from "@/client/lib/page-element";
import { TabGroupIcon } from "@/client/components/icons/tab-group-icon";
import { TOOLBAR_ICON_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { MOVE_TO_NEW_TAB_GROUP } from "@instrument-org/workspace/client";
import { ArrowsLeftRightIcon } from "@phosphor-icons/react/ArrowsLeftRight";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { visitIdOf } from "@/shared/window/tab-history";
import { newTabHrefOn } from "@/shared/window/beside-chat";
import { sidebarOpenAtom, sidePanelWidthAtom } from "@/client/atoms/tab-groups";
import { sidebarLayoutWidthAtom } from "@/client/atoms/window";
import { type WindowTab } from "@/shared/window/window-tab";
import { SCREEN_UP, sideShowingPage } from "@/client/lib/keyboard-place";
import { usePointerHold } from "@/client/lib/page-pointer";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { XIcon } from "@phosphor-icons/react/X";
import { ResizeHandle } from "@/client/components/resize-handle";
import {
  ActiveTabProvider,
  useIsActiveTab,
  useTabId,
} from "@/client/hooks/use-active-tab";
import {
  onPagePress,
  pageHoldingKeyboard,
  takeKeyboardOnArrival,
} from "@/client/lib/page-keyboard";
import {
  dropCaretOutside,
  keepCaretOnKeyboardSide,
  placeCaretAfterPress,
  setHomeFocus,
} from "@/client/lib/keyboard-home";
import { placeSlotsAgain } from "@/client/hooks/use-browser-slot";
import {
  heldThroughSlides,
  holdPageWidths,
  holdThroughSlides,
} from "@/client/lib/page-width-hold";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { browserTargetOf } from "@instrument-org/workspace/client";
import { emulatedDevicesAtom } from "@/client/lib/emulated-devices";
import { useQueryClient } from "@tanstack/react-query";
import { noop } from "radashi";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { motion } from "motion/react";
import {
  type ComponentProps,
  type CSSProperties,
  memo,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { type PageChromeSlots, withAgentLayoutWidth } from "./browser-tabs";
import {
  type ChosenAhead,
  pageCoverNow,
  pagesToSwap,
  pressedAhead,
  selectPressedTab,
} from "./page-press";
import { tabCarryViewAtom } from "./tab-carry-view";
import { useWindow } from "./context";
import {
  groupArrivalAtom,
  hasArrivalLapsed,
  isArrivalOf,
  settleGroupIn,
  washArrival,
} from "./group-arrival";
import { GroupItem } from "./group-item";
import { isKeptScreen, keptScreensAtom, withoutClosed } from "./kept-screens";
import { GroupNameChip } from "./group-name-chip";
import { GroupProjectMark } from "./group-project-mark";
import { SidebarToggle } from "./inbox-toggle";
import { pagePlacementAtom, sideKey } from "./page-placement";
import {
  OneTabMenu,
  OneTabPlaceItems,
  PaneTabs,
  type SplitMenuActions,
} from "./pane-tabs";
import { useMoveTabToGroup } from "./move-to-group";
import { PaneTopContext } from "./pane-top";
import { SideErrorBoundary } from "./side-error-boundary";
import { TabRowControl } from "./tab-location-row";
import {
  pressSideGripper,
  pressSideTab,
  useLiftedSide,
  useSidePagesTarget,
  useSideStrip,
  useStripLandsHere,
  useStripTarget,
} from "./drag/use-group-drag";
import { RecentlyClosedMenu } from "./recently-closed-menu";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { ShellContext, useShell } from "./shell-context";
import { useSideCaret } from "./use-side-caret";
import { useSideMotion } from "./side-motion";
import { dragAtom } from "./drag/session";
import { heldTabsOf, tabsOfHeldGroup, tabsOfHeldSide } from "./drag/held-tabs";
import { useSideGlide } from "./use-side-glide";
import { windowTabGroupsAtom } from "./open-groups";
import { useTabGroupActions } from "./tab-groups";
import { useGroupTabMoves } from "./tab-drag";
import {
  type GroupLayout,
  type GroupSide,
  chatSideOfTwo,
  groupLayoutOf,
  selectedTabIn,
  sizedAs,
} from "@/shared/window/tab-model";
import { ShowSidePanelControl } from "./side-panel";
import { NO_OPENERS, nextUpAfter } from "@/shared/window/tab-openers";
import {
  sidePanelRoomAtomOf,
  sidesFitAtomOf,
  sidesResizingAtom,
  useSidePanel,
} from "./side-panel-state";
import {
  type GutterPushes,
  gutterPushesAt,
  gutterSettledAt,
  leftWidthAt,
  pushedRails,
  scrollToShow,
  shareAt,
  chatWidthCss,
  keptSplitAt,
  SIDE_WIDTH_MIN,
  sideShare,
  sideWidthCss,
} from "@/shared/window/side-widths";
import { WINDOW_CARD, WINDOW_CARD_GAP } from "./window-frame";
import {
  groupOnScreenAtom,
  HeldTabsContext,
  heldTabsAtomOf,
  newScreenId,
  useGroupLayout,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";
import {
  heldHintAtom,
  tabChordLabel,
  tabChordNumbers,
} from "./held-chord-hints";

/**
 * One tab group, as the window's tab shows it: one side or two, each a card
 * of its own with its tabs across its head, the toolbar and bookmarks under
 * them, and what its tab up shows. A chat is a tab like any other, on
 * either side. Two sides share the row by the gutter between them, which
 * stops at each side's narrowest; past that the group scrolls sideways.
 * The keyboard is on one side at a time: a press anywhere in a side, its
 * page included, takes it there.
 */
export function GroupView({ group }: { group: string | undefined }) {
  const isActive = useIsActiveTab();
  const { allTabs } = useWindowTabs();
  const [kept, setKept] = useAtom(keptScreensAtom);
  useEffect(() => {
    const open = new Set(allTabs.map((tab) => tab.id));
    setKept((current) => withoutClosed(current, open));
  }, [allTabs, setKept]);
  // The groups with a screen kept stay drawn behind the one up, each where
  // it was first drawn: a group moved among them would be taken out of the
  // document and put back, and lose where its screens were scrolled.
  const keptGroups = new Set(
    allTabs.flatMap((tab) =>
      tab.group !== undefined && kept.includes(tab.id) && isKeptScreen(tab)
        ? [tab.group]
        : [],
    ),
  );
  const [drawn, setDrawn] = useState<readonly string[]>([]);
  const wanted = [
    ...drawn.filter((each) => each === group || keptGroups.has(each)),
    ...[...(group === undefined ? [] : [group]), ...keptGroups].filter(
      (each, index, all) =>
        !drawn.includes(each) && all.indexOf(each) === index,
    ),
  ];
  if (
    wanted.length !== drawn.length ||
    wanted.some((each, index) => each !== drawn[index])
  ) {
    setDrawn(wanted);
  }
  useEffect(() => {
    rpcClient.window.noteDrawn
      .call({ drawnGroups: wanted.length, keptScreens: kept.length })
      .catch(() => {
        // A count for the log alone; the next change sends a fresh one.
      });
  }, [wanted.length, kept.length]);
  // A group asked for from outside the window, or by ⌘N, settles in in the
  // commit that brings it up, before its first frame, and one from outside
  // washes its row, and its tab where it does not settle. A mark no group
  // came up for in time lapses unplayed, so a switch made in the window
  // later never takes it.
  const rootRef = useRef<HTMLDivElement>(null);
  const [arrival, setArrival] = useAtom(groupArrivalAtom);
  const store = useStore();
  useLayoutEffect(() => {
    if (!isActive || arrival === null) {
      return;
    }
    const now = performance.now();
    if (!isArrivalOf(arrival, group, now)) {
      if (hasArrivalLapsed(arrival, now)) {
        setArrival(null);
      }
      return;
    }
    setArrival(null);
    if (group === undefined) {
      return;
    }
    const up = rootRef.current?.querySelector<HTMLElement>(
      ":scope > [data-group-up]",
    );
    if (up && arrival.settles) {
      settleGroupIn(up, group);
    }
    if (arrival.kind === "outside") {
      const tab = arrival.settles
        ? undefined
        : selectedTabIn(store.get(windowTabsAtom), group);
      washArrival(group, tab === undefined ? undefined : tab.id);
    }
  }, [arrival, group, isActive, setArrival, store]);
  return (
    <div
      ref={rootRef}
      className={
        group === undefined
          ? "relative flex min-h-0 min-w-0 flex-1"
          : GROUP_GROUNDS
      }
      // The group draws its own cards, so the window's card stands back.
      {...(isActive && group !== undefined ? { "data-own-cards": "" } : {})}
    >
      {wanted.map((each) => {
        const isUp = each === group;
        return (
          <div
            // Invisible and transparent with its contents skipped, as a
            // window tab behind the one up is: a screen out of sight keeps
            // its box and where it was scrolled, and is laid out again only
            // as it comes up, so a rail sliding lays out the group up alone.
            // A group behind stays mounted with its effects running: a file's
            // editor keeps its caret and undo, a film keeps playing, and
            // Files keeps where it was scrolled. Hidden under `Activity`, its
            // effects would be cleaned up, which closes a file's editor
            // (kept-screens.browser.test.tsx).
            className={cn(
              "absolute inset-0 flex min-h-0 min-w-0",
              !isUp && "skip-contents invisible opacity-0",
            )}
            inert={!isUp}
            key={each}
            {...(isUp ? { "data-group-up": "" } : {})}
          >
            <DrawnGroup group={each} isActive={isActive} isUp={isUp} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * A group as it is drawn: the one up reads the window as it is, and one kept
 * drawn behind it reads the window as it stood for that group, its tabs
 * changing only as its own do (`heldTabsAtomOf`) and the window's shell as it
 * was when the group was last up. Nothing done in another group draws a
 * group out of sight again, as a browser draws nothing of a tab behind the
 * one in front.
 *
 * Kept by hand (`memo`): the window draws one per group in a loop the React
 * Compiler keeps nothing of, on every change to its tabs.
 */
const DrawnGroup = memo(function DrawnGroup({
  group,
  isActive,
  isUp,
}: {
  group: string;
  /** Whether the window's tab is the one in front. */
  isActive: boolean;
  isUp: boolean;
}) {
  const held = useMemo(() => heldTabsAtomOf(group), [group]);
  const shell = useShell();
  const [shellWhenUp, setShellWhenUp] = useState(shell);
  if (isUp && shellWhenUp !== shell) {
    setShellWhenUp(shell);
  }
  return (
    <HeldTabsContext value={isUp ? null : held}>
      <ShellContext value={isUp ? shell : shellWhenUp}>
        <ActiveTabProvider isActive={isActive && isUp}>
          <GroupSides group={group} isUp={isUp} />
        </ActiveTabProvider>
      </ShellContext>
    </HeldTabsContext>
  );
});

/** How wide the focused side's line (`FOCUSED_SIDE`) is, in layout px, outside its card. */
const FOCUSED_SIDE_LINE = 2;

/** Scrolls a group's row the least that shows the side with the keyboard, its line included. */
function showSideWithKeyboard(scroller: HTMLElement) {
  const side = scroller.querySelector<HTMLElement>(
    "[data-group-side][data-keyboard]",
  );
  if (!side) {
    return;
  }
  scroller.scrollLeft = scrollToShow({
    end: side.offsetLeft + side.offsetWidth + FOCUSED_SIDE_LINE,
    scroll: scroller.scrollLeft,
    start: side.offsetLeft - FOCUSED_SIDE_LINE,
    view: scroller.clientWidth,
  });
}

/** The sides of a group in their row, the gutter between, scrolling sideways below their narrowest. */
function GroupSides({
  group,
  isUp,
}: {
  group: string;
  /** Whether the group is the one on screen, rather than kept drawn behind it. */
  isUp: boolean;
}) {
  const windowTabs = useWindowTabs();
  const store = useStore();
  const layout = useGroupLayout(group);
  const [dragged, setDragged] = useState<number>();
  // The share a drag last reached, read as it ends: the handle keeps the
  // callbacks of the render the press began in, so `dragged` there is stale.
  const draggedNow = useRef<number>(undefined);
  /** The room `draggedNow` is a share of, once the rails the drag holds shut have gone. */
  const draggedRoom = useRef(0);
  const rowRef = useRef<HTMLDivElement>(null);
  // The pages let the pointer pass while the gutter is held.
  const gutterHold = usePointerHold("tab-held");
  const scrollerRef = useRef<HTMLDivElement>(null);
  const isTwo = layout.sides.length === 2;
  const sidePanel = useSidePanel(group);
  const [isSidebarOpen, setSidebarOpen] = useAtom(sidebarOpenAtom);
  const sidePanelWidth = useAtomValue(sidePanelWidthAtom);
  const setSidesResizing = useSetAtom(sidesResizingAtom);
  // The gutter dragged past a side's floor pushes the rail beyond it shut,
  // and dragged back to the floor brings it back (`pushedRails`): where, read
  // at the press, and which rails the drag holds shut.
  const push = useRef<{
    at: GutterPushes;
    pushed: { left: boolean; right: boolean };
  }>(undefined);
  useEffect(
    () => () => {
      setSidesResizing(false);
    },
    [setSidesResizing],
  );
  const own = windowTabs.groupOwn[group];
  // A group that only ever shows one page takes nothing dropped on it.
  const takesDrops = own?.showsOnly === undefined;
  useSidePagesTarget({
    group,
    isOn: useIsActiveTab() && takesDrops,
    layout,
    newSlot: (held, side) => {
      // The side panel steps out for a second side it has no room beside.
      const panelLeaves =
        sidePanel.isOpen &&
        !sidePanel.showsExtension &&
        !(store.get(sidePanelRoomAtomOf(2)) && store.get(sidesFitAtomOf(2)));
      const row =
        (rowRef.current?.offsetWidth ?? 0) +
        (panelLeaves ? sidePanelWidth : 0) -
        WINDOW_CARD_GAP;
      if (row < SIDE_WIDTH_MIN * 2) {
        return undefined;
      }
      const state = store.get(windowTabsAtom);
      const [lone] = layout.sides;
      const loneUp =
        held.kind === "tab" && held.group === group && lone
          ? nextUpAfter(lone.tabs, held.id, state.openers ?? NO_OPENERS)
          : lone?.tabs.find((tab) => tab.id === lone.up);
      const { front } =
        held.kind === "group"
          ? tabsOfHeldGroup(held, state)
          : held.kind === "side"
            ? tabsOfHeldSide(held, groupLayoutOf(state, held.group))
            : {};
      const [brought] =
        front === undefined
          ? heldTabsOf(held, state.tabs)
          : state.tabs.filter((tab) => tab.id === front);
      const beside = sizedAs(loneUp);
      // A tab of another window, and a link still to name its address, as a page.
      const made = brought ? sizedAs(brought) : "page";
      const left = leftWidthAt(
        sideShare({
          chatSide:
            side === 0
              ? chatSideOfTwo(made, beside)
              : chatSideOfTwo(beside, made),
          room: row,
          share: undefined,
        }),
        row,
      );
      const width = side === 0 ? left : row - left;
      return { beside: row - width, width };
    },
    scroller: () => scrollerRef.current,
  });

  // The row's width, which the gutter stands along.
  const [rowWidth, setRowWidth] = useState(0);
  // A split's places through a rail's slide: where the slide found the left
  // side and the row, and where it leaves them. `splitSlideStart` is the
  // one being read, which becomes `splitSlide` once it holds the places.
  const splitSlideStart = useRef<SplitSlide>(undefined);
  const splitSlide = useRef<SplitSlide>(undefined);
  /** The slide that has landed and still holds the places, until they are drawn at rest. */
  const splitSlideLanding = useRef<SplitSlide>(undefined);
  /** The frame that looks next at whether they are. */
  const splitLandingFrame = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(splitLandingFrame.current);
    },
    [],
  );
  // Measured before the first paint: where the gutter stands depends on it.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    setRowWidth(row.offsetWidth);
    const observer = new ResizeObserver(() => {
      // Through a rail's slide the sides follow the row without it.
      if (!splitSlide.current) {
        setRowWidth(row.offsetWidth);
      }
    });
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, []);
  // The side with the keyboard is in view when a group comes up in the row
  // and as the row's view changes width (a zoom, the window, the sidebar), as
  // a page keeps what has the keyboard in view.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller) {
      showSideWithKeyboard(scroller);
    }
  }, [group]);
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    const observer = new ResizeObserver(() => {
      showSideWithKeyboard(scroller);
    });
    observer.observe(scroller);
    return () => {
      observer.disconnect();
    };
  }, []);
  /** The room the two sides share past the gutter, in layout px, as last measured. */
  const room = Math.max(rowWidth - WINDOW_CARD_GAP, 0);
  /** The same room measured now, for a drag. */
  const roomNow = () =>
    (rowRef.current?.offsetWidth ?? rowWidth) - WINDOW_CARD_GAP;
  // A drag under way stands at its share, over the width a drag kept.
  const sideWidth = dragged === undefined ? own?.sideWidth : undefined;
  const shareOfTwo = sideShare({
    chatSide: own?.chatSide,
    room,
    share: dragged ?? own?.share,
    sideWidth,
  });
  // A side closing shrinks from where it stood, which the group forgets as
  // it goes back to one side.
  const [lastShare, setLastShare] = useState(shareOfTwo);
  if (isTwo && lastShare !== shareOfTwo) {
    setLastShare(shareOfTwo);
  }
  const share = isTwo ? shareOfTwo : lastShare;
  /** Where the gap between the sides is laid out, from the row's left. */
  const gutterAt = leftWidthAt(share, room);
  const motionSides = useSideMotion(group, layout);
  const isMoving =
    motionSides.entering.size > 0 || motionSides.leaving.length > 0;
  // A gutter taken away mid-drag never hears its release.
  const hasGutter = isTwo && !isMoving;
  useEffect(() => {
    if (!hasGutter) {
      push.current = undefined;
      setSidesResizing(false);
      gutterHold.letGo();
    }
  }, [gutterHold, hasGutter, setSidesResizing]);
  /** How much of the row a side at `at` takes of two, the left one taking `left`. */
  const growOf = (at: 0 | 1, left = share) => (at === 0 ? left : 1 - left);
  /** A side's width in two, as it stands once the row settles. */
  const widthAt = (at: 0 | 1) => {
    const left = leftWidthAt(share, room);
    return at === 0 ? left : room - left;
  };
  // A side held by its gripper is out of its place, and the other shows in
  // that place while it is held over the other's own, as letting go leaves
  // them.
  const liftedSide = useLiftedSide(group, layout);
  const lifted = isUp && hasGutter ? liftedSide : undefined;
  const isTraded = lifted?.isOverOther === true;
  /** Where a side stands in the row, from its left, as laid out or traded with the other. */
  const leftOf = (at: 0 | 1, traded: boolean) =>
    (at === 0) === traded ? widthAt(at === 0 ? 1 : 0) + WINDOW_CARD_GAP : 0;
  const staying = lifted && (lifted.side === 0 ? 1 : 0);
  const stayingKey =
    staying === undefined ? undefined : motionSides.keys[staying];
  useSideGlide({
    row: rowRef,
    stays:
      staying === undefined || stayingKey === undefined
        ? undefined
        : {
            at: staying,
            key: stayingKey,
            laidOutAt: leftOf(staying, false),
            showsAt: leftOf(staying, isTraded),
          },
  });
  // A lone side stands aside for the side that letting go would make, at
  // once and at the width it keeps, as a side opens anywhere: a page laid
  // out for its new width inside a card still sliding there reads as two
  // moves.
  const drag = useAtomValue(dragAtom);
  const landing = drag?.landing;
  const isLone = isUp && !isTwo && !isMoving;
  const opening =
    isLone &&
    landing?.kind === "side" &&
    landing.group === group &&
    landing.slot !== undefined
      ? { ...landing.slot, side: landing.side }
      : undefined;
  const isOpeningAt = opening?.side;
  useLayoutEffect(() => {
    placeSlotsAgain();
  }, [isOpeningAt]);
  // The place left for what is held: a split's side, or the one it makes.
  const slot = lifted
    ? {
        left: leftOf(lifted.side, isTraded),
        width: widthAt(lifted.side),
      }
    : opening && {
        left: opening.side === 0 ? 0 : opening.beside + WINDOW_CARD_GAP,
        width: opening.width,
      };
  // The sides as drawn, in their places, with a side closing still in its
  // place as it shrinks away.
  const drawnSides: {
    at: 0 | 1;
    key: number;
    leaving: boolean;
    side?: GroupSide;
  }[] = layout.sides.map((side, index) => ({
    at: index === 1 ? 1 : 0,
    key: motionSides.keys[index] ?? index,
    leaving: false,
    side,
  }));
  for (const gone of motionSides.leaving) {
    drawnSides.splice(gone.at === 0 ? 0 : drawnSides.length, 0, {
      at: gone.at,
      key: gone.key,
      leaving: true,
    });
  }
  // A rail's slide takes a split through with its pages (`SlidePart`). The
  // sides' shares follow the row's width in script, a frame behind it, so
  // through a slide the left side's width is set against the row's own
  // width instead, on a line from where the slide finds it to where it
  // leaves it (`SIDE_PLACE_HELD`): the sides move with the row on every frame,
  // and no render has to keep up. A side that opens as the slide starts (the
  // side panel stepping out for it) comes in from the row's end with it,
  // rather than taking its share of a row that has yet to widen.
  const enteringAt =
    motionSides.leaving.length === 0 && motionSides.entering.size === 1
      ? drawnSides.findIndex((each) => motionSides.entering.has(each.key))
      : -1;
  const placesOfTwo = useEffectEvent(() => {
    const row = rowRef.current;
    const [left, right] =
      row && isUp && isTwo && (!isMoving || enteringAt !== -1)
        ? [...row.children].filter((each) => each instanceof HTMLElement)
        : [];
    return row && left && right ? { left, right, row } : undefined;
  });
  /** The left side's share of a row as wide as `row` is now. */
  const leftShareIn = useEffectEvent((row: HTMLElement) =>
    sideShare({
      chatSide: own?.chatSide,
      room: Math.max(row.offsetWidth - WINDOW_CARD_GAP, 0),
      share: dragged ?? own?.share,
      sideWidth,
    }),
  );
  /** The left place's width less the gap it carries, which passes to the right one as a side opening on the left lands. */
  const leftWidthOf = useEffectEvent(
    (left: HTMLElement) =>
      widthOf(left) - (enteringAt === 0 ? WINDOW_CARD_GAP : 0),
  );
  const startSplitSlide = useEffectEvent(() => {
    const places = placesOfTwo();
    if (!places) {
      splitSlideStart.current = undefined;
      return;
    }
    const row = widthOf(places.row);
    const isOpening = enteringAt !== -1 && !splitSlide.current;
    splitSlideStart.current = {
      left: isOpening
        ? enteringAt === 0
          ? -WINDOW_CARD_GAP
          : row
        : leftWidthOf(places.left),
      leftAtEnd: 0,
      row,
      rowAtEnd: 0,
    };
  });
  const layOutSplitAtSlideEnd = useEffectEvent(() => {
    const places = placesOfTwo();
    const slide = splitSlideStart.current;
    if (!places || !slide) {
      return () => {};
    }
    const { left, right, row } = places;
    const shareAtEnd = leftShareIn(row);
    // Out of a slide this one takes over, for the read.
    const held = [left, right].map((place) => ({
      flexGrow: place.style.flexGrow,
      slideHeld: place.dataset.slideHeld,
    }));
    for (const [at, place] of [left, right].entries()) {
      delete place.dataset.slideHeld;
      place.style.flexGrow = String(at === 0 ? shareAtEnd : 1 - shareAtEnd);
    }
    slide.leftAtEnd = leftWidthOf(left);
    slide.rowAtEnd = widthOf(row);
    return () => {
      for (const [at, place] of [left, right].entries()) {
        place.style.flexGrow = held[at]?.flexGrow ?? "";
        const slideHeld = held[at]?.slideHeld;
        if (slideHeld !== undefined) {
          place.dataset.slideHeld = slideHeld;
        }
      }
    };
  });
  const holdSplitThroughSlide = useEffectEvent(() => {
    const places = placesOfTwo();
    const slide = splitSlideStart.current;
    // A slide that leaves the row as it is (a rail inside a page) moves
    // nothing, and leaves a hold under way as it stands.
    if (!places || !slide || slide.rowAtEnd === slide.row) {
      return;
    }
    const { left, right, row } = places;
    splitSlide.current = slide;
    splitSlideLanding.current = undefined;
    cancelAnimationFrame(splitLandingFrame.current);
    const perRowPixel =
      (slide.leftAtEnd - slide.left) / (slide.rowAtEnd - slide.row);
    left.style.setProperty(
      "--slide-basis",
      `calc(${slide.left}px + (100% - ${slide.row}px) * ${perRowPixel} + var(--slide-gap, 0px))`,
    );
    left.dataset.slideHeld = "fixed";
    right.dataset.slideHeld = "rest";
    row.dataset.slideHeld = "row";
  });
  const letSplitGo = useEffectEvent(() => {
    const slide = splitSlide.current;
    const row = rowRef.current;
    splitSlide.current = undefined;
    if (!slide || !row) {
      return;
    }
    splitSlideLanding.current = slide;
    setRowWidth(row.offsetWidth);
    const shareAtRest = leftShareIn(row);
    // The places stay held until they are drawn with the shares the row's
    // width gives now, a frame or two on: let go sooner, they stand for
    // those frames at the shares the slide started from.
    let framesLeft = 12;
    const letGoOnceDrawn = () => {
      if (splitSlideLanding.current !== slide) {
        return;
      }
      framesLeft -= 1;
      const held = [...row.children].flatMap((each) =>
        each instanceof HTMLElement && each.dataset.slideHeld !== undefined
          ? [each]
          : [],
      );
      const isDrawn = held.every(
        (place) =>
          Math.abs(
            Number(place.style.flexGrow) -
              (place.dataset.slideHeld === "fixed"
                ? shareAtRest
                : 1 - shareAtRest),
          ) < 1e-5,
      );
      if (!isDrawn && framesLeft > 0) {
        splitLandingFrame.current = requestAnimationFrame(letGoOnceDrawn);
        return;
      }
      splitSlideLanding.current = undefined;
      delete row.dataset.slideHeld;
      for (const place of held) {
        delete place.dataset.slideHeld;
        place.style.removeProperty("--slide-basis");
      }
    };
    letGoOnceDrawn();
  });
  /** Ends a rail slide's hold on the places at once, for a side that starts to move through it. */
  const dropSplitSlide = useEffectEvent(() => {
    const row = rowRef.current;
    const wasHeld = splitSlide.current ?? splitSlideLanding.current;
    splitSlide.current = undefined;
    splitSlideLanding.current = undefined;
    cancelAnimationFrame(splitLandingFrame.current);
    if (!wasHeld || !row) {
      return;
    }
    const places = [...row.children].flatMap((each) =>
      each instanceof HTMLElement ? [each] : [],
    );
    delete row.dataset.slideHeld;
    for (const place of places) {
      delete place.dataset.slideHeld;
      place.style.removeProperty("--slide-basis");
    }
    setRowWidth(row.offsetWidth);
  });
  /**
   * Where the place of the side drawn at `index` is going, and what it
   * carries there, the left of two sides taking `left` of the row.
   */
  const placeOf = (index: number, left = share) => {
    const each = drawnSides[index];
    const isEntering = each !== undefined && motionSides.entering.has(each.key);
    const isMovingSide = each?.leaving === true || isEntering;
    const neighbor = drawnSides[index === 0 ? 1 : index - 1];
    const isNeighborMoving =
      neighbor !== undefined &&
      (neighbor.leaving || motionSides.entering.has(neighbor.key));
    // The gap between two sides goes with the one moving, so it opens
    // and closes with it; otherwise it leads the later side.
    let gap: "end" | "start" | undefined;
    if (drawnSides.length > 1) {
      if (isMovingSide) {
        gap = index === 0 ? "end" : "start";
      } else if (!isNeighborMoving && index > 0) {
        gap = "start";
      }
    }
    const basis = gap === undefined ? "0px" : `${WINDOW_CARD_GAP}px`;
    // Where its place is going. A side opening is drawn there, with what
    // it shows, on the click's own frame.
    let to: SidePlace;
    if (each === undefined || each.leaving) {
      to = { flexBasis: "0px", flexGrow: 0 };
    } else if (isEntering) {
      to = { flexBasis: basis, flexGrow: growOf(each.at, left) };
    } else {
      to = { flexBasis: basis, flexGrow: isTwo ? growOf(each.at, left) : 1 };
    }
    return { basis, gap, isEntering, isMovingSide, isNeighborMoving, to };
  };
  // A side opening or closing takes the page of the side that stays
  // through at one width, as a rail's slide does (`holdPageWidths`): read
  // with every place laid out where it is going, at the shares the row has
  // as it stands for the read, and kept against the edge away from the
  // side that moves.
  const layOutSidesAtMoveEnd = useEffectEvent(() => {
    const row = rowRef.current;
    const places = [...(row?.children ?? [])].flatMap((each) =>
      each instanceof HTMLElement ? [each] : [],
    );
    const drawn = places.map((place) => ({
      flexBasis: place.style.flexBasis,
      flexGrow: place.style.flexGrow,
      slideHeld: place.dataset.slideHeld,
    }));
    const left = row ? leftShareIn(row) : share;
    for (const [index, place] of places.entries()) {
      const { to } = placeOf(index, left);
      delete place.dataset.slideHeld;
      place.style.flexBasis = to.flexBasis;
      place.style.flexGrow = String(to.flexGrow);
    }
    const two = placesOfTwo();
    const slide = splitSlideStart.current;
    if (two && slide) {
      slide.leftAtEnd = leftWidthOf(two.left);
      slide.rowAtEnd = widthOf(two.row);
    }
    return () => {
      for (const [index, place] of places.entries()) {
        place.style.flexBasis = drawn[index]?.flexBasis ?? "";
        place.style.flexGrow = drawn[index]?.flexGrow ?? "";
        const slideHeld = drawn[index]?.slideHeld;
        if (slideHeld !== undefined) {
          place.dataset.slideHeld = slideHeld;
        }
      }
    };
  });
  // The row is a part of every slide, laid out after the rails, so its
  // shares are read against the row those leave.
  const layOutRowAtSlideEnd = useEffectEvent(() =>
    isUp && isMoving ? layOutSidesAtMoveEnd() : layOutSplitAtSlideEnd(),
  );
  useEffect(
    () =>
      holdThroughSlides({
        hold: () => {
          holdSplitThroughSlide();
        },
        layOutEnd: () => layOutRowAtSlideEnd(),
        letGo: () => {
          letSplitGo();
        },
        start: () => {
          startSplitSlide();
        },
      }),
    [],
  );
  /** The sides moving, and which: a second move that starts before the first lands is held anew. */
  const move = isUp
    ? drawnSides
        .flatMap((each, index) =>
          placeOf(index).isMovingSide
            ? [`${each.leaving ? "leaving" : "entering"}:${each.key}@${index}`]
            : [],
        )
        .join(" ")
    : "";
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (move === "" || !row) {
      return;
    }
    // Motion moves the places from here, a rail sliding or not.
    dropSplitSlide();
    return holdPageWidths(
      // The row lays itself out for the read (`layOutRowAtSlideEnd`).
      () => () => {},
      move.endsWith("@0") ? "left" : "right",
      row,
    );
  }, [move]);
  /** Keeps a drag's share of `dragRoom`, with the narrower side's width (`keptSplitAt`), or forgets it. */
  const keepShare = (next: number | undefined, dragRoom: number) => {
    windowTabs.setGroupOwn(
      group,
      next === undefined
        ? { share: undefined, sideWidth: undefined }
        : keptSplitAt(next, dragRoom),
    );
  };

  return (
    <div
      // Two pixels of room past the cards, which the focused side's line
      // (`FOCUSED_SIDE`) is drawn in, taken back by the margin.
      className="relative -m-0.5 min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-hidden p-0.5 scroll-fade-none"
      // A page in a side is cut to what the row shows of it (`useBrowserSlot`).
      data-guest-clip=""
      ref={scrollerRef}
    >
      {slot && (
        // Where letting go puts what is held.
        <div
          className="absolute inset-y-0.5 ml-0.5 rounded-pane bg-foreground/[0.03]"
          data-side-slot=""
          style={slot}
        />
      )}
      <div
        // Over the slot, which the side that stays glides across.
        className={cn(
          // Through a rail's slide the row may stand under its narrowest: it
          // ends with room for both sides.
          "flex h-full data-slide-held:min-w-0!",
          (lifted || isLone) && "relative",
        )}
        data-group-sides=""
        ref={rowRef}
        style={{
          minWidth:
            isTwo && !isMoving
              ? SIDE_WIDTH_MIN * 2 + WINDOW_CARD_GAP
              : SIDE_WIDTH_MIN,
        }}
      >
        {drawnSides.map((each, index) => {
          const width = widthAt(each.at);
          // The group's side panel is drawn by the side with the keyboard.
          const drawsSidePanel = isUp && layout.focused === each.at;
          const { basis, gap, isMovingSide, isNeighborMoving, to } =
            placeOf(index);
          // The narrower side a drag kept, or a chat beside a page nobody
          // sized, keeps its width in px, which the row lays out from its
          // own width as the window resizes, the other side taking the
          // change: a share worked out in a render would lag the row a frame
          // and the two sides would rock, and a share kept would resize both.
          const fixedSide =
            sideWidth?.at ??
            (dragged === undefined && own?.share === undefined
              ? own?.chatSide
              : undefined);
          const gapPx = gap === undefined ? 0 : WINDOW_CARD_GAP;
          const fixedPlace =
            isTwo && !each.leaving && fixedSide !== undefined
              ? fixedSide === each.at
                ? {
                    basis: `calc(${gapPx}px + ${
                      sideWidth === undefined
                        ? chatWidthCss(WINDOW_CARD_GAP)
                        : sideWidthCss(sideWidth.width, WINDOW_CARD_GAP)
                    })`,
                  }
                : "rest"
              : undefined;
          const moving = (
            <SideMotion
              aside={
                opening && {
                  left:
                    opening.side === 0 ? opening.width + WINDOW_CARD_GAP : 0,
                  width: opening.beside,
                }
              }
              fixedPlace={fixedPlace}
              from={
                each.leaving
                  ? { flexBasis: basis, flexGrow: growOf(each.at) }
                  : undefined
              }
              gap={gap}
              glides={isMovingSide || isNeighborMoving}
              isMoving={isMovingSide}
              key={each.leaving ? `leaving:${each.key}` : `side:${each.key}`}
              onEnd={() => {
                if (isMovingSide) {
                  motionSides.settle(each.key);
                }
              }}
              opensFrom={each.at === 0 ? "start" : "end"}
              to={to}
              translate={
                each.at === lifted?.side
                  ? OUT_OF_SIGHT
                  : isTraded
                    ? `${leftOf(each.at, true) - leftOf(each.at, false)}px`
                    : undefined
              }
            >
              {each.leaving || each.side === undefined ? (
                <div
                  className={cn("h-full shrink-0", WINDOW_CARD)}
                  data-side-empty=""
                  style={{ width }}
                />
              ) : (
                <SideCard
                  group={group}
                  drawsSidePanel={drawsSidePanel}
                  hasKeyboard={isUp && layout.focused === each.at}
                  isFirst={
                    each.at === (isTraded ? 1 : 0) && opening?.side !== 0
                  }
                  isUp={isUp}
                  isLosingTab={
                    opening !== undefined &&
                    drag?.held.kind === "tab" &&
                    drag.held.group === group
                  }
                  isLast={
                    each.at === (isTraded ? 0 : layout.sides.length - 1) &&
                    opening?.side !== 1
                  }
                  layout={layout}
                  place={`${group}:${each.at}:${isTwo ? growOf(each.at) : 1}`}
                  side={each.side}
                  sideIndex={each.at}
                  style={SIDE_FILLS_PLACE}
                />
              )}
            </SideMotion>
          );
          return moving;
        })}
      </div>
      {isTwo &&
        !isMoving && (
          // The gap between the cards is the gutter, standing over the row at
          // the left side's edge, past the row's 2px of room. The focused
          // side's line takes 2px of the gap, so the grip stands in the middle
          // of what is left.
          <ResizeHandle
            anchor={() => {
              const row = rowRef.current;
              return row ? row.getBoundingClientRect().left : undefined;
            }}
            className={cn(
              "top-0 bottom-0 ml-0.5",
              isUp &&
                (layout.focused === 0
                  ? "[--grip-nudge:1px]"
                  : "[--grip-nudge:-1px]"),
            )}
            getWidth={() => leftWidthAt(share, roomNow())}
            grows="right"
            label="Resize sides"
            // On the handle alone: a property the row's every screen
            // inherited would style them all again as the row changes width.
            left={isTraded ? room - gutterAt : gutterAt}
            max={Math.max(room - SIDE_WIDTH_MIN, SIDE_WIDTH_MIN)}
            min={SIDE_WIDTH_MIN}
            onReset={() => {
              setDragged(undefined);
              keepShare(undefined, 0);
            }}
            onResize={(width, clientX) => {
              const pushing = push.current;
              if (
                !pushing ||
                clientX === undefined ||
                (!pushing.at.left && !pushing.at.right)
              ) {
                draggedRoom.current = roomNow();
                draggedNow.current = shareAt(width, draggedRoom.current);
                setDragged(draggedNow.current);
                return;
              }
              const pushed = pushedRails(pushing.at, clientX, pushing.pushed);
              if (pushed.left !== pushing.pushed.left) {
                setSidebarOpen(!pushed.left);
              }
              if (pushed.right !== pushing.pushed.right) {
                windowTabs.setGroupOwn(group, { sidePanel: !pushed.right });
              }
              pushing.pushed = pushed;
              const settled = gutterSettledAt(pushing.at, clientX, pushed);
              draggedRoom.current = settled.room;
              draggedNow.current = shareAt(settled.width, settled.room);
              setDragged(draggedNow.current);
            }}
            onResizeEnd={() => {
              if (draggedNow.current !== undefined) {
                keepShare(draggedNow.current, draggedRoom.current);
              }
              draggedNow.current = undefined;
              setDragged(undefined);
              // A panel the drag left shut closes as the person's close does.
              if (push.current?.pushed.right) {
                sidePanel.setOpen(false);
              }
              push.current = undefined;
              setSidesResizing(false);
              gutterHold.letGo();
            }}
            onResizeStart={() => {
              const row = rowRef.current;
              const box = row?.getBoundingClientRect();
              push.current =
                box && box.width > 0
                  ? {
                      at: gutterPushesAt({
                        leftRail:
                          isUp && isSidebarOpen
                            ? store.get(sidebarLayoutWidthAtom)
                            : undefined,
                        rightRail:
                          isUp && sidePanel.isOpen && !sidePanel.showsExtension
                            ? sidePanelWidth
                            : undefined,
                        room: roomNow(),
                        rowLeft: box.left,
                      }),
                      pushed: { left: false, right: false },
                    }
                  : undefined;
              setSidesResizing(true);
              // The pages under the pointer let it pass while the gutter moves.
              gutterHold.hold();
            }}
            value={gutterAt}
            variant="grip"
          />
        )}
    </div>
  );
}

/** A side held by its gripper, moved off the row's left, where the row cuts it and its page and scrolls no further. */
const OUT_OF_SIGHT = "-200vw";

/** A side's card fills its place, one object so the card is handed the same one each time. */
const SIDE_FILLS_PLACE: CSSProperties = { flex: "1 1 0px" };

/** A split taken through a rail's slide (`GroupView`). */
type SplitSlide =
  | undefined
  | {
      left: number;
      leftAtEnd: number;
      row: number;
      rowAtEnd: number;
    };

/** An element's own width in layout px, fractions kept. */
function widthOf(element: HTMLElement) {
  return Number.parseFloat(getComputedStyle(element).width);
}

/**
 * A side's place through a rail's slide (`data-slide-held`, set on the
 * element): the left one at the width `--slide-basis` gives, the right one
 * taking the rest. Over the share the place is drawn with, which motion
 * writes on the element and would write again mid-slide, and under its
 * narrowest, as a side coming in from the row's end starts at nothing.
 */
const SIDE_PLACE_HELD =
  "data-slide-held:min-w-0! data-[slide-held=fixed]:grow-0! data-[slide-held=fixed]:basis-(--slide-basis)! data-[slide-held=rest]:grow!";

/**
 * A side's place at a width in px against the row's own (`data-fixed-place`,
 * `--fixed-basis`), the other side taking the rest: the narrower side a drag
 * kept, or a chat beside a page nobody sized. Over the share motion writes
 * on the element, as a rail's slide holds the places (`SIDE_PLACE_HELD`),
 * which goes first while it does.
 */
const SIDE_PLACE_FIXED =
  "not-data-slide-held:data-[fixed-place=fixed]:grow-0! not-data-slide-held:data-[fixed-place=fixed]:basis-(--fixed-basis)! not-data-slide-held:data-[fixed-place=rest]:grow!";

/** A side's place in the row: its share of the room, and the gap it carries. */
// A type rather than an interface, which motion's targets need indexable.
type SidePlace = { flexBasis: string; flexGrow: number };

/**
 * A side's place in the row, which takes its width at once as the side
 * opens and gives it up at once as it closes, the side beside it taking the
 * rest, as a gutter dragged moves it, its page cut to the place
 * (`data-guest-clip`). The gap beside it, when it has one, is part of it.
 */
function SideMotion({
  aside,
  fixedPlace,
  children,
  from,
  gap,
  glides,
  isMoving,
  onEnd,
  opensFrom,
  to,
  translate,
}: {
  /** Where a lone side stands aside for one to come, and how wide, in px. */
  aside: undefined | { left: number; width: number };
  /** Its place at a width in px, as CSS, or the place beside one taking the rest (`SIDE_PLACE_FIXED`). */
  fixedPlace: { basis: string } | "rest" | undefined;
  children: ReactNode;
  /** Where its place starts, for a side closing. */
  from: SidePlace | undefined;
  gap: "end" | "start" | undefined;
  /** Whether its place is changing with a side opening or closing, which lets it under its narrowest. */
  glides: boolean;
  /** Whether this side is the one opening or closing. */
  isMoving: boolean;
  onEnd: () => void;
  /** The end of the row the side opens from and closes into. */
  opensFrom: "end" | "start";
  to: SidePlace;
  /** How far it shows from its place, as CSS, while a side is held. */
  translate: string | undefined;
}) {
  // A side opening is drawn where it lands, so no animation ends its move:
  // it lands the frame after.
  const land = useEffectEvent(onEnd);
  const isOpening = isMoving && from === undefined;
  useEffect(() => {
    if (!isOpening) {
      return undefined;
    }
    const frame = requestAnimationFrame(land);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isOpening]);
  return (
    <motion.div
      animate={to}
      className={cn(
        "flex h-full shrink",
        SIDE_PLACE_HELD,
        SIDE_PLACE_FIXED,
        isMoving && "overflow-hidden",
        opensFrom === "start" && isMoving && "justify-end",
      )}
      {...(isMoving ? { "data-guest-clip": "" } : {})}
      {...(fixedPlace === undefined
        ? {}
        : { "data-fixed-place": fixedPlace === "rest" ? "rest" : "fixed" })}
      initial={from ?? false}
      onAnimationComplete={onEnd}
      style={{
        ...(fixedPlace === undefined || fixedPlace === "rest"
          ? {}
          : { "--fixed-basis": fixedPlace.basis }),
        ...(translate === undefined ? {} : { translate }),
        ...(gap === "end" && { "--slide-gap": `${WINDOW_CARD_GAP}px` }),
        minWidth:
          isMoving || glides
            ? 0
            : SIDE_WIDTH_MIN + (gap === undefined ? 0 : WINDOW_CARD_GAP),
        ...(aside && {
          marginLeft: aside.left,
          maxWidth: aside.width,
          minWidth: aside.width,
        }),
      }}
      transition={{ duration: 0 }}
    >
      {gap === "start" && <div className="w-2 shrink-0" />}
      {children}
      {gap === "end" && <div className="w-2 shrink-0" />}
    </motion.div>
  );
}

/**
 * How the side with the keyboard is marked while a group shows two, so
 * typing has a visible home: an ink line round its card in the theme's own
 * ring color, softened a little, the same ink a place letting go opens
 * something in is edged with (`DROP_LOOK.open`).
 */
const FOCUSED_SIDE = "outline-2 outline-ring/75";

/**
 * One side of a group: a card with the side's tabs across its head, ending
 * in the new tab control, over what its tab up shows. The side with the
 * keyboard draws its page in the window's page stage, the other in an
 * element of its own (`page-placement.ts`).
 *
 * Kept by hand (`memo`): the group draws its sides in a loop the React
 * Compiler keeps nothing of, on every frame the row changes width.
 */
const SideCard = memo(function SideCard({
  drawsSidePanel,
  group,
  hasKeyboard,
  isFirst,
  isLast,
  isLosingTab,
  isUp,
  layout,
  place,
  side,
  sideIndex,
  style,
}: {
  /** Whether its tab up draws the group's side panel (`GroupItem`). */
  drawsSidePanel: boolean;
  group: string;
  hasKeyboard: boolean;
  isFirst: boolean;
  isLast: boolean;
  /** Whether one of its tabs is held where it makes a side of its own, which leaves this one drawn without it. */
  isLosingTab: boolean;
  /** Whether the side's group is the one on screen. */
  isUp: boolean;
  layout: GroupLayout;
  /** Where the side stands, which changes as its page's host moves. */
  place: string;
  side: GroupSide;
  sideIndex: 0 | 1;
  style: CSSProperties;
}) {
  const shell = useShell();
  const appWindow = useWindow();
  const windowTabs = useWindowTabs();
  const groups = useTabGroupActions();
  const moves = useGroupTabMoves();
  const moveTabToGroup = useMoveTabToGroup();
  const listedGroups = useAtomValue(windowTabGroupsAtom);
  const isActive = useIsActiveTab();
  // Read at a press, live, rather than drawn from.
  const store = useStore();
  const queries = useQueryClient();
  // While the tab chord's modifier is held, each tab wears the keys that
  // pick it, numbered across both sides as the chords count them.
  const heldHint = useAtomValue(heldHintAtom);
  const isOnScreen = useAtomValue(groupOnScreenAtom) === group;
  const chords =
    heldHint === "tabs" && isActive && isOnScreen
      ? new Map(
          [
            ...tabChordNumbers(
              layout.sides.flatMap((each) => each.tabs.map((tab) => tab.id)),
            ),
          ].map(([id, number]) => [id, tabChordLabel(number)]),
        )
      : undefined;
  const { tabs } = side;
  const up = tabs.find((tab) => tab.id === side.up);
  // A tab whose page a press put up ahead of the render (`page-press.ts`),
  // set outside the press's transition so the strip draws it chosen in the
  // frame its page comes up. It goes once the side draws another tab up,
  // which for a switch that held is the arriving one: the window's page can
  // settle the press a commit before the side catches up.
  const [chosenAhead, setChosenAhead] = useState<ChosenAhead>();
  const pressedId = pressedAhead(chosenAhead, up?.id);
  if (chosenAhead !== undefined && pressedId === undefined) {
    setChosenAhead(undefined);
  }
  const cardRef = useRef<HTMLDivElement>(null);
  const strip = () =>
    cardRef.current?.querySelector<HTMLElement>("[data-group-tabs]");
  useStripTarget({
    group,
    // A group that only ever shows one page takes nothing dropped on it.
    isOn: isActive && windowTabs.groupOwn[group]?.showsOnly === undefined,
    page: () =>
      cardRef.current?.querySelector(`[data-side-page="${sideIndex}"]`),
    side: sideIndex,
    strip,
    tabs,
  });
  const isLandedOn = useStripLandsHere(group, sideIndex);
  // What is held over the strip stands among its tabs where it would land.
  const drawn = useSideStrip({ group, side: sideIndex, tabs });

  // What the side draws: its tab up while its group is on screen, and the
  // screens kept behind it. In the order of their ids, which no move among
  // the tabs changes, so none is taken out of the document and put back.
  const kept = useAtomValue(keptScreensAtom);
  const screens = tabs
    .filter(
      (tab) =>
        (isUp && tab.id === up?.id) ||
        (kept.includes(tab.id) && isKeptScreen(tab)),
    )
    .toSorted((a, b) => (a.id < b.id ? -1 : 1));

  const [pageHost, setPageHost] = useState<HTMLDivElement | null>(null);
  const [pageChrome, setPageChrome] = useState<PageChromeSlots>();
  // Where this side's page is drawn is the window's placement's to say
  // (`page-placement.ts`): the side tells it its page element as it mounts,
  // in the commit that mounts it, and what it is as that changes.
  const placement = useAtomValue(pagePlacementAtom);
  const placedAs = sideKey(useTabId(), group, sideIndex);
  // One ref for as long as the side stands where it does, so drawing the
  // side again gives the placement nothing to hear.
  const takePageHost = useMemo(
    () => (element: HTMLDivElement | null) => {
      if (!element) {
        return;
      }
      placement.setHost(placedAs, element);
      setPageHost(element);
      return () => {
        placement.dropHost(placedAs, element);
        setPageHost((was) => (was === element ? null : was));
      };
    },
    [placement, placedAs],
  );
  const pageUp = up?.kind === "page" ? up.id : undefined;
  // The guest of that page, which the keyboard is handed to.
  const pageUpTarget =
    up?.kind === "page" ? browserTargetOf(visitIdOf(up)) : undefined;
  useLayoutEffect(() => {
    placement.setSide(placedAs, {
      chrome: pageChrome,
      group,
      hasKeyboard,
      isActive,
      isUp,
      page: pageUp,
      place,
    });
  }, [
    group,
    hasKeyboard,
    isActive,
    isUp,
    pageChrome,
    pageUp,
    place,
    placedAs,
    placement,
  ]);
  useLayoutEffect(
    () => () => {
      placement.dropSide(placedAs);
    },
    [placedAs, placement],
  );

  const otherSide: 0 | 1 = sideIndex === 0 ? 1 : 0;

  // A page's side is worked from the page, which the window hands the
  // keyboard to by handing it to the page (`keyboard-home.ts`).
  useEffect(() => {
    if (!pageHost || pageUpTarget === undefined) {
      return;
    }
    return setHomeFocus(pageHost, {
      focus: () => {
        takeKeyboardOnArrival(pageUpTarget);
      },
      holds: () => pageHoldingKeyboard() === pageUpTarget,
    });
  }, [pageHost, pageUpTarget]);

  // The caret goes with the keyboard. A press on this side lets go of the
  // caret the other side has, for the press to place. A side taking the
  // keyboard otherwise (a tab moved, opened or brought up here, or another
  // group shown) takes that caret, or a caret on nothing, into its home: its page, a chat's
  // composer, or a file. With a menu up, that waits for the caret the menu
  // hands back as it goes.
  const isPressed = useRef(false);
  const isCaretOnOtherSide = () => {
    const card = cardRef.current;
    const now = document.activeElement;
    if (!card || !(now instanceof HTMLElement)) {
      return false;
    }
    if (isPageElement(now)) {
      const target = pageHoldingKeyboard();
      if (target === null) {
        return false;
      }
      // One of the other side's page tabs, or the page its file tab up hosts.
      const holder = sideShowingPage(card, target);
      return (
        (holder !== null && holder !== card) ||
        layout.sides[otherSide]?.tabs.some(
          (tab) =>
            tab.kind === "page" && browserTargetOf(visitIdOf(tab)) === target,
        ) === true
      );
    }
    const holder = now.closest("[data-group-side]");
    return (
      holder !== null &&
      holder !== card &&
      holder.closest("[data-group-sides]") ===
        card.closest("[data-group-sides]")
    );
  };
  useSideCaret({
    cardRef,
    hasKeyboard: hasKeyboard && isActive,
    isCaretOnOtherSide,
    isPressed,
    shown: up && `${group}/${up.id}`,
  });

  // Which side has the keyboard is the group's state (`focusSide`), which
  // changes only on purpose: here, for every kind of tab rather than by each,
  // a press of the pointer anywhere on the side, on the way down (below), or
  // in one of its pages or the page its file tab up hosts, which a guest
  // standing over the side takes and main reports (`onPagePress`). A caret landing in the side otherwise (a field
  // or a page focusing itself) changes nothing, and goes back to the side
  // with the keyboard; a page is sent back by the browser pool.
  const takeKeyboard = () => {
    if (!hasKeyboard) {
      windowTabs.focusSide(group, sideIndex);
    }
  };
  const pageTakesKeyboard = useEffectEvent(takeKeyboard);
  const pagesKey = tabs
    .flatMap((tab) =>
      tab.kind === "page" ? [browserTargetOf(visitIdOf(tab))] : [],
    )
    .join(" ");
  useEffect(() => {
    const targets = new Set(pagesKey.split(" "));
    return onPagePress((target) => {
      const card = cardRef.current;
      if (
        targets.has(target) ||
        (card !== null && sideShowingPage(card, target) === card)
      ) {
        pageTakesKeyboard();
      }
    });
  }, [pagesKey]);

  /** A copy of a tab, a page at its address or a screen at its own, placed in the group. */
  const copyOf = (
    tab: WindowTab,
    placing: { after?: string; side: 0 | 1 | "same" },
  ) => {
    const from = { reason: "asked", tab: tab.id } as const;
    if (tab.kind === "page") {
      const url = tab.url ?? tab.openedUrl;
      if (url !== undefined) {
        appWindow.browser?.open(url, {
          from,
          group,
          ...placing,
        });
      }
      return;
    }
    windowTabs.openScreen(tab.href, {
      ...(placing.after === undefined ? {} : { after: placing.after }),
      from,
      group,
      select: true,
      side: placing.side,
    });
  };
  const groupTabCount = layout.sides.reduce(
    (count, each) => count + each.tabs.length,
    0,
  );
  // The window's only tab is in a window of its own already.
  const isWindowsOnlyTab =
    groupTabCount === 1 &&
    (listedGroups ?? []).every((listed) => listed === group);
  const [firstHere] = tabs;
  /** Where a group made from this one goes: in its project, under its row unless it is pinned. */
  const besideThisGroup = () => ({
    project: windowTabs.groupOwn[group]?.project ?? null,
    ...(windowTabs.groupOwn[group]?.pinned ? {} : { place: { after: group } }),
  });
  // What the side's strip and its menus do, each one function for as long as
  // the side is drawn: they close over the tabs as they are, which change
  // with every switch, and the strip draws every tab again for a new one.
  const splitWays = useSteadyCallbacks<
    Omit<SplitMenuActions, "group" | "hasKeyboard" | "hasOtherSide">
  >({
    onCloseSplit:
      layout.sides.length === 2 && firstHere
        ? () => {
            shell.closeSide(firstHere.id);
          }
        : undefined,
    onJoinSides:
      layout.sides.length === 2
        ? () => {
            windowTabs.joinSides(group);
          }
        : undefined,
    onMoveToNewGroup:
      groupTabCount > 1
        ? (tab) => {
            groups.make({
              moving: tab.id,
              ...besideThisGroup(),
            });
          }
        : undefined,
    onMoveToNewWindow: isWindowsOnlyTab
      ? undefined
      : (tab) => {
          moves.toNewWindow(tab.id);
        },
    onMoveToGroup: (tab, to) => {
      moveTabToGroup(tab.id, to);
    },
    onMoveToWindow: (tab, windowId) => {
      moves.toWindow(tab.id, windowId);
    },
    onMoveToOtherSide: (tab) => {
      windowTabs.moveTo({ group, id: tab.id, select: true, side: otherSide });
    },
    // Right after the other side's tab up, where + and ⌘T put one there.
    onNewChatInSplit: () => {
      const upThere = layout.sides[otherSide]?.up;
      windowTabs.openIn(
        {
          group,
          href: newTabHrefOn(store.get(windowTabsAtom), group, otherSide),
          id: newScreenId(),
          kind: "screen",
        },
        {
          from: { reason: "newTab" },
          group,
          select: true,
          side: otherSide,
          ...(upThere === undefined ? {} : { after: upThere }),
        },
      );
    },
    onOpenInSplit: (tab) => {
      copyOf(tab, { side: otherSide });
    },
    onSwapSides:
      layout.sides.length === 2
        ? () => {
            windowTabs.swapSides(group);
          }
        : undefined,
  });
  const stripWays = useSteadyCallbacks<
    Pick<
      ComponentProps<typeof PaneTabs>,
      "onDuplicate" | "onNew" | "onSelect" | "onTabPress"
    >
  >({
    onDuplicate: (tab) => {
      copyOf(tab, { after: tab.id, side: "same" });
    },
    onNew: () => {
      windowTabs.openScreen(
        newTabHrefOn(store.get(windowTabsAtom), group, sideIndex),
        { from: { reason: "newTab" }, group, select: true, side: sideIndex },
      );
    },
    // A page tab's page comes up from the press, ahead of the render, where
    // the press is from the page up on the side the window's page stage is
    // in (`page-press.ts`).
    onSelect: (id) => {
      const arriving = tabs.find((each) => each.id === id);
      const target =
        arriving === undefined
          ? undefined
          : browserTargetOf(visitIdOf(arriving));
      selectPressedTab({
        isUp: () =>
          selectedTabIn(store.get(windowTabsAtom), store.get(groupOnScreenAtom))
            ?.id === id,
        layoutWidth: arriving && withAgentLayoutWidth(arriving).layoutWidth,
        leavingScreen:
          cardRef.current?.querySelector<HTMLElement>(
            `[${SCREEN_UP}] > :first-child`,
          ) ?? null,
        markChosen: (isChosen) => {
          setChosenAhead(isChosen ? { from: up?.id, id } : undefined);
        },
        select: () => {
          windowTabs.select(id);
        },
        swap: pagesToSwap({
          arriving,
          cover:
            target === undefined ? undefined : pageCoverNow(queries, target),
          isBeneath: store.get(tabCarryViewAtom).kind === "beneath",
          isEmulated:
            target !== undefined &&
            store.get(emulatedDevicesAtom)[target] !== undefined,
          isSideUp: isOnScreen && placement.holdsStage(placedAs),
          leaving: up,
        }),
      });
    },
    onTabPress: (key, event) => {
      const tab = tabs.find((each) => each.id === key);
      if (tab) {
        pressSideTab(event, { group, side: sideIndex, tab });
      }
    },
  });
  const split: SplitMenuActions = {
    ...splitWays,
    group,
    hasKeyboard,
    hasOtherSide: layout.sides.length === 2,
  };

  // A pane of one tab draws no strip: its tab's own row is its top, with
  // the sidebar's toggle at its start and the pane's corner at its end
  // (`PaneTop`). One held over it or carried off it keeps the strip, and a
  // piece of the window held over that row brings it up to land in.
  const hasStrip = isLosingTab
    ? tabs.length > 2
    : drawn.tabs.length > 1 ||
      drawn.heldAt !== undefined ||
      drawn.carriedKey !== undefined ||
      isLandedOn;
  const newTabHere = () => {
    windowTabs.openScreen(
      newTabHrefOn(store.get(windowTabsAtom), group, sideIndex),
      { from: { reason: "newTab" }, group, select: true, side: sideIndex },
    );
  };
  // The side panel's button for a group of one side while the panel is
  // closed there, since its own × closes it; in a split, each side's × in
  // its place, since the window shows two sides at most and a split shows
  // the panel only when it was open first. A page, a folder or a file opens
  // a chat beside it from its row instead, and a chat the browser from its
  // head (`onNewTabBeside`).
  const sidePanel = useSidePanel(group);
  const splitControl =
    layout.sides.length === 2 ? (
      <div className="flex shrink-0 items-center gap-0.5">
        <SideGripper
          group={group}
          onMoveToNewGroup={() => {
            groups.make({
              fill: (made) => {
                groups.moveSide(group, sideIndex, made);
              },
              ...besideThisGroup(),
            });
          }}
          onSwapSides={() => {
            windowTabs.swapSides(group);
          }}
          side={sideIndex}
        />
        <TabRowControl
          chord="closeSplit"
          disabled={split.onCloseSplit === undefined}
          icon={<XIcon className="size-4" />}
          label="Close Split"
          onClick={() => {
            split.onCloseSplit?.();
          }}
        />
      </div>
    ) : sidePanel.isShown ? null : (
      <ShowSidePanelControl
        onClick={() => {
          sidePanel.setOpen(true);
        }}
      />
    );

  return (
    <div
      className={cn(
        "flex h-full min-h-0 min-w-0 flex-col",
        WINDOW_CARD,
        layout.sides.length === 2 && hasKeyboard && FOCUSED_SIDE,
      )}
      data-group-side={sideIndex}
      {...(layout.sides.length === 2 && {
        "aria-label": sideIndex === 0 ? "Left side" : "Right side",
        role: "region",
      })}
      {...(hasKeyboard ? { "data-keyboard": "" } : {})}
      {...(isUp && up?.kind === "page"
        ? { "data-page-tab": visitIdOf(up) }
        : {})}
      data-tab-up={up?.id}
      ref={cardRef}
      onPointerDownCapture={(event) => {
        // A middle press closes a tab or opens a link in the background,
        // a right press on a tab opens the menu that closes it, and a press
        // in that menu reaches here through its portal: none is the person
        // turning to this side, so the keyboard stays put.
        if (
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target) ||
          event.button === 1 ||
          (event.button === 2 &&
            event.target instanceof Element &&
            event.target.closest('[role="tab"]') !== null)
        ) {
          return;
        }
        isPressed.current = true;
        window.addEventListener(
          "pointerup",
          () => {
            isPressed.current = false;
            const card = cardRef.current;
            if (card) {
              placeCaretAfterPress(card);
            }
          },
          { capture: true, once: true },
        );
        if (!hasKeyboard) {
          if (
            isCaretOnOtherSide() &&
            document.activeElement instanceof HTMLElement
          ) {
            document.activeElement.blur();
          }
          const card = cardRef.current;
          if (card) {
            dropCaretOutside(card);
          }
          takeKeyboard();
        }
      }}
      // A drop the side's own page takes (a folder in Files, a composer)
      // gives the side the keyboard, as a press in it does; one the window's
      // drag lands goes through its moves, which give it there.
      onDropCapture={takeKeyboard}
      onFocusCapture={() => {
        const card = cardRef.current;
        if (card && !isPressed.current && !hasKeyboard) {
          keepCaretOnKeyboardSide(card);
        }
      }}
      style={style}
    >
      {hasStrip && (
        <PaneTabs
          carriedKey={drawn.carriedKey}
          chatTitles={shell.chatTitles}
          chords={chords}
          chosenId={drawn.chosenId ?? up?.id}
          className={SIDE_TABS}
          heldAt={drawn.heldAt}
          lead={
            isFirst ? (
              <>
                <SidebarToggle />
                <GroupProjectMark group={group} />
                {/* A split has no one strip the name belongs to. */}
                {layout.sides.length === 1 && <GroupNameChip group={group} />}
              </>
            ) : undefined
          }
          onClose={shell.requestClose}
          onDuplicate={stripWays.onDuplicate}
          onNew={stripWays.onNew}
          onSelect={stripWays.onSelect}
          newMenu={<RecentlyClosedMenu />}
          reopen={shell.reopenTab}
          onTabPress={stripWays.onTabPress}
          pressedId={drawn.chosenId === undefined ? pressedId : undefined}
          side={sideIndex}
          split={split}
          tabs={drawn.tabs}
          taskTitles={shell.childTitles}
          trailing={
            <>
              {/* Room a full strip keeps to drag the window by. */}
              {isLast && isMacOS() && (
                <div aria-hidden className="w-10 shrink-0" />
              )}
              {splitControl}
            </>
          }
        />
      )}
      {/* The page's frame, which a rail's slide moves on every frame while
          the page in it stands at one width (`holdPageWidths`). */}
      <div
        className="relative flex min-h-0 flex-1 justify-center"
        data-side-page={sideIndex}
      >
        {/* The width a screen in this side gets, for `@container/app-content`
            variants: the side's own, not the window's. */}
        <div
          className="@container/app-content relative w-full shrink-0"
          ref={isUp ? heldThroughSlides : undefined}
        >
          {screens.map((tab) => {
            const isTabUp = isUp && tab.id === up?.id;
            return (
              <div
                // The tab up, and behind it the screens kept drawn: out of
                // sight as a group behind the one up is (`GroupView`).
                className={cn(
                  "absolute inset-0",
                  !isTabUp && "skip-contents invisible opacity-0",
                )}
                inert={!isTabUp}
                key={visitIdOf(tab)}
                // The screen whose hosted page a side's chords mean (`pageOfSide`).
                {...(isTabUp ? { [SCREEN_UP]: "" } : {})}
              >
                <PaneTopContext
                  value={
                    hasStrip || !isTabUp
                      ? null
                      : {
                          corner: (
                            <div className="flex shrink-0 items-center gap-0.5">
                              <TabRowControl
                                chord="newTab"
                                disabled={false}
                                fold="newTab"
                                icon={<PlusIcon className="size-4" />}
                                label="New Tab"
                                onClick={newTabHere}
                              />
                              {splitControl}
                            </div>
                          ),
                          lead: isFirst ? <SidebarToggle /> : undefined,
                          placeItems: (
                            <OneTabPlaceItems split={split} tab={tab} />
                          ),
                          tabMenu: (title) => (
                            <OneTabMenu
                              onClose={shell.requestClose}
                              onDuplicate={stripWays.onDuplicate}
                              split={split}
                              tab={tab}
                              title={title}
                            />
                          ),
                        }
                  }
                >
                  {/* An error in the screen stays on this side. */}
                  <SideErrorBoundary resetKey={up?.id}>
                    <GroupItem
                      closeTab={shell.requestClose}
                      group={group}
                      {...(layout.sides.length === 1
                        ? { onNewTabBeside: split.onNewChatInSplit }
                        : {})}
                      drawsSidePanel={drawsSidePanel && isTabUp}
                      hasKeyboard={hasKeyboard && isTabUp}
                      isShown={isTabUp}
                      onPageChrome={isTabUp ? setPageChrome : noop}
                      onPageHost={isTabUp ? takePageHost : noop}
                      up={tab}
                    />
                  </SideErrorBoundary>
                </PaneTopContext>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});

/** The dots before a split side's ×, which hold all of its tabs as one to drag, and open a menu when clicked, with either button. */
function SideGripper({
  group,
  onMoveToNewGroup,
  onSwapSides,
  side,
}: {
  group: string;
  onMoveToNewGroup: () => void;
  onSwapSides: () => void;
  side: 0 | 1;
}) {
  const [isOpen, setIsOpen] = useState(false);
  // The press closes an open menu before the click arrives.
  const wasOpenAtPress = useRef(false);
  const toggle = () => {
    setIsOpen(!wasOpenAtPress.current);
    wasOpenAtPress.current = false;
  };
  return (
    // Not modal, so a click into a web page while it is up lands there.
    <DropdownMenu modal={false} onOpenChange={setIsOpen} open={isOpen}>
      <ToolbarTooltip label="Drag to move">
        <DropdownMenuTrigger asChild>
          <button
            aria-label="Move side"
            className={cn(
              TOOLBAR_ICON_BUTTON_CLASSNAME,
              "touch-none [-webkit-app-region:no-drag]",
            )}
            data-side-gripper=""
            onClick={toggle}
            onContextMenu={(event) => {
              event.preventDefault();
              toggle();
            }}
            onMouseDown={(event) => {
              // The keyboard stays where it is, through a drag and the menu.
              event.preventDefault();
            }}
            onPointerDown={(event) => {
              // A menu opens on the press; this one waits for the click, as
              // the press may become a drag.
              event.preventDefault();
              wasOpenAtPress.current = isOpen;
              pressSideGripper(event, { group, side });
            }}
            type="button"
          >
            <svg
              aria-hidden
              className="size-4"
              fill="currentColor"
              viewBox="0 0 16 16"
            >
              <circle cx="5.5" cy="5.5" r="1.25" />
              <circle cx="10.5" cy="5.5" r="1.25" />
              <circle cx="5.5" cy="10.5" r="1.25" />
              <circle cx="10.5" cy="10.5" r="1.25" />
            </svg>
          </button>
        </DropdownMenuTrigger>
      </ToolbarTooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onSwapSides}>
          <ArrowsLeftRightIcon className="size-4" />
          Swap Sides
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onMoveToNewGroup}>
          <TabGroupIcon className="size-4" />
          {MOVE_TO_NEW_TAB_GROUP}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The group's grounds: a strip darker than the toolbar under it, as a
 * browser's tab strip is (`group-strip`).
 */
const GROUP_GROUNDS =
  "relative flex min-h-0 min-w-0 flex-1 [--group-strip:color-mix(in_oklab,var(--gray-200)_70%,var(--background))] dark:[--group-strip:color-mix(in_oklab,black_16%,var(--background))]";

/** A side's tabs, on the card's own ground, the tab up lifted off it. */
const SIDE_TABS = "[--tab-selected:var(--card)]";
