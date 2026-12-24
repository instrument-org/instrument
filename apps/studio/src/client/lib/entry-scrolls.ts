import { type ParsedLocation } from "@tanstack/react-router";

import { shouldRestoreScroll } from "./scroll-restoration";
import { type TabRouter } from "./tab-router";
import {
  RESTORE_LONGEST_MS,
  restoreTabView,
  scrollsOf,
} from "./tab-view-state";
import { type TabView } from "@/shared/tabs";

/** Where a tab's screen was scrolled at each history entry it left, by the entry's key. */
const scrollsByRouter = new WeakMap<
  TabRouter,
  Map<string, TabView["scrolls"]>
>();

/** What a person does that takes the scrolling over from a screen putting it back. */
const TAKEOVER_EVENTS = ["keydown", "pointerdown", "wheel"] as const;

function entryKey(location: ParsedLocation) {
  return location.state.__TSR_key ?? location.href;
}

/**
 * Scrolls a tab's screen back to where it was at a history entry as Back or
 * Forward returns to it, and leaves a new entry at the top. Only what scrolls
 * inside `root` is read or written, so a tab never moves another tab's screen,
 * in a split or behind it, as the router's own restoration does: that one
 * listens to the whole document and finds its elements there by selector.
 *
 * Pages whose scroller keeps its own place (`shouldRestoreScroll`) are left
 * alone. Gives back how to stop.
 */
export function keepEntryScrolls(router: TabRouter, root: HTMLElement) {
  let saved = scrollsByRouter.get(router);
  if (!saved) {
    saved = new Map();
    scrollsByRouter.set(router, saved);
  }
  const scrolls = saved;
  const offsets = new Map<Element, { left: number; top: number }>();
  const onScroll = (event: Event) => {
    const { target } = event;
    if (target instanceof Element) {
      offsets.set(target, { left: target.scrollLeft, top: target.scrollTop });
    }
  };
  let stopRestoring: (() => void) | undefined;
  const takeOver = () => {
    stopRestoring?.();
    stopRestoring = undefined;
  };
  root.addEventListener("scroll", onScroll, { capture: true, passive: true });
  for (const type of TAKEOVER_EVENTS) {
    root.addEventListener(type, takeOver, { capture: true, passive: true });
  }
  const unsubscribeLeave = router.subscribe("onBeforeLoad", (event) => {
    takeOver();
    for (const element of offsets.keys()) {
      if (!element.isConnected) {
        offsets.delete(element);
      }
    }
    if (event.fromLocation) {
      scrolls.set(entryKey(event.fromLocation), scrollsOf(root, offsets));
    }
  });
  const unsubscribeArrive = router.subscribe("onRendered", (event) => {
    const kept = scrolls.get(entryKey(event.toLocation));
    if (!kept || !shouldRestoreScroll({ location: event.toLocation })) {
      return;
    }
    takeOver();
    stopRestoring = restoreTabView(
      root,
      { focus: null, scrolls: kept },
      () => undefined,
      { longestMs: RESTORE_LONGEST_MS },
    );
  });
  return () => {
    takeOver();
    unsubscribeLeave();
    unsubscribeArrive();
    root.removeEventListener("scroll", onScroll, { capture: true });
    for (const type of TAKEOVER_EVENTS) {
      root.removeEventListener(type, takeOver, { capture: true });
    }
  };
}
