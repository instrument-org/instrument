import { HoverPicture } from "./hover-picture";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  type SharedTooltipLook,
  useSharedTooltips,
  useSharedTooltipTrigger,
} from "@/client/components/toolbar-tooltip-surface";
import { Slot } from "@radix-ui/react-slot";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { zoomAtom } from "@/client/atoms/zoom";
import { layoutMoveInZoom } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { XIcon } from "@phosphor-icons/react/X";
import { useAtomValue } from "jotai";
import { clamp } from "radashi";
import {
  animate,
  cancelFrame,
  frame,
  motion,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconGlint, ShimmerSweep } from "@/client/components/shimmer-sweep";

import { ChordHint } from "./chord-hint";
import { dragPoint } from "./drag/session";
import { FadeTitle } from "./fade-title";
import { EDGE_FADE, EDGE_FADE_WIDTH, useEdgeFade } from "./use-edge-fade";

/** A tab on the strip: what it is called and what stands for it. */
export interface StripTab {
  /**
   * In place of its name while it is being renamed: a field, which keeps the
   * keys and presses that would otherwise go to the tab, with no close
   * beside it.
   */
  field?: ReactNode;
  /**
   * Something the tab carries after its name: a count of what arrived in it
   * while the user was elsewhere. Kept when the row compresses, since a number
   * is the one thing a narrow tab still has room to say.
   */
  badge?: ReactNode;
  /** The keys that pick it, at its end in its close control's place while their modifier is held. */
  chord?: string;
  /** What stands for it before its name;a tab with none shows its name alone, narrowed or not. */
  icon: ReactNode;
  /** Drawn first and held there: not dragged, not closed. */
  isFixed?: boolean;
  /**
   * A second drawing of a one-color icon, which takes the amber glint while
   * the tab waits on the person. Left out for a picture, which stays as it is.
   */
  glintIcon?: ReactNode;
  /** An agent is at work in it: its name shimmers gray. A chat's icon is the spinner by then (`ChatMarkIcon`). */
  isWorking?: boolean;
  /** A chat waits on the person in it: its icon glints amber with `glintIcon`, and its name stays still. */
  isWaiting?: boolean;
  key: string;
  title: string;
  /**
   * What hovering the tab says in place of its bare name: the whole name
   * (`title` may be a shortened one) over a line the tab has no room for,
   * such as where it is. Without it the name alone is the tab's tooltip.
   */
  tooltip?: {
    detail?: ReactNode;
    /** The address of a picture of the tab as it was last up. */
    picture?: string;
    title: string;
  };
}

// The strip's measurements, in layout px. `GAP` is the `gap-1` between tabs.
const GAP = 4;
// A tab with nothing in it but its icon: a square at the strip's tab height.
const MIN_TAB = 32;
// An icon at the head of the tab, two or three characters of name after it,
// and a close over the name's end, clear of the icon.
const CLOSE_FITS = 60;
// An icon at the head of the tab and a few characters of name clear of its
// close.
const NAME_FITS = 80;
// The control that adds a tab, and the gap it holds: room the tabs cannot use.
const NEW_TAB_ROOM = 32 + GAP;
// The `mr-3` holding a fixed tab off the rest, on top of the gap.
const FIXED_MARGIN = 12;
// The row's own `px-2` on each side, which its tabs cannot use.
const ROW_PADDING = 16;

// Lands a tab at its new place rather than moving it there; the projection
// stays on so something held can still open room around it.
const LAND_IN_PLACE = { layout: { duration: 0 } };

// How a tab let go settles into its place, however fast it was moving: critically
// damped, so it arrives at once and does not hang short of its place or pass it.
const SETTLE = { type: "spring", damping: 63, stiffness: 1000 } as const;

// How the tabs beside one held make way for it.
const MAKE_WAY = { layout: { duration: 0.2, ease: [0.4, 0, 0.1, 1] } } as const;

// A tab gives its place in the row up and takes it back with a motion, the tabs
// beside it following: a transition on real layout, and the one thing about a tab
// being dragged that does not follow the pointer.
const GIVES_PLACE_UP =
  "transition-[flex-grow,margin-right,min-width,opacity,padding] duration-(--tab-motion) ease-out motion-reduce:transition-none";

// A closing tab gives its share of the row up rather than being taken out of
// it, so the tabs beside it widen as it narrows: a transition on real layout
// rather than an exit animation.
const COLLAPSED = {
  flexGrow: 0,
  marginRight: -GAP,
  minWidth: 0,
  opacity: 0,
  paddingLeft: 0,
  paddingRight: 0,
} satisfies React.CSSProperties;

// How long a tab takes to leave the row or to arrive in it; the `pane-tab-in`
// keyframe in `globals.css` reads the same number off `--tab-motion`.
const TAB_MOTION_MS = 150;
const TAB_MOTION = {
  "--tab-motion": `${TAB_MOTION_MS}ms`,
} as React.CSSProperties;

// What the tab being read stands on: the page's own surface, lifted off the
// bar as a card, the way a browser draws its selected tab. A tint of
// the bar's own hue sat too close to the bar to read as chosen. A strip on
// another ground names its own in `--tab-selected`.
const SELECTED = {
  backgroundColor: "var(--tab-selected, var(--background))",
} satisfies React.CSSProperties;

// What a tab stands on while it is being carried over the others.
const CARRIED = {
  backgroundColor: "var(--card)",
} satisfies React.CSSProperties;

// Cuts off tabs past the row's end, with room left around them for the selected
// tab's shadow, which a row exactly as tall as its tabs would slice flat.
const TAB_ROW =
  "flex min-w-0 flex-1 items-center gap-1 overflow-clip [overflow-clip-margin:4px]";

