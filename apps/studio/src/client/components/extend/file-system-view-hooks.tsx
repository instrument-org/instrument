import { LOADER_DELAY_MS } from "@/client/components/ui/delayed";
import * as React from "react";
import {
  type Box,
  boxBetween,
  edgeScrollSpeed,
  type Point,
} from "./file-system-marquee";

import type { MarqueeControl } from "./file-system-types";
import { type ListingNav, selectionModeOf } from "./file-system-view";

// Scrolls the item at `index` into the viewport when it sits outside it —
// virtualized views need this because off-window items have no DOM node to
// call scrollIntoView on.
export function scrollIndexIntoView({
  horizontal = false,
  index,
  itemSize,
  itemStride,
  leadingPx = 0,
  viewport,
}: {
  horizontal?: boolean;
  index: number;
  itemSize: number;
  itemStride: number;
  leadingPx?: number;
  viewport: HTMLDivElement | null;
}) {
  if (!viewport || index < 0) return;
  const start = leadingPx + index * itemStride;
  const end = start + itemSize;
  const scrollStart = horizontal ? viewport.scrollLeft : viewport.scrollTop;
  const viewportSize = horizontal
    ? viewport.clientWidth
    : viewport.clientHeight;
  let nextScrollStart: null | number = null;
  if (start < scrollStart) {
    nextScrollStart = start;
  } else if (end > scrollStart + viewportSize) {
    nextScrollStart = end - viewportSize;
  }
  if (nextScrollStart === null) return;
  if (horizontal) {
    viewport.scrollLeft = nextScrollStart;
  } else {
    viewport.scrollTop = nextScrollStart;
  }
}
// Windowed rendering: with a fixed item stride only the items intersecting the viewport — plus
// `overscan` on each side — are mounted, so views stay flat-cost at
// thousands of entries. The window keeps a one-item margin before
// recomputing (scrolling doesn't re-render per item) and that margin also
// guarantees single-step keyboard moves land on a mounted neighbor.
export function useVirtualWindow({
  count,
  horizontal = false,
  itemStride,
  leadingPx = 0,
  overscan = 8,
  viewportRef,
}: {
  count: number;
  horizontal?: boolean;
  itemStride: number;
  leadingPx?: number;
  overscan?: number;
  viewportRef: React.RefObject<HTMLDivElement | null>;
}) {
  // Kept in items from the viewport's start, whatever the count: a count
  // that grows (a grid taking fewer columns as it narrows) is drawn to the
  // window's end in the same render, so no item leaves and comes back.
  const [window_, setWindow] = React.useState(() => ({
    end: overscan * 2,
    start: 0,
  }));
  React.useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || itemStride <= 0) return;
    const update = () => {
      const scrollStart =
        (horizontal ? viewport.scrollLeft : viewport.scrollTop) - leadingPx;
      // A viewport not laid out yet (a hidden tab, a window opened while the
      // computer slept) measures 0. The window's own size stands in for it,
      // so the rows a person sees first are drawn even if nothing measures
      // again.
      const viewportSize =
        (horizontal ? viewport.clientWidth : viewport.clientHeight) ||
        (horizontal ? window.innerWidth : window.innerHeight);
      const firstVisible = Math.max(0, Math.floor(scrollStart / itemStride));
      const lastVisible = Math.ceil((scrollStart + viewportSize) / itemStride);
      setWindow((previous) => {
        if (
          previous.start <= Math.max(0, firstVisible - 1) &&
          previous.end >= lastVisible + 1
        ) {
          return previous;
        }
        return {
          end: lastVisible + overscan,
          start: Math.max(0, firstVisible - overscan),
        };
      });
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(viewport);
    // Measured again when the window comes back into view or to the front,
    // where a resize observer can have stayed quiet while it was away.
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    return () => {
      viewport.removeEventListener("scroll", update);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
    };
  }, [horizontal, itemStride, leadingPx, overscan, viewportRef]);
  return {
    end: Math.min(count, window_.end),
    start: Math.min(count, window_.start),
  };
}
/** How far a press on empty space travels before it is a box being dragged rather than a click. */
const MARQUEE_SLOP_PX = 4;
/**
 * A press on empty space dragged across the rows, which selects what it
 * reaches as it goes, the way the Finder's does: a box drawn over the icons
 * (`shape: "box"`), a run of rows in the list and the columns, with nothing
 * drawn (`shape: "run"`). The view says what is reached (`hitTest`, given the
 * box and both its ends in the coordinates of `containerRef`, the element its
 * rows are laid out in) and draws `overlay` over its scroll area; the press
 * itself keeps whatever the view did with it.
 */
