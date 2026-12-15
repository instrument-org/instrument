import type { WebContents } from "electron";

import { type BrowserEntry } from "./entry";
import { log } from "./log";

// A page on screen sometimes stops scrolling until something hides and shows
// it, with the person's clicks and keys still reaching it. Whether the wheel
// then moves nothing, or moves the page while the window keeps drawing an old
// frame, decides where the bug is; see
// docs/follow-ups/pages-that-stop-taking-the-wheel.md.

/** How often a page's wheels are checked, at most. */
const CHECK_GAP_MS = 2000;

/** How long after the wheel the page is read again. */
const SETTLE_MS = 250;

const checkedAt = new WeakMap<BrowserEntry, number>();

/** How often a page no slot shows logs a wheel of the person's, at most. */
const HIDDEN_WHEEL_GAP_MS = 30_000;

const hiddenWheelAt = new WeakMap<BrowserEntry, number>();

/**
 * Logs a wheel of the person's that reached a page no slot shows (parked,
 * asleep, or a spare), at most once every 30 seconds a page: Chromium sent
 * the wheel to a page other than the one on screen under the pointer.
 */
export function noteWheelOnHiddenPage(entry: BrowserEntry) {
  const now = Date.now();
  if (now - (hiddenWheelAt.get(entry) ?? 0) < HIDDEN_WHEEL_GAP_MS) {
    return;
  }
  hiddenWheelAt.set(entry, now);
  log.warn(
    `wheel reached hidden page targetId=${entry.targetId} asleep=${String(entry.asleep)} spare=${String(entry.spare)} parkedFor=${entry.parkedAt === 0 ? "never-shown" : `${now - entry.parkedAt}ms`}`,
  );
}

// Finds the box the wheel scrolls (the nearest scrollable one under the
// pointer, else the document), reads its scroll, then reads it again and asks
// for an animation frame once the wheel has had time to land. A page whose
// renderer has stopped drawing runs no animation frame.
const checkScript = (x: number, y: number) => `(() => {
  let box = document.elementFromPoint(${x}, ${y});
  while (box && box !== document.documentElement) {
    const { overflowY } = getComputedStyle(box);
    if (/auto|scroll/.test(overflowY) && box.scrollHeight > box.clientHeight) break;
    box = box.parentElement;
  }
  if (!box || box === document.documentElement) box = document.scrollingElement;
  if (!box) return null;
  const before = box.scrollTop;
  const room = box.scrollHeight - box.clientHeight;
  return new Promise((resolve) => {
    let framed = false;
    requestAnimationFrame(() => { framed = true; });
    setTimeout(() => resolve({ after: box.scrollTop, before, framed, room, visibility: document.visibilityState }), ${SETTLE_MS});
  });
})()`;

interface WheelReading {
  after: number;
  before: number;
  framed: boolean;
  room: number;
  visibility: string;
}

/**
 * Checks, at most every two seconds a page, that a wheel of the person's on
 * a page on screen moved what it was over and that the page still draws, and
 * logs one that did neither. A box already at either end is left out, since a
 * wheel there may rightly move nothing.
 */
export function checkWheel(
  entry: BrowserEntry,
  guest: WebContents,
  at: { x: number; y: number },
) {
  const now = Date.now();
  if (!entry.shown || now - (checkedAt.get(entry) ?? 0) < CHECK_GAP_MS) {
    return;
  }
  checkedAt.set(entry, now);
  void guest
    .executeJavaScript(checkScript(Math.round(at.x), Math.round(at.y)))
    .then((reading: WheelReading | null) => {
      if (!reading) {
        return;
      }
      const { after, before, framed, room, visibility } = reading;
      const midway = before > 0 && before < room;
      if ((midway && after === before) || !framed || visibility !== "visible") {
        log.warn(
          `wheel moved nothing targetId=${entry.targetId} scrollTop=${Math.round(before)}->${Math.round(after)} room=${Math.round(room)} framed=${String(framed)} visibility=${visibility} shown=${String(entry.shown)} asleep=${String(entry.asleep)}`,
        );
      }
    })
    .catch(() => undefined);
}
