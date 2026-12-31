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
import { cn } from "@/client/lib/utils";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { XIcon } from "@phosphor-icons/react/X";
import { clamp } from "radashi";
import {
  animate,
  cancelFrame,
  frame,
  motion,
  type MotionValue,
  type Transition,
  useMotionValue,
  useReducedMotion,
  useTransform,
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
import {
  leftInList,
  TAB_GAP,
  type TabDensity,
  tabStripLayout,
} from "./tab-strip-layout";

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
  /**
   * A second drawing of a one-color icon, which takes the amber glint while
   * the tab waits on the person. Left out for a picture, which stays as it is.
   */
  glintIcon?: ReactNode;
  /** An agent is at work in it: its name shimmers gray. A chat's icon is the spinner by then (`ChatMark`). */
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

// The control that adds a tab, and the gap it holds: room the tabs cannot use.
const NEW_TAB_ROOM = 32 + TAB_GAP;

// How a tab let go settles into its place, however fast it was moving: critically
// damped, so it arrives at once and does not hang short of its place or pass it.
const SETTLE = { type: "spring", damping: 63, stiffness: 1000 } as const;

// How long a tab takes to leave the row, to arrive in it or to take a new place
// or width.
const TAB_MOTION_MS = 150;
const TAB_MOTION = {
  duration: TAB_MOTION_MS / 1000,
  ease: "easeOut",
} satisfies Transition;
// How the tabs beside one held make way for it.
const MAKE_WAY = {
  duration: 0.2,
  ease: [0.4, 0, 0.1, 1],
} satisfies Transition;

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

// The room around the tabs inside a scrolling row, the `p-1` it draws, in layout
// px. A scroller clips at its padding edge whatever `overflow-clip-margin` says,
// so a row exactly as tall as its tabs would slice the selected tab's shadow flat.
const SCROLL_ROOM = 4;

/**
 * A row of tabs: an even share of the row each, compressing together to
 * icons and then scrolling its icons with the one up still named, the one
 * being read held wide enough for its name and close, closed by the middle
 * button or the cross. Every tab stands where one layout of the row puts it
 * (`tabStripLayout`) and moves there from wherever it is, so arriving,
 * leaving, the row closing up and a held tab's neighbors making way are all
 * one motion. A press on a tab is the owner's to make a drag of
 * (`onTabPress`); a tab held over the row stands at the pointer (`heldAt`),
 * the others making room, and one carried off gives its place up
 * (`carriedKey`).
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
  /** A primary press on a tab, which may become a drag. */
  onTabPress?: (key: string, event: React.PointerEvent<HTMLElement>) => void;
  selectedKey: string | undefined;
  tabs: StripTab[];
}) {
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
  const keys = tabs.map((tab) => tab.key);
  const prefersReducedMotion = useReducedMotion() === true;

  const rowRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState<{ index: number; tab: StripTab }[]>(
    [],
  );
  // The tabs that opened since the list last changed, which start at no width.
  const [arriving, setArriving] = useState<string[]>([]);
  // The tabs as last drawn, so a tab gone from the list since is drawn on its
  // way out from wherever it went: its own cross, the middle button, a chord,
  // a menu, or anything else that closed it.
  const [seen, setSeen] = useState(tabs);
  const [group, setGroup] = useState(groupKey);
  // The room the tabs share while a close from under the pointer holds them
  // where they were, until the pointer leaves the row or a tab opens, so the
  // next tab's close lands where the last one was, as Chromium's strip does.
  const [heldRoom, setHeldRoom] = useState<number>();
  // The tabs closed from under the pointer and still in the list, each with
  // what the row gives up as it goes. A page's tab stays until its page has
  // answered the close, and the others keep their widths until it leaves.
  const [pressedClosed, setPressedClosed] = useState<
    { end: number; key: string; taken: number }[]
  >([]);
  // The room the tabs have, once the row has been measured.
  const [room, setRoom] = useState<number>();
  // Where each drawn tab's right edge is this frame, so a tab opening beside
  // one still narrowing starts at its edge rather than on top of it.
  const rightEdges = useRef(new Map<string, () => number>());

  const isListChanged =
    keys.length !== seen.length ||
    keys.some((key, index) => key !== seen[index]?.key);
  if (
    group !== groupKey ||
    (seen.length > 0 &&
      !seen.some((tab) => keys.includes(tab.key)) &&
      keys.length > 0) ||
    (isStill && (isListChanged || arriving.length + closing.length > 0))
  ) {
    // The whole strip was swapped for another set (another window), so
    // none of these tabs are arriving: they were already open, somewhere the
    // user was not looking, and animating them in makes a switch feel like
    // five tabs opening at once.
    setGroup(groupKey);
    setSeen(tabs);
    setArriving([]);
    setClosing([]);
    setHeldRoom(undefined);
    setPressedClosed([]);
  } else if (isListChanged) {
    const seenKeys = seen.map((tab) => tab.key);
    const opened = keys.filter((key) => !seenKeys.includes(key));
    const closed = seen.flatMap((tab, index) =>
      keys.includes(tab.key) ? [] : [{ index, tab }],
    );
    setSeen(tabs);
    setArriving(opened);
    const left = pressedClosed.filter(({ key }) => !keys.includes(key));
    if (left.length > 0) {
      setPressedClosed(pressedClosed.filter(({ key }) => keys.includes(key)));
    }
    if (opened.length > 0) {
      setHeldRoom(undefined);
    } else if (left.length > 0) {
      setHeldRoom(
        left.reduce(
          (held, { taken }) => held - taken,
          heldRoom ?? Math.max(...left.map(({ end }) => end)),
        ),
      );
    }
    if (closed.length > 0 && !prefersReducedMotion) {
      setClosing((current) => [
        ...current.filter(
          ({ tab }) => !closed.some((gone) => gone.tab.key === tab.key),
        ),
        ...closed,
      ]);
    }
  } else if (seen !== tabs) {
    // A tab goes by the name and icon it had last, not the ones it opened with.
    setSeen(tabs);
  }

  // Collapsing is not the same as closed: a tab reopened on its way out is in
  // the list again and is drawn whole.
  const collapsing = closing.filter(({ tab }) => !keys.includes(tab.key));
  // A closing tab collapses where it stood in the row, ahead of anything
  // since closed beside it.
  const drawn = tabs.map((tab) => ({
    isClosing: false,
    tab,
  }));
  for (const { index, tab } of collapsing.toSorted(
    (a, b) => a.index - b.index,
  )) {
    drawn.splice(Math.min(index, drawn.length), 0, { isClosing: true, tab });
  }
  const layout = tabStripLayout({
    heldRoom,
    room: room ?? 0,
    selectedKey,
    slots: drawn.map(({ isClosing, tab }) => ({
      key: tab.key,
      state: isClosing
        ? "closing"
        : tab.key === carriedKey
          ? "carried"
          : "open",
    })),
  });
  const { scrolls } = layout;
  const placeOf = (key: string | undefined) =>
    layout.tabs.find((place) => place.key === key);

  // The row's room, measured before anything is drawn in it, and again as
  // the window or a side is resized, which moves the tabs at once.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) {
      return;
    }
    const apply = () => {
      setRoom(Math.max(0, strip.clientWidth - (hasNew ? NEW_TAB_ROOM : 0)));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(strip);
    return () => {
      observer.disconnect();
    };
  }, [hasNew]);

  const heldKey = heldAt?.key;
  let lifted: string | undefined;
  if (heldKey !== undefined) {
    lifted = scrolls ? `[data-tab-key="${heldKey}"]` : '[role="tab"]';
  }
  useEdgeFade(scrolls ? scrollerRef : areaRef, { lifted, scrolls });

  // A scrolling row keeps the tab up in view, gliding to where the layout
  // puts it as it changes or a tab opens, and again once the row has grown
  // to take it.
  const showSelected = useEffectEvent((behavior: ScrollBehavior) => {
    showTab(scrollerRef.current, placeOf(selectedKey), behavior);
  });
  useEffect(() => {
    if (!scrolls) {
      return;
    }
    showSelected("smooth");
    const timer = setTimeout(() => {
      showSelected("smooth");
    }, TAB_MOTION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [scrolls, selectedKey, tabs.length]);
  // A narrower row would otherwise slide its end over the selected tab's far
  // side.
  useEffect(() => {
    if (!scrolls) {
      return;
    }
    showSelected("instant");
  }, [room, scrolls]);

  const isReordering = heldAt !== undefined;
  const jumps = prefersReducedMotion || isStill === true;
  const easing = {
    jumps,
    room,
    transition: isReordering ? MAKE_WAY : TAB_MOTION,
  };
  const end = useEased(layout.end, easing);
  const plusLeft = useTransform(() => end.get() + TAB_GAP);

  const selectRelative = (from: string, direction: -1 | 1) => {
    const index = keys.indexOf(from);
    if (index === -1) {
      return;
    }
    const next = keys[(index + direction + keys.length) % keys.length];
    if (next !== undefined) {
      onSelect(next);
    }
  };

  const drawnTabs =
    room === undefined
      ? null
      : drawn.map(({ isClosing, tab }, index) => {
          const place = placeOf(tab.key);
          return (
            <Tab
              arrives={arriving.includes(tab.key)}
              arrivesAt={() => {
                const before = drawn[index - 1]?.tab.key;
                return (
                  (before === undefined
                    ? undefined
                    : rightEdges.current.get(before)?.()) ?? 0
                );
              }}
              density={place?.density ?? "icon"}
              isCarried={carriedKey === tab.key}
              isClosing={isClosing}
              isReordering={isReordering}
              {...(heldAt?.key === tab.key ? { heldGrab: heldAt.grabX } : {})}
              isSelected={tab.key === selectedKey}
              isStill={isStill}
              key={tab.key}
              left={place?.left ?? 0}
              easing={easing}
              nextIsSelected={drawn[index + 1]?.tab.key === selectedKey}
              onClose={() => {
                // A tab already on its way out is not closed twice: the
                // second close would keep it collapsing rather than gone.
                if (isClosing) {
                  return;
                }
                // Its own cross or a middle press, so the pointer is over the
                // row unless a key pressed the cross.
                if (!scrolls && !isStill && rowRef.current?.matches(":hover")) {
                  setPressedClosed((pressed) => [
                    ...pressed.filter(({ key }) => key !== tab.key),
                    {
                      end: layout.end,
                      key: tab.key,
                      taken: (place?.width ?? 0) + TAB_GAP,
                    },
                  ]);
                }
                onClose(tab.key);
              }}
              onContextMenu={(event) => {
                onContextMenu?.(tab.key, event);
              }}
              onDrawn={(rightEdge) => {
                rightEdges.current.set(tab.key, rightEdge);
                return () => {
                  if (rightEdges.current.get(tab.key) === rightEdge) {
                    rightEdges.current.delete(tab.key);
                  }
                };
              }}
              onGone={() => {
                setClosing((current) =>
                  current.filter((each) => each.tab.key !== tab.key),
                );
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
              showSeparator={index < drawn.length - 1 || hasNew}
              tab={tab}
              width={place?.width ?? 0}
            />
          );
        });

  return (
    <div
      className={cn("flex h-10 shrink-0 items-center gap-1 px-2", className)}
      onPointerLeave={() => {
        setHeldRoom(undefined);
        setPressedClosed([]);
      }}
      ref={rowRef}
    >
      <div
        aria-label={label}
        className="flex h-8 min-w-0 flex-1 items-center gap-1"
        data-tab-count={tabs.length}
        ref={stripRef}
        role="tablist"
      >
        {scrolls ? (
          <>
            <div
              className={cn(
                "relative -m-1 flex min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto p-1 scroll-fade-none",
                EDGE_FADE,
              )}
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
              // A key each for the two rows: React would make one into the
              // other, and Motion leaves the `left` of the new-tab control on
              // the box around the tabs.
              key="scrolling"
              ref={scrollerRef}
            >
              <motion.div
                className="relative h-8 shrink-0"
                role="none"
                style={{ width: end }}
              >
                {drawnTabs}
              </motion.div>
            </div>
            {plus}
          </>
        ) : (
          // Cuts off anything past the row's ends, with room left around the
          // tabs for the selected tab's shadow, which a row exactly as tall
          // as its tabs would slice flat.
          <div
            className={cn(
              "relative h-8 min-w-0 flex-1 overflow-clip [overflow-clip-margin:4px]",
              EDGE_FADE,
            )}
            key="whole"
            ref={areaRef}
            role="none"
          >
            {drawnTabs}
            {plus && (
              // Against the last tab while the tabs are short of the row, and
              // at its end once they fill it. It has no tab key, so a drag's
              // measure never counts it.
              <motion.div className="absolute top-0" style={{ left: plusLeft }}>
                {plus}
              </motion.div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A length that moves to `target` from wherever it is, as Chromium's
 * `BoundsAnimator` does: a new target takes over from the current value, an
 * unchanged one leaves it alone, and a change of the row's `room` (the
 * window or a side resized) or `jumps` puts it there at once. `onDone` runs
 * once it has arrived.
 */
function useEased(
  target: number,
  {
    from,
    jumps,
    onDone,
    room,
    transition,
  }: {
    /** Where it starts, read as it is first drawn. */
    from?: (() => number) | number;
    jumps: boolean;
    onDone?: () => void;
    room: number | undefined;
    transition: Transition;
  },
): MotionValue<number> {
  const value = useMotionValue(typeof from === "number" ? from : target);
  const aimedAt = useRef(from === undefined ? target : undefined);
  const roomAt = useRef(room);
  useLayoutEffect(() => {
    const isResized = roomAt.current !== room;
    roomAt.current = room;
    if (aimedAt.current === undefined && typeof from === "function") {
      value.jump(from());
    }
    if (aimedAt.current === target) {
      if (onDone && !value.isAnimating() && value.get() === target) {
        onDone();
      }
      return;
    }
    aimedAt.current = target;
    if (jumps || isResized) {
      value.jump(target);
      onDone?.();
      return;
    }
    void animate(value, target, {
      ...transition,
      ...(onDone ? { onComplete: onDone } : {}),
    });
  });
  return value;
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
 * Scrolls a tab's place in the row (from `tabStripLayout`) clear of its ends
 * and of their fades, which are there only where the row goes on: at its very
 * end the scroll stops short, with the padding's room left.
 */
function showTab(
  list: HTMLElement | null,
  place: { left: number; width: number } | undefined,
  behavior: ScrollBehavior,
) {
  if (!list || !place) {
    return;
  }
  const start = SCROLL_ROOM + place.left;
  const room = SCROLL_ROOM + EDGE_FADE_WIDTH;
  const left = start - room;
  const right = start + place.width + room;
  // A row too narrow for the tab and its room on both sides centers it, so
  // its start and its close both stay in view.
  if (right - left > list.clientWidth) {
    list.scrollTo({
      behavior,
      left: start - (list.clientWidth - place.width) / 2,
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

function Tab({
  arrives,
  arrivesAt,
  density,
  easing,
  heldGrab,
  isCarried,
  isClosing,
  isReordering,
  isSelected,
  isStill,
  left,
  nextIsSelected,
  onClose,
  onContextMenu,
  onDrawn,
  onGone,
  onPress,
  onSelect,
  onSelectRelative,
  showSeparator,
  tab,
  width,
}: {
  /** It opened since the strip last changed, so it starts at no width. */
  arrives: boolean;
  /** Where its left edge starts when it arrives: the right edge of the tab before it, wherever that is now. */
  arrivesAt: () => number;
  density: TabDensity;
  /** How it moves to its place and width (`useEased`). */
  easing: Omit<Parameters<typeof useEased>[1], "from" | "onDone">;
  /** In the pointer's hand: how far left of the pointer its left edge stands, on screen. */
  heldGrab?: number;
  isCarried?: boolean;
  /** Its strip is changing with nobody to see it, so nothing is on its way anywhere. */
  isStill?: boolean | undefined;
  isClosing?: boolean;
  /** Something is held over its row, so the tabs make way with a motion. */
  isReordering?: boolean;
  isSelected: boolean;
  /** Where it stands in the row, in layout px. */
  left: number;
  nextIsSelected: boolean;
  onClose?: () => void;
  onContextMenu?: (event: React.MouseEvent) => void;
  /** It is drawn, with how to read its right edge this frame; the cleanup it returns runs when it goes. */
  onDrawn: (rightEdge: () => number) => () => void;
  /** Its collapse after a close has ended. */
  onGone: () => void;
  /** A primary press, which the strip's owner may make a drag of. */
  onPress?: (event: React.PointerEvent<HTMLElement>) => void;
  onSelect: () => void;
  onSelectRelative: (direction: -1 | 1) => void;
  showSeparator: boolean;
  tab: StripTab;
  /** How wide the row's layout makes it, nothing once it is closing or carried off. */
  width: number;
}) {
  const isClosable = onClose !== undefined;
  const prefersReducedMotion = useReducedMotion();
  const isHeld = heldGrab !== undefined;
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
  // What it shows, kept as it was while it narrows to nothing on its way out.
  const [shown, setShown] = useState(density);
  if (!isClosing && !isCarried && density !== shown) {
    setShown(density);
  }
  const placed = useEased(left, {
    ...easing,
    ...(arrives ? { from: arrivesAt } : {}),
  });
  const sized = useEased(width, {
    ...easing,
    ...(arrives ? { from: 0 } : {}),
    ...(isClosing ? { onDone: onGone } : {}),
  });
  useLayoutEffect(
    () => onDrawn(() => placed.get() + sized.get()),
    [onDrawn, placed, sized],
  );
  const opacity = useEased(isClosing || isCarried ? 0 : 1, {
    ...easing,
    ...(arrives ? { from: 0 } : {}),
  });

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
      dragX.set(
        offsetToStandAt(element, dragPoint.x - heldGrab, {
          left: placed.get(),
          width: sized.get(),
        }),
      );
    };
    stand();
    frame.preRender(stand, true);
    return () => {
      cancelFrame(stand);
    };
  }, [dragX, heldGrab, placed, sized]);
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

  // What it shows is cut to its width, which narrows past its padding on the
  // way in and out, so the padding is inside what is cut; the hairline after
  // it is in the margin.
  const sizing = "absolute top-0 overflow-clip [overflow-clip-margin:2px]";
  const inside = cn(
    "flex size-full shrink-0 items-center",
    shown === "icon" ? "justify-center px-1" : "gap-2 px-2.5",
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
    // Gone from the row while it is held elsewhere, the tabs beside it taking
    // its place.
    isCarried && "pointer-events-none",
    showSeparator &&
      !isSelected &&
      !nextIsSelected &&
      cn(
        // Gone under the pointer on either side of it: the tab's own hover,
        // or the new-tab control's, which is the one button a tab is ever
        // next to.
        "after:pointer-events-none after:absolute after:top-1/4 after:h-1/2 after:w-px after:bg-gray-300 after:content-[''] hover:after:hidden has-[+button:hover]:after:hidden dark:after:bg-border/50",
        "after:-right-0.5",
      ),
    isClosing && "pointer-events-none",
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
      ) : shown === "icon" && hasIcon ? (
        <span className="sr-only">{tab.title}</span>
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
                  shown !== "icon" &&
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
            shown !== "icon" && tab.chord !== undefined
              ? "mr-4.5"
              : isClosable &&
                  !tab.field &&
                  shown !== "icon" &&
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
            shown !== "icon"
              ? "absolute top-1/2 right-1.5 -translate-y-1/2"
              : "ml-1",
          )}
        >
          {tab.chord}
        </ChordHint>
      )}
      {isClosable &&
        !tab.field &&
        shown !== "icon" &&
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
  if (isHeld) {
    surface = isSelected ? SELECTED : CARRIED;
  }

  const handlers = {
    "aria-hidden": isClosing || undefined,
    // Its title alone: its icon and its X would be read into the name.
    ...(tab.field ? {} : { "aria-label": tab.title }),
    "aria-selected": isSelected,
    className,
    "data-arriving": arrives || undefined,
    "data-density": shown,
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

  const element = (
    <motion.div
      {...handlers}
      ref={tabRef}
      style={{ ...surface, left: placed, opacity, width: sized, x: dragX }}
      {...(isHeld
        ? // Where the pointer says, and nowhere its place in the row is on its way to.
          { transformTemplate: () => `translateX(${dragX.get()}px)` }
        : {})}
    >
      <div className={inside}>{contents}</div>
    </motion.div>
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
 * How far a tab moves for its left edge to stand at a point across the window, or as near as the row, which cuts off anything past
 * its ends, lets it. `place` is where the row has it this frame, which its
 * offset, drawn the frame before, would trail while it moves.
 */
function offsetToStandAt(
  element: HTMLElement,
  left: number,
  place: { left: number; width: number },
) {
  const list = element.closest<HTMLElement>("[role=tablist]");
  if (!list) {
    return 0;
  }
  const { left: listLeft, width } = list.getBoundingClientRect();
  // In a row that scrolls, where the scroll has moved it, which its offset
  // leaves out.
  const scroller = element.closest<HTMLElement>("[data-strip-scroller]");
  const scrolled =
    scroller && list.contains(scroller) ? scroller.scrollLeft : 0;
  const box = leftInList(element, list) - element.offsetLeft;
  const standsAt = listLeft + box + place.left - scrolled;
  const farthest = listLeft + width - place.width;
  return clamp(left, listLeft, farthest) - standsAt;
}