export function useMarquee({
  containerRef,
  hitTest,
  marquee,
  shape,
  viewportRef,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  hitTest: (box: Box, ends: { from: Point; to: Point }) => readonly string[];
  marquee: MarqueeControl;
  shape: "box" | "run";
  viewportRef: React.RefObject<HTMLElement | null>;
}) {
  const [drawn, setDrawn] = React.useState<Box | null>(null);
  // The click a released box ends in is the box's, not a press on empty space.
  const claimedClickRef = React.useRef(false);
  const hitTestRef = React.useRef(hitTest);
  React.useEffect(() => {
    hitTestRef.current = hitTest;
  });
  const stopRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => stopRef.current?.(), []);
  const start = (
    event: React.PointerEvent,
    {
      onBegin,
      order,
    }: {
      /** The box began, before it touches anything. */
      onBegin?: () => void;
      /** The rows the box can reach, in the order the view draws them. */
      order?: () => readonly string[];
    } = {},
  ) => {
    const container = containerRef.current;
    const viewport = viewportRef.current;
    if (
      event.button !== 0 ||
      event.pointerType === "touch" ||
      !container ||
      !viewport
    ) {
      return;
    }
    stopRef.current?.();
    const mode = selectionModeOf(event);
    // Pointer coordinates are the window's; lengths inside are the zoomed
    // layout's, so a point is divided by how much larger the view is drawn.
    const scaleOf = () =>
      viewport.offsetHeight > 0
        ? viewport.getBoundingClientRect().height / viewport.offsetHeight
        : 1;
    const toContent = (client: Point): Point => {
      const scale = scaleOf();
      const box = container.getBoundingClientRect();
      return {
        x: (client.x - box.left) / scale,
        y: (client.y - box.top) / scale,
      };
    };
    const origin = toContent({ x: event.clientX, y: event.clientY });
    const pressed = { x: event.clientX, y: event.clientY };
    let pointer = pressed;
    let isDragging = false;
    let frame = 0;
    const draw = () => {
      const bounds = viewport.getBoundingClientRect();
      // The box stops at the edges of what is on screen, as the Finder's
      // does, while the view scrolls on under a pointer held past them.
      const held = {
        x: Math.min(Math.max(pointer.x, bounds.left), bounds.right),
        y: Math.min(Math.max(pointer.y, bounds.top), bounds.bottom),
      };
      const to = toContent(held);
      const box = boxBetween(origin, to);
      marquee.touch(hitTestRef.current(box, { from: origin, to }));
      if (shape === "run") return;
      const scale = scaleOf();
      const containerBox = container.getBoundingClientRect();
      setDrawn({
        ...box,
        x: box.x + (containerBox.left - bounds.left) / scale,
        y: box.y + (containerBox.top - bounds.top) / scale,
      });
    };
    const scroll = () => {
      if (!isDragging) return;
      const bounds = viewport.getBoundingClientRect();
      const speed = edgeScrollSpeed({
        bottom: bounds.bottom,
        pointer: pointer.y,
        top: bounds.top,
      });
      if (speed !== 0) {
        viewport.scrollTop += speed / scaleOf();
      }
      frame = requestAnimationFrame(scroll);
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== event.pointerId) return;
      pointer = { x: move.clientX, y: move.clientY };
      if (!isDragging) {
        if (
          Math.hypot(pointer.x - pressed.x, pointer.y - pressed.y) <
          MARQUEE_SLOP_PX
        ) {
          return;
        }
        isDragging = true;
        onBegin?.();
        marquee.begin(mode, order?.() ?? null);
        frame = requestAnimationFrame(scroll);
      }
      draw();
    };
    const onScroll = () => {
      if (isDragging) draw();
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      viewport.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
      stopRef.current = null;
      setDrawn(null);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== event.pointerId) return;
      const dragged = isDragging;
      stop();
      if (dragged) {
        claimedClickRef.current = true;
        // The click follows the release at once, when it comes at all.
        setTimeout(() => {
          claimedClickRef.current = false;
        });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    stopRef.current = stop;
  };
  return {
    /** Whether the click now arriving ends a box, which the view leaves alone. */
    claimClick: () => claimedClickRef.current,
    overlay:
      drawn === null ? null : (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
        >
          <div
            className="absolute rounded-[2px] border border-foreground/25 bg-foreground/10"
            data-file-system-marquee=""
            style={{
              height: drawn.height,
              left: drawn.x,
              top: drawn.y,
              width: drawn.width,
            }}
          />
        </div>
      ),
    start,
  };
}
/** The view on screen walks the rows; the last one drawn holds the keys. */
export function useListingNav(
  navRef: React.RefObject<ListingNav | null>,
  nav: ListingNav,
) {
  const ownRef = React.useRef<ListingNav | null>(null);
  React.useLayoutEffect(() => {
    navRef.current = nav;
    ownRef.current = nav;
  });
  // A layout cleanup, so a view leaving lets go before the one replacing it
  // takes the keys, and never after.
  React.useLayoutEffect(
    () => () => {
      if (navRef.current === ownRef.current) navRef.current = null;
    },
    [navRef],
  );
}
/**
 * The keyboard onto a row by its path: at once when it is drawn, or once it
 * is, as a row scrolled into a virtual window or a column not mounted yet.
 */
export function useFocusWhenDrawn<T extends HTMLElement>(
  refs: React.RefObject<Map<string, T>>,
  {
    enabled,
    preventScroll,
  }: {
    /** False while something outside holds the keyboard and walks the rows from there. */
    enabled: boolean;
    /** Whether the view scrolls the row in itself, rather than leaving it to the focus. */
    preventScroll: boolean;
  },
) {
  const pendingRef = React.useRef<null | string>(null);
  React.useEffect(() => {
    const path = pendingRef.current;
    if (!path) return;
    const element = refs.current.get(path);
    if (element) {
      pendingRef.current = null;
      element.focus({ preventScroll });
    }
  });
  return (path: string) => {
    if (!enabled) {
      pendingRef.current = null;
      return;
    }
    const element = refs.current.get(path);
    if (element) {
      pendingRef.current = null;
      element.focus({ preventScroll });
    } else {
      pendingRef.current = path;
    }
  };
}
/**
 * The folders among `loading` that have been loading for a moment: a read
 * that ends sooner never shows as one.
 */
export function useSlowLoads(
  loading: ReadonlySet<string>,
  ms = LOADER_DELAY_MS,
) {
  const [slow, setSlow] = React.useState<ReadonlySet<string>>(new Set());
  React.useEffect(() => {
    if (loading.size === 0) return;
    const timeout = window.setTimeout(() => {
      setSlow(new Set(loading));
    }, ms);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [loading, ms]);
  return React.useMemo(
    () => new Set([...slow].filter((path) => loading.has(path))),
    [loading, slow],
  );
}