// The room around the tabs inside a scrolling row, the `p-1` it draws, in layout
// px. A scroller clips at its padding edge whatever `overflow-clip-margin` says,
// so a row exactly as tall as its tabs would slice the selected tab's shadow flat.
const SCROLL_ROOM = 4;

interface StripLayout {
  density: TabDensity;
  fixedIsNamed: boolean;
  selectedDensity: TabDensity;
  visibleCount: number;
}

type TabDensity = "compact" | "full" | "icon";

/**
 * A row of tabs: an even share of
 * the row each, compressing together to icons rather than scrolling, the one
 * being read held wide enough for its name and close, closed by the middle
 * button or the cross, and arriving and leaving with a motion rather than a
 * jump. A press on a tab is the owner's to make a drag of (`onTabPress`); a
 * tab held over the row stands at the pointer (`heldAt`), the others making
 * room, and one carried off gives its place up (`carriedKey`). With
 * `overflow="scroll"` each tab keeps the width its name needs and the row
 * scrolls sideways instead, keeping the tab up in view.
 */
export function TabStrip({
  carriedKey,
  heldAt,
  className,
  groupKey,
  isStill,
  label = "Open tabs",
  onClose,
  onContextMenu,
  newMenu,
  onNew,
  onSelect,
  onTabPress,
  overflow = "compress",
  selectedKey,
  tabs,
}: {
  /** A tab being carried out of the strip, which gives its place up to the tabs beside it. */
  carriedKey?: string | undefined;
  /**
   * A tab in the pointer's hand, from this strip or anywhere else, drawn with
   * its left edge `grabX` on-screen px left of the pointer, wherever its place
   * in the row has got to.
   */
  heldAt?: { grabX: number; key: string } | undefined;
  className?: string;
  /** The set these tabs belong to; when it changes the strip adopts them silently. */
  groupKey?: string;
  /** The tabs are changing with nobody to see it, so nothing comes or goes with a motion. */
  isStill?: boolean;
  /** What the row is called to a screen reader. */
  label?: string;
  onClose: (key: string) => void;
  /** A right click on a tab, for a menu the caller draws. */
  onContextMenu?: (key: string, event: React.MouseEvent) => void;
  /** What a right click on the plus offers: a menu's content, the tabs closed lately. */
  newMenu?: ReactNode;
  /** Drawn as a plus at the end of the row when given. */
  onNew?: () => void;
  onSelect: (key: string) => void;
  /** A primary press on a tab that is not fixed, which may become a drag. */
  onTabPress?: (key: string, event: React.PointerEvent<HTMLElement>) => void;
  /**
   * Past the row's room, tabs compress toward icons; or keep their width and
   * the row scrolls; or compress, and once even icons do not fit, the row
   * scrolls its icons with the one up still named (`squeeze`).
   */
  overflow?: "compress" | "scroll" | "squeeze";
  selectedKey: string | undefined;
  tabs: StripTab[];
}) {
  const squeezes = overflow === "squeeze";
  // Whether a squeezing row has room for every tab as at least an icon.
  const [iconsFit, setIconsFit] = useState(true);
  const scrolls = overflow === "scroll" || (squeezes && !iconsFit);
  const plus = onNew ? (
    <ContextMenu>
      <ToolbarTooltip chord="newTab">
        <ContextMenuTrigger asChild disabled={newMenu === undefined}>
          <NewTabButton onClick={onNew} />
        </ContextMenuTrigger>
      </ToolbarTooltip>
      {newMenu}
    </ContextMenu>
  ) : null;
  const hasNew = plus !== null;
  const fixedTabs = tabs.filter((tab) => tab.isFixed);
  const movableTabs = tabs.filter((tab) => !tab.isFixed);
  const movableKeys = movableTabs.map((tab) => tab.key);
  const orderedKeys = tabs.map((tab) => tab.key);
  const prefersReducedMotion = useReducedMotion();

  const rowRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const heldKey = heldAt?.key;
  let lifted: string | undefined;
  if (heldKey !== undefined) {
    lifted = scrolls ? `[data-tab-key="${heldKey}"]` : '[role="tab"]';
  }
  useEdgeFade(scrolls ? scrollerRef : areaRef, { lifted, scrolls });
  const [closing, setClosing] = useState<{ index: number; tab: StripTab }[]>(
    [],
  );
  const [arriving, setArriving] = useState<string[]>([]);
  // The tabs as last drawn, so a tab gone from the list since is drawn on its
  // way out from wherever it went: its own cross, the middle button, a chord,
  // a menu, or anything else that closed it.
  const [seen, setSeen] = useState(movableTabs);
  const [group, setGroup] = useState(groupKey);
  // Each tab's width when one was closed from under the pointer, held until
  // the pointer leaves the row or a tab opens, so the next tab's close lands
  // where the last one was, as Chromium's strip does.
  const [keptWidths, setKeptWidths] = useState<ReadonlyMap<string, number>>();
  const [measuredLayout, setLayout] = useState(() =>
    stripLayout(0, movableTabs.length, fixedTabs.length),
  );

  const isListChanged =
    movableKeys.length !== seen.length ||
    movableKeys.some((key, index) => key !== seen[index]?.key);
  if (
    group !== groupKey ||
    (seen.length > 0 &&
      !seen.some((tab) => movableKeys.includes(tab.key)) &&
      movableKeys.length > 0) ||
    (isStill && (isListChanged || arriving.length + closing.length > 0))
  ) {
    // The whole strip was swapped for another set (another window), so
    // none of these tabs are arriving: they were already open, somewhere the
    // user was not looking, and animating them in makes a switch feel like
    // five tabs opening at once.
    setGroup(groupKey);
    setSeen(movableTabs);
    setArriving([]);
    setClosing([]);
    setKeptWidths(undefined);
  } else if (isListChanged) {
    const seenKeys = seen.map((tab) => tab.key);
    const opened = movableKeys.filter((key) => !seenKeys.includes(key));
    const closed = seen.flatMap((tab, index) =>
      movableKeys.includes(tab.key) ? [] : [{ index, tab }],
    );
    setSeen(movableTabs);
    if (opened.length > 0) {
      setArriving((current) => [...current, ...opened]);
      setKeptWidths(undefined);
    }
    if (closed.length > 0 && !prefersReducedMotion) {
      setClosing((current) => [
        ...current.filter(
          ({ tab }) => !closed.some((gone) => gone.tab.key === tab.key),
        ),
        ...closed,
      ]);
    }
  }

  useEffect(() => {
    if (arriving.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      setArriving([]);
    }, TAB_MOTION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [arriving]);

  useEffect(() => {
    if (closing.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      setClosing([]);
    }, TAB_MOTION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [closing]);

  // Collapsing is not the same as closed: a tab reopened on its way out is in
  // the list again and is drawn whole.
  const collapsing = closing.filter(
    ({ tab }) => !movableKeys.includes(tab.key),
  );
  const drawnCount = movableTabs.length + collapsing.length;
  // What the row fits is worked out for the tabs staying, so they take the
  // widths a close leaves them as its tab starts to collapse, while it gives
  // its room up.
  const openCount = movableTabs.length;
  const fixedCount = fixedTabs.length;
  // A row that scrolls has room for every tab at its full width, or, squeezed
  // past its icons, for every tab as an icon and the one up named.
  let layout = measuredLayout;
  if (scrolls) {
    layout = squeezes
      ? {
          density: "icon",
          fixedIsNamed: false,
          selectedDensity: "full",
          visibleCount: drawnCount,
        }
      : stripLayout(0, drawnCount, fixedCount);
  }
  const { density, fixedIsNamed, selectedDensity, visibleCount } = layout;

  // A squeezing row measures itself whichever way it is drawn, since the
  // strip inside it is as wide as its tabs once it scrolls.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!squeezes || !row) {
      return;
    }
    const apply = () => {
      const room = row.clientWidth - ROW_PADDING - (hasNew ? NEW_TAB_ROOM : 0);
      setIconsFit(
        stripLayout(room, openCount, fixedCount).visibleCount >= openCount,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [openCount, fixedCount, hasNew, squeezes]);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const area = areaRef.current;
    if (scrolls || !strip || !area) {
      return;
    }
    const apply = () => {
      const row = stripLayout(
        strip.clientWidth - (fixedCount > 0 ? FIXED_MARGIN : 0),
        openCount,
        fixedCount,
      );
      const files = stripLayout(
        area.clientWidth - (hasNew ? NEW_TAB_ROOM : 0),
        openCount,
        0,
      );
      const next = { ...files, fixedIsNamed: row.density === "full" };
      setLayout((current) =>
        current.density === next.density &&
        current.fixedIsNamed === next.fixedIsNamed &&
        current.selectedDensity === next.selectedDensity &&
        current.visibleCount === next.visibleCount
          ? current
          : next,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(strip);
    observer.observe(area);
    return () => {
      observer.disconnect();
    };
  }, [openCount, fixedCount, hasNew, scrolls]);

  // A scrolling row keeps the tab up in view, gliding to it as it changes or a
  // tab opens, and again once an opening tab has grown to its width.
  useEffect(() => {
    if (!scrolls) {
      return;
    }
    showTab(scrollerRef.current, selectedKey, "smooth");
    const timer = setTimeout(() => {
      showTab(scrollerRef.current, selectedKey, "smooth");
    }, TAB_MOTION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [scrolls, selectedKey, tabs.length]);
  const showSelectedAtOnce = useEffectEvent(() => {
    showTab(scrollerRef.current, selectedKey, "instant");
  });
  // A narrower row would otherwise slide its end over the selected tab's far
  // side. This watches the row rather than the scroller, whose width also
  // follows the tabs, so that a tab opening still glides into view.
  useEffect(() => {
    const row = rowRef.current;
    if (!scrolls || !row) {
      return;
    }
    const observer = new ResizeObserver(() => {
      showSelectedAtOnce();
    });
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [scrolls]);

  // The run of tabs there is room for, kept over the selection. It is the run
  // the row has once a closing tab is gone, so a tab past the row's end comes
  // in as the close starts rather than when the collapse ends.
  const selectedIndex = movableKeys.indexOf(selectedKey ?? "");
  const liveCount = Math.min(movableTabs.length, visibleCount);
  let start = Math.max(
    0,
    Math.min(selectedIndex - liveCount + 1, movableTabs.length - liveCount),
  );
  let visibleTabs = movableTabs.slice(start, start + liveCount);
  // While the pointer stays on the row after a close from under it, the tabs
  // drawn then keep their places and the closed tab's room stays empty, rather
  // than a tab past the row's end coming in and moving the others, unless the
  // tab now up is not among them.
  const keptTabs = keptWidths
    ? movableTabs.filter((tab) => keptWidths.has(tab.key))
    : [];
  const firstKept = keptTabs[0];
  if (
    firstKept &&
    (selectedIndex === -1 || keptWidths?.has(selectedKey ?? ""))
  ) {
    start = movableKeys.indexOf(firstKept.key);
    visibleTabs = keptTabs;
  }
  const visibleKeys = visibleTabs.map((tab) => tab.key);

  // A closing tab collapses where it stood among the tabs in view, by its
  // place in the whole row, ahead of anything since closed beside it.
  const drawnTabs = visibleTabs.map((tab) => ({ isClosing: false, tab }));
  for (const { index, tab } of collapsing.toSorted(
    (a, b) => a.index - b.index,
  )) {
    drawnTabs.splice(
      Math.min(Math.max(index - start, 0), drawnTabs.length),
      0,
      { isClosing: true, tab },
    );
  }
  const drawnKeys = drawnTabs.map(({ tab }) => tab.key);

  const isReordering = heldAt !== undefined;

  const selectRelative = (from: string, direction: -1 | 1) => {
    const index = orderedKeys.indexOf(from);
    if (index === -1) {
      return;
    }
    const next =
      orderedKeys[
        (index + direction + orderedKeys.length) % orderedKeys.length
      ];
    if (next !== undefined) {
      onSelect(next);
    }
  };

  const movableRow = (
    <div
      className={
        scrolls ? "flex shrink-0 items-center gap-1" : cn(TAB_ROW, EDGE_FADE)
      }
      ref={areaRef}
      role="none"
    >
      {drawnTabs.map(({ isClosing, tab }, index) => (
        <Tab
          density={tab.key === selectedKey ? selectedDensity : density}
          easesWidth={collapsing.length > 0}
          isArriving={arriving.includes(tab.key)}
          isCarried={carriedKey === tab.key}
          isClosing={isClosing}
          isMovable
          isScrolled={scrolls}
          isStill={isStill}
          isReordering={isReordering}
          {...(heldAt?.key === tab.key ? { heldGrab: heldAt.grabX } : {})}
          isSelected={tab.key === selectedKey}
          key={tab.key}
          keptWidth={keptWidths?.get(tab.key)}
          nextIsSelected={drawnKeys[index + 1] === selectedKey}
          onClose={() => {
            // A tab already on its way out is not closed twice: the
            // second close would keep it collapsing rather than gone.
            if (isClosing) {
              return;
            }
            // Its own cross or a middle press, so the pointer is over the
            // row unless a key pressed the cross.
            if (!scrolls && !isStill && rowRef.current?.matches(":hover")) {
              setKeptWidths(tabWidths(areaRef.current));
            }
            onClose(tab.key);
          }}
          onContextMenu={(event) => {
            onContextMenu?.(tab.key, event);
          }}
          {...(onTabPress
            ? {
                onPress: (event: React.PointerEvent<HTMLElement>) => {
                  onTabPress(tab.key, event);
                },
              }
            : {})}
          onSelect={() => {
            onSelect(tab.key);
          }}
          onSelectRelative={(direction) => {
            selectRelative(tab.key, direction);
          }}
          // The last tab keeps its hairline against the new-tab control,
          // so the control reads as part of the row rather than adrift.
          showSeparator={index < drawnTabs.length - 1 || hasNew}
          tab={tab}
        />
      ))}
      {/* Inside the row rather than after it, so it sits against the last
          tab while the tabs are short of the row and is pushed to the end
          once they fill it. It has no tab key, so a drag's measure never
          counts it. A scrolling row has it after the scroller, where it
          stays in view. */}
      {scrolls ? null : plus}
    </div>
  );

  return (
    <div
      className={cn("flex h-10 shrink-0 items-center gap-1 px-2", className)}
      onPointerLeave={() => {
        setKeptWidths(undefined);
      }}
      ref={rowRef}
      style={TAB_MOTION}
    >
      <div
        aria-label={label}
        className={scrolls ? "flex min-w-0 flex-1 items-center gap-1" : TAB_ROW}
        data-density={density}
        data-tab-count={tabs.length}
        ref={stripRef}
        role="tablist"
      >
        {fixedTabs.map((tab, index) => (
          <Tab
            density={selectedKey === tab.key || fixedIsNamed ? "full" : "icon"}
            isFixed
            isSelected={selectedKey === tab.key}
            key={tab.key}
            nextIsSelected={
              (fixedTabs[index + 1]?.key ?? visibleKeys[0]) === selectedKey
            }
            onContextMenu={(event) => {
              onContextMenu?.(tab.key, event);
            }}
            onSelect={() => {
              onSelect(tab.key);
            }}
            onSelectRelative={(direction) => {
              selectRelative(tab.key, direction);
            }}
            showSeparator={index < fixedTabs.length - 1 || drawnCount > 0}
            tab={tab}
          />
        ))}
        {scrolls ? (
          <>
            <motion.div
              className={cn(
                // The `strip` container: a tab here is never wider than what
                // the row shows of it. A container takes no width from what
                // it holds, so it takes the row's, which its tabs overfill.
                // `relative` makes it the tabs' offset parent, which
                // `showTab` measures against.
                "@container/strip relative -m-1 flex min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto p-1 scroll-fade-none",
                EDGE_FADE,
              )}
              layoutScroll
              // Refusing a middle press takes its mousedown with it, which is
              // what would start the system's autoscroll in a row that scrolls.
              onPointerDown={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                }
              }}
              // A wheel that only turns up and down scrolls the row sideways.
              onWheel={(event) => {
                const list = event.currentTarget;
                if (
                  list.scrollWidth > list.clientWidth &&
                  Math.abs(event.deltaY) > Math.abs(event.deltaX)
                ) {
                  list.scrollLeft += event.deltaY;
                }
              }}
              data-strip-scroller=""
              ref={scrollerRef}
            >
              {movableRow}
            </motion.div>
            {plus}
          </>
        ) : (
          movableRow
        )}
      </div>
    </div>
  );
}

/** The strip's plus, whose right click lists what was closed when the strip is given `newMenu`. */
function NewTabButton(props: ComponentProps<"button">) {
  return (
    <button
      aria-label={WINDOW_SHORTCUTS.newTab.label}
      className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground/70 hover:bg-foreground/8 hover:text-foreground data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground"
      type="button"
      {...props}
    >
      <PlusIcon className="size-4" />
    </button>
  );
}

/**
 * Lights the tab with `key` for a moment (`[data-tab-flash]` in globals.css),
 * so the eye lands on the tab something was brought up in rather than opened.
 * An attribute rather than a class, since the tab's className is React's and a
 * class put there would go with the render that selects the tab. Taken off and
 * put back with a layout read between, so a tab still lit starts over.
 */
export function flashStripTab(key: string) {
  const tab = document.querySelector<HTMLElement>(
    `[data-tab-key="${CSS.escape(key)}"]`,
  );
  if (!tab) {
    return;
  }
  tab.removeAttribute("data-tab-flash");
  tab.getBoundingClientRect();
  tab.setAttribute("data-tab-flash", "");
  const done = (event: AnimationEvent) => {
    if (event.animationName === "tab-flash") {
      tab.removeAttribute("data-tab-flash");
      tab.removeEventListener("animationend", done);
    }
  };
  tab.addEventListener("animationend", done);
}

/** How many frames a tab brought up has to be drawn in before it is not lit. */
const FLASH_WAIT_FRAMES = 30;

/**
 * Lights a tab once it is drawn (`flashStripTab`): a tab brought up in a
 * group that was not on screen is drawn only after the window has switched
 * to that group, a frame or more later.
 */
export function flashStripTabOnceDrawn(key: string) {
  let frames = 0;
  const attempt = () => {
    if (document.querySelector(`[data-tab-key="${CSS.escape(key)}"]`)) {
      flashStripTab(key);
    } else if (++frames < FLASH_WAIT_FRAMES) {
      requestAnimationFrame(attempt);
    }
  };
  requestAnimationFrame(attempt);
}

/**
 * Lights a tab a link brought up, once it is drawn: its tab in the strip
 * (`flashStripTab`), or, on a side with one tab and so no strip, the side it
 * fills, so a link to the tab already up still visibly does something.
 */
export function flashTabOnceDrawn(tab: { id: string }) {
  const key = tab.id;
  let frames = 0;
  const attempt = () => {
    if (document.querySelector(`[data-tab-key="${CSS.escape(key)}"]`)) {
      flashStripTab(key);
      return;
    }
    const side = [
      ...document.querySelectorAll<HTMLElement>(
        `[data-tab-up="${CSS.escape(tab.id)}"]`,
      ),
    ].find((each) => each.getClientRects().length > 0);
    if (side) {
      side.removeAttribute("data-side-flash");
      side.getBoundingClientRect();
      side.setAttribute("data-side-flash", "");
      const done = (event: AnimationEvent) => {
        if (event.animationName === "side-flash") {
          side.removeAttribute("data-side-flash");
          side.removeEventListener("animationend", done);
        }
      };
      side.addEventListener("animationend", done);
    } else if (++frames < FLASH_WAIT_FRAMES) {
      // oxlint-disable-next-line studio/no-loose-timers -- a bounded wait for a tab to be drawn; a missed flash costs nothing
      requestAnimationFrame(attempt);
    }
  };
  // oxlint-disable-next-line studio/no-loose-timers -- a bounded wait for a tab to be drawn; a missed flash costs nothing
  requestAnimationFrame(attempt);
}

/**
 * Scrolls a tab clear of its row's ends and of their fades, which are there only
 * where the row goes on: at its very end the scroll stops short, with the
 * padding's room left. Offsets are layout px, which is what scrollLeft is in
 * under the window's zoom.
 */
function showTab(
  list: HTMLElement | null,
  key: string | undefined,
  behavior: ScrollBehavior,
) {
  const tab = [
    ...(list?.querySelectorAll<HTMLElement>("[data-tab-key]") ?? []),
  ].find((element) => element.dataset.tabKey === key);
  if (!list || !tab) {
    return;
  }
  const room = SCROLL_ROOM + EDGE_FADE_WIDTH;
  const left = tab.offsetLeft - room;
  const right = tab.offsetLeft + tab.offsetWidth + room;
  // A row too narrow for the tab and its room on both sides centers it, so
  // its start and its close both stay in view.
  if (right - left > list.clientWidth) {
    list.scrollTo({
      behavior,
      left: tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2,
    });
  } else if (left < list.scrollLeft) {
    list.scrollTo({ behavior, left });
  } else if (right > list.scrollLeft + list.clientWidth) {
    list.scrollTo({ behavior, left: right - list.clientWidth });
  }
}

/** Move focus one tab along the strip, wrapping, to match the selection. */
function focusSiblingTab(from: Element, direction: -1 | 1) {
  const strip = from.closest('[role="tablist"]');
  if (!strip) {
    return;
  }
  const tabs = [...strip.querySelectorAll('[role="tab"]:not([aria-hidden])')];
  const index = tabs.indexOf(from);
  if (index === -1) {
    return;
  }
  const next = tabs[(index + direction + tabs.length) % tabs.length];
  if (next instanceof HTMLElement) {
    next.focus();
  }
}

/** What the strip can draw, from the room it has and the tabs sharing it. */
function stripLayout(
  available: number,
  count: number,
  fixedCount: number,
): StripLayout {
  const total = count + fixedCount;
  if (available <= 0 || total === 0) {
    return {
      density: "full",
      fixedIsNamed: true,
      selectedDensity: "full",
      visibleCount: count,
    };
  }

  const visibleCount = Math.min(
    count,
    Math.max(1, Math.floor((available + GAP) / (MIN_TAB + GAP)) - fixedCount),
  );
  const content = available - GAP * (visibleCount + fixedCount - 1);
  const equalShare = content / Math.max(1, visibleCount + fixedCount);

  if (equalShare >= NAME_FITS) {
    return {
      density: "full",
      fixedIsNamed: true,
      selectedDensity: "full",
      visibleCount,
    };
  }

  const reserved = Math.min(
    NAME_FITS,
    content - MIN_TAB * (visibleCount + fixedCount - 1),
  );
  if (visibleCount <= 1 || reserved < CLOSE_FITS) {
    const density = tabDensity(equalShare);
    return {
      density,
      fixedIsNamed: false,
      selectedDensity: density,
      visibleCount,
    };
  }

  return {
    density: tabDensity((content - reserved) / (visibleCount - 1)),
    fixedIsNamed: false,
    selectedDensity: tabDensity(reserved),
    visibleCount,
  };
}

/** The width of each tab in a row, in the layout px a style is in, by its key. */
function tabWidths(area: HTMLElement | null): Map<string, number> {
  const widths = new Map<string, number>();
  if (!area) {
    return widths;
  }
  // On-screen px over layout px, which differ by the window's zoom. A tab's
  // drawn width has fractions of a px that `offsetWidth` rounds away.
  const zoom = area.getBoundingClientRect().width / (area.offsetWidth || 1);
  for (const tab of area.querySelectorAll<HTMLElement>("[data-tab-key]")) {
    const key = tab.dataset.tabKey;
    if (key !== undefined) {
      widths.set(key, tab.getBoundingClientRect().width / zoom);
    }
  }
  return widths;
}

function Tab({
  density,
  easesWidth,
  heldGrab,
  isArriving,
  isCarried,
  isClosing,
  isFixed,
  isMovable = false,
  isReordering,
  isScrolled,
  isSelected,
  isStill,
  keptWidth,
  nextIsSelected,
  onClose,
  onContextMenu,
  onPress,
  onSelect,
  onSelectRelative,
  showSeparator,
  tab,
}: {
  density: TabDensity;
  /** A tab beside it is collapsing, so a change to its own width, as when it is the tab up next, keeps that tab's pace. */
  easesWidth?: boolean;
  /** In the pointer's hand: how far left of the pointer its left edge stands, on screen. */
  heldGrab?: number;
  isArriving?: boolean;
  isCarried?: boolean;
  /** Its strip is changing with nobody to see it, so nothing is on its way anywhere. */
  isStill?: boolean | undefined;
  isClosing?: boolean;
  isFixed?: boolean;
  /** One of the tabs that open room for each other and move with a motion, as fixed tabs do not. */
  isMovable?: boolean;
  /** Something is held over its row, so the tabs make way with a motion. */
  isReordering?: boolean;
  /** In a row that scrolls: as wide as its name wants, whatever the row's room. */
  isScrolled?: boolean;
  isSelected: boolean;
  /** The width it had when a tab beside it was closed from under the pointer, which it keeps rather than taking that tab's share. */
  keptWidth?: number | undefined;
  nextIsSelected: boolean;
  onClose?: () => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  /** A primary press, which the strip's owner may make a drag of. */
  onPress?: (event: React.PointerEvent<HTMLElement>) => void;
  onSelect: () => void;
  onSelectRelative: (direction: -1 | 1) => void;
  showSeparator: boolean;
  tab: StripTab;
}) {
  const isClosable = !isFixed && onClose !== undefined;
  const prefersReducedMotion = useReducedMotion();
  const isHeld = heldGrab !== undefined;
  const zoom = useAtomValue(zoomAtom);
  // A tab on its way out or being carried has nothing to say.
  const sharedTooltips = useSharedTooltips();
  const tooltipTrigger = useSharedTooltipTrigger(
    sharedTooltips,
    useId(),
    tab.tooltip && !isClosing && !isHeld
      ? {
          content: <TabTooltipCard tooltip={tab.tooltip} />,
          label: tab.tooltip.title,
          look: TAB_TOOLTIP_LOOK,
        }
      : null,
  );
  // What the tab is drawn moved by from its place in the row.
  const dragX = useMotionValue(0);
  // In the hand it stands at the pointer, wherever its place in the row has got to,
  // and settles into that place when it is let go. Stood again every frame, before
  // anything is drawn, since its place also moves with the pointer still: the row
  // closes up and opens with a transition.
  const tabRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = tabRef.current;
    if (heldGrab === undefined || !element) {
      return;
    }
    const stand = () => {
      dragX.set(offsetToStandAt(element, dragPoint.x - heldGrab));
    };
    stand();
    frame.preRender(stand, true);
    return () => {
      cancelFrame(stand);
    };
  }, [dragX, heldGrab]);
  const wasHeld = useRef(false);
  useLayoutEffect(() => {
    if (wasHeld.current && !isHeld) {
      if (prefersReducedMotion) {
        dragX.jump(0);
      } else {
        void animate(dragX, 0, SETTLE);
      }
    }
    wasHeld.current = isHeld;
  }, [dragX, isHeld, prefersReducedMotion]);
  useLayoutEffect(() => {
    if (isStill && !isHeld) {
      dragX.jump(0);
    }
  }, [dragX, isHeld, isStill]);

  const sizing = cn(
    isFixed
      ? cn("shrink-0", density !== "full" && "w-8")
      : isScrolled
        ? // A cap and floor to match the width, which the arriving motion
          // opens from nothing. A named tab is cut to the row's own width in
          // a narrow pane, so the one up shows its start and its close.
          cn(
            density === "icon"
              ? "w-8 max-w-8 min-w-0 shrink-0"
              : "w-40 max-w-[min(10rem,100cqw)] min-w-0 shrink-0",
            easesWidth &&
              "transition-[width,max-width] duration-(--tab-motion) ease-out motion-reduce:transition-none",
          )
        : cn(
            "max-w-60 flex-1 transition-[max-width] duration-(--tab-motion) ease-out motion-reduce:transition-none",
            easesWidth && "transition-[max-width,min-width]",
            { compact: "min-w-15", full: "min-w-20", icon: "min-w-8" }[density],
            keptWidth !== undefined &&
              (isClosing
                ? "pane-tab-leaving-kept"
                : "max-w-(--tab-kept-width)"),
          ),
    density === "icon" ? "justify-center px-1" : "gap-2 px-2.5",
  );

  const className = cn(
    "group/pane-tab relative flex h-8 cursor-default items-center rounded-lg text-sm font-medium",
    "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
    sizing,
    isSelected
      ? "text-foreground shadow-xs-soft"
      : // An opacity of the ink rather than a grey: the strip sits on the
        // project's tint in the window bar, and a fixed grey reads as dirt on
        // a colored ground.
        cn(
          "text-foreground/55 dark:text-foreground/65",
          !isReordering && "hover:bg-foreground/8 hover:text-foreground",
        ),
    // Over the tabs it passes.
    isHeld && "z-10 shadow-xs-soft",
    // Takes its place back as it left it, the tabs beside it making room.
    isHeld && GIVES_PLACE_UP,
    // Gone from the row while it is held elsewhere, the tabs beside it taking
    // its place. Classes rather than `style`: a motion element keeps a style
    // value it was once given, which a tab that closes never finds out and a
    // tab that comes back would be drawn with.
    isCarried &&
      cn(
        "pointer-events-none -mr-1! min-w-0! grow-0! px-0! opacity-0!",
        GIVES_PLACE_UP,
      ),
    isArriving && "pane-tab-arriving",
    isFixed && showSeparator && "mr-3",
    showSeparator &&
      !isSelected &&
      !nextIsSelected &&
      cn(
        // Gone under the pointer on either side of it: the tab's own hover,
        // or the new-tab control's, which is the one button a tab is ever
        // next to.
        "after:pointer-events-none after:absolute after:top-1/4 after:h-1/2 after:w-px after:bg-gray-300 after:content-[''] hover:after:hidden has-[+button:hover]:after:hidden dark:after:bg-border/50",
        isFixed ? "after:-right-2" : "after:-right-0.5",
      ),
    isClosing &&
      cn(
        "pointer-events-none transition-all duration-(--tab-motion) ease-out",
        // A tab of its own width has no share to give up, so it gives the
        // width. A class, since a motion element keeps a style value. What it
        // shows is cut to that width, since a scroller counts anything past it
        // as room to scroll and would jump once the tab is gone.
        isScrolled && "w-0! overflow-clip",
      ),
  );

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button === 1 && onClose) {
      onClose();
    } else if (event.button === 0) {
      onSelect();
      onPress?.(event);
    }
  };

  const hasIcon = tab.icon !== null && tab.icon !== undefined;
  const glints = tab.isWaiting === true && tab.glintIcon !== undefined;
  const contents = (
    <>
      {hasIcon && (
        <span
          className={cn(
            "relative flex size-4 shrink-0 items-center justify-center",
            glints && "waiting-shiny-icon",
          )}
        >
          {tab.icon}
          {glints && <IconGlint>{tab.glintIcon}</IconGlint>}
        </span>
      )}
      {tab.field ? (
        <span
          className="flex min-w-0 flex-1"
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
        >
          {tab.field}
        </span>
      ) : density === "icon" && hasIcon ? (
        <span className="sr-only">{tab.title}</span>
      ) : isFixed ? (
        <span
          className={cn(
            "min-w-0 whitespace-nowrap",
            tab.isWorking && "shiny-text",
          )}
        >
          {tab.title}
          {tab.isWorking && <ShimmerSweep text={tab.title} />}
        </span>
      ) : (
        // A name that does not fit fades out at its end, selected or not:
        // an ellipsis reads as a different name. It runs to the tab's end
        // until its X shows, when the fade moves in clear of the X. A badge
        // after it already stands clear of the X, so it runs up to the badge.
        <FadeTitle
          className={cn(
            "min-w-0 flex-1",
            !tab.badge &&
              (tab.chord !== undefined
                ? "title-fade-under-close"
                : isClosable &&
                  density !== "icon" &&
                  (isSelected
                    ? "title-fade-under-close"
                    : "group-hover/pane-tab:title-fade-under-close")),
            tab.isWorking && "shiny-text",
          )}
        >
          {tab.title}
          {tab.isWorking && <ShimmerSweep text={tab.title} />}
        </FadeTitle>
      )}
      {tab.badge && (
        // Clear of the X or the keys where they show, which stand over the
        // tab's end.
        <span
          className={cn(
            "flex shrink-0",
            density !== "icon" && tab.chord !== undefined
              ? "mr-4.5"
              : isClosable &&
                  !tab.field &&
                  density !== "icon" &&
                  tab.chord === undefined &&
                  (isSelected ? "mr-4.5" : "group-hover/pane-tab:mr-4.5"),
          )}
        >
          {tab.badge}
        </span>
      )}
      {tab.chord !== undefined && (
        // Over the tab's end in the close control's place, the title fading
        // out under it; after the icon where the tab shows only its icon.
        <ChordHint
          className={cn(
            "shrink-0",
            density !== "icon"
              ? "absolute top-1/2 right-1.5 -translate-y-1/2"
              : "ml-1",
          )}
        >
          {tab.chord}
        </ChordHint>
      )}
      {isClosable &&
        !tab.field &&
        density !== "icon" &&
        tab.chord === undefined && (
          <button
            aria-label={`Close ${tab.title}`}
            className={cn(
              "absolute top-1/2 right-1.5 size-5 -translate-y-1/2 items-center justify-center rounded-md hover:bg-foreground/10",
              "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
              isSelected ? "flex" : "hidden group-hover/pane-tab:flex",
            )}
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
            // A press here is not one on the tab, so it neither selects nor
            // drags it; a middle press still closes it, as anywhere on the tab.
            onPointerDown={(event) => {
              if (event.button !== 1) {
                event.stopPropagation();
              }
            }}
            type="button"
          >
            <XIcon className="size-3" />
          </button>
        )}
    </>
  );

  let surface: React.CSSProperties | undefined = isSelected
    ? SELECTED
    : undefined;
  if (isClosing) {
    surface = { ...surface, ...COLLAPSED };
  } else if (isHeld) {
    surface = isSelected ? SELECTED : CARRIED;
  }
  if (keptWidth !== undefined) {
    surface = {
      ...surface,
      "--tab-kept-width": `${keptWidth}px`,
    } as React.CSSProperties;
  }

  const handlers = {
    "aria-hidden": isClosing || undefined,
    // Its title alone: its icon and its X would be read into the name.
    ...(tab.field ? {} : { "aria-label": tab.title }),
    "aria-selected": isSelected,
    className,
    "data-density": density,
    "data-tab-key": tab.key,
    onContextMenu,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onSelect();
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const direction = event.key === "ArrowRight" ? 1 : -1;
        onSelectRelative(direction);
        focusSiblingTab(event.currentTarget, direction);
      }
    },
    // A click selects the tab without taking the keyboard from the screen,
    // which the tab coming up hands back to where it was in that tab.
    onMouseDown: (event: React.MouseEvent) => {
      if (event.button === 0) {
        event.preventDefault();
      }
    },
    onPointerDown,
    role: "tab",
    style: surface,
    tabIndex: isClosing || !isSelected ? -1 : 0,
    ...(tab.tooltip ? {} : { title: tab.title }),
  };

  const element = isMovable ? (
    <motion.div
      {...handlers}
      layout="position"
      ref={tabRef}
      style={{ ...surface, x: dragX }}
      transition={isReordering ? MAKE_WAY : LAND_IN_PLACE}
      {...(isHeld
        ? // Where the pointer says, and nowhere its place in the row is on its way to.
          { transformTemplate: () => `translateX(${dragX.get()}px)` }
        : zoom === 1
          ? {}
          : { transformTemplate: layoutMoveInZoom(zoom) })}
    >
      {contents}
    </motion.div>
  ) : (
    <div {...handlers}>{contents}</div>
  );

  if (!tab.tooltip) {
    return element;
  }
  // The wrapper stays while the tab closes or is carried, so the tab stays
  // the same element: a remount drops its collapse transition and the drag
  // gesture in hand. A tab on its way out or being carried has nothing to say.
  if (sharedTooltips) {
    return <Slot {...tooltipTrigger}>{element}</Slot>;
  }
  // It closes the moment the pointer leaves the tab: a hoverable tooltip
  // waits for a pointermove outside it, and a pointer gone into a page's
  // guest below sends none, so it would stay up over the page.
  return (
    <Tooltip>
      <TooltipTrigger
        asChild
        // A held pointer is carrying a tab, which over any tab would otherwise
        // read as hovering it.
        onPointerMove={(event) => {
          if (event.buttons !== 0) {
            event.preventDefault();
          }
        }}
      >
        {element}
      </TooltipTrigger>
      {isClosing || isHeld ? null : (
        <TooltipContent
          align="start"
          aria-label={tab.tooltip.title}
          className="pointer-events-none overflow-hidden rounded-xl p-0 shadow-float-lg"
          collisionPadding={8}
          side="bottom"
        >
          <TabTooltipCard tooltip={tab.tooltip} />
        </TooltipContent>
      )}
    </Tooltip>
  );
}

