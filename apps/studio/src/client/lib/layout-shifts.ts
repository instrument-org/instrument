import { rpcClient } from "@/client/rpc/client";
import { type LayoutShifts, MOST_MOVED } from "@/shared/layout-shifts";

import { describeTarget } from "./slow-interactions";

/** How long after the window starts its first report goes, with the launch's shifts in it. */
export const FIRST_REPORT_MS = 15_000;

/** How long a later stretch lasts, from its first shift to its report. */
export const STRETCH_MS = 5 * 60_000;

/** How long after the window starts a shift counts as the launch's. */
const LAUNCH_MS = 10_000;

/** A thing that moved less than this is not one a person sees jump. */
const MIN_PX = 4;

/** The parts of Chromium's `LayoutShift` entry read here, which TypeScript's DOM types leave out. */
export type LayoutShift = {
  /** A click, press or key came within the half second before, so the person likely caused it. */
  hadRecentInput: boolean;
  /** What moved, the five largest at most. */
  sources: readonly {
    currentRect: Pick<DOMRectReadOnly, "left" | "top">;
    node: Node | null;
    previousRect: Pick<DOMRectReadOnly, "left" | "top">;
  }[];
  startTime: number;
};

/**
 * Tells main when this window's contents move with nobody touching it: a
 * section pushed down by an answer that came late, which only a slow computer
 * shows. Chromium finds the shifts itself as it lays the window out, so a
 * window that holds still runs nothing here.
 */
export function watchLayoutShifts() {
  let tally = createShiftTally();
  let isStretching = false;
  new PerformanceObserver((list) => {
    // The type asked for below is the only one the observer is given.
    tally.add(list.getEntries() as unknown as LayoutShift[]);
    if (isStretching || tally.isEmpty()) {
      return;
    }
    isStretching = true;
    const untilFirst = FIRST_REPORT_MS - performance.now();
    // oxlint-disable-next-line studio/no-loose-timers -- the window reports for as long as it lives
    setTimeout(
      () => {
        const moved = tally.result();
        tally = createShiftTally();
        isStretching = false;
        rpcClient.window.noteLayoutShifts.call(moved).catch(() => {
          // A line for the log alone; the next stretch sends its own.
        });
      },
      untilFirst > 0 ? untilFirst : STRETCH_MS,
    );
  }).observe({
    // The window's first frames come before this runs.
    buffered: true,
    type: "layout-shift",
  });
}

/**
 * Adds up one stretch's shifts. Each thing that moved is described as its
 * entry arrives, while it is still on screen, and not kept.
 */
function createShiftTally() {
  const byTarget = new Map<string, LayoutShifts["most"][number]>();
  let atLaunch = 0;
  let maxPx = 0;
  let shifts = 0;
  return {
    add(entries: readonly LayoutShift[]) {
      for (const { hadRecentInput, sources, startTime } of entries) {
        const farthest = Math.max(0, ...sources.map(moveOf));
        if (hadRecentInput || farthest < MIN_PX) {
          continue;
        }
        shifts += 1;
        atLaunch += startTime < LAUNCH_MS ? 1 : 0;
        maxPx = Math.max(maxPx, farthest);
        const inShift = new Map<string, number>();
        for (const source of sources) {
          // Words with no element of their own around them are named by the one they are in.
          const target = describeTarget(
            source.node instanceof Text
              ? source.node.parentElement
              : source.node,
          );
          inShift.set(
            target,
            Math.max(inShift.get(target) ?? 0, moveOf(source)),
          );
        }
        for (const [target, px] of inShift) {
          const total = byTarget.get(target);
          byTarget.set(target, {
            px: Math.max(total?.px ?? 0, px),
            shifts: (total?.shifts ?? 0) + 1,
            sinceStartMs: total?.sinceStartMs ?? Math.round(startTime),
            target,
          });
        }
      }
    },
    isEmpty: () => shifts === 0,
    result: (): LayoutShifts => ({
      atLaunch,
      maxPx,
      most: [...byTarget.values()]
        .toSorted((a, b) => b.px - a.px)
        .slice(0, MOST_MOVED),
      shifts,
    }),
  };
}

function moveOf({
  currentRect,
  previousRect,
}: LayoutShift["sources"][number]): number {
  return Math.round(
    Math.hypot(
      currentRect.left - previousRect.left,
      currentRect.top - previousRect.top,
    ),
  );
}