/** A tab's tooltip in the shared one (`ToolbarTooltipProvider`): from the tab's left edge, sliding along the strip. */
const TAB_TOOLTIP_LOOK: SharedTooltipLook = {
  align: "start",
  className: "rounded-xl shadow-float-lg",
  // Radix's default, which the strip's own tooltips open after.
  delay: 700,
  kind: "tab",
};

/** What hovering a tab shows: its whole name, a line under it, and a picture of it as it last was. */
function TabTooltipCard({
  tooltip,
}: {
  tooltip: NonNullable<StripTab["tooltip"]>;
}) {
  return (
    <div className={cn(tooltip.picture !== undefined && "w-80")}>
      <div className="px-3 py-2">
        <div className="truncate text-[13px] font-medium">{tooltip.title}</div>
        {tooltip.detail ? (
          <div className="truncate text-muted-foreground">{tooltip.detail}</div>
        ) : null}
      </div>
      {tooltip.picture !== undefined && (
        <div className="border-t border-border/60">
          <HoverPicture url={tooltip.picture} />
        </div>
      )}
    </div>
  );
}

/**
 * How far a tab moves, in the layout px a transform is in, for its left edge to
 * stand at an on-screen point, or as near as the row, which cuts off anything past
 * its ends, lets it.
 */
function offsetToStandAt(element: HTMLElement, left: number) {
  const list = element.closest<HTMLElement>("[role=tablist]");
  if (!list) {
    return 0;
  }
  const { left: listLeft, width } = list.getBoundingClientRect();
  // On screen px from layout px, which differ by the window's zoom.
  const zoom = width / list.offsetWidth;
  // In a row that scrolls, where the scroll has moved it, which its offset
  // leaves out.
  const scroller = element.closest<HTMLElement>("[data-strip-scroller]");
  const scrolled =
    scroller && list.contains(scroller) ? scroller.scrollLeft : 0;
  const standsAt =
    listLeft + (element.offsetLeft - list.offsetLeft - scrolled) * zoom;
  // Its drawn width, which a tab sized to its name has in fractions of a px.
  const farthest = listLeft + width - element.getBoundingClientRect().width;
  return (clamp(left, listLeft, farthest) - standsAt) / zoom;
}

function tabDensity(width: number): TabDensity {
  if (width >= NAME_FITS) {
    return "full";
  }
  return width >= CLOSE_FITS ? "compact" : "icon";
}
