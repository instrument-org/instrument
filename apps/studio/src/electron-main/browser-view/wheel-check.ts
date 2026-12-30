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

/** The fewest further wheels in that time that make a box which stayed put worth a line: the last of a flick move nothing. */
const FEWEST_WHEELS = 3;

/** The least the page's own wheels turn up or down, in px, for the box to have somewhere to go. */
const LEAST_TURN = 10;

/** How close to an end, in px, a box counts as at it: a zoomed page's scroll stops at a fraction of one. */
const AT_END_PX = 2;

const checks = new WeakMap<BrowserEntry, { at: number; wheels: number }>();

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
// renderer has stopped drawing runs no animation frame. `room` is null over
// a frame, whose scroll is out of reach, and over a document that is not to
// scroll. `down` and `across` add up the wheels the page hears meanwhile, each
// way canceling the other, `taken` says it kept one for itself, as a map does,
// and `missedBox` that one landed outside the box: the pointer had moved
// since main last heard where it was.
const checkScript = (at: Point | null) => `(() => {
  const x = ${at ? String(at.x) : "innerWidth / 2"};
  const y = ${at ? String(at.y) : "innerHeight / 2"};
  let box = document.elementFromPoint(x, y);
  while (box?.shadowRoot) {
    const inner = box.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === box) break;
    box = inner;
  }
  const isFrame = /^(iframe|frame|object|embed)$/i.test(box?.tagName ?? "");
  while (box && box !== document.documentElement) {
    if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) break;
    box = box.assignedSlot ?? box.parentElement ?? box.getRootNode().host;
  }
  let isHeld = false;
  if (!box || box === document.documentElement || box === document.scrollingElement) {
    box = document.scrollingElement;
    isHeld = [document.documentElement, document.body].some(
      (each) => each && /hidden|clip/.test(getComputedStyle(each).overflowY),
    );
  }
  const before = box?.scrollTop ?? 0;
  const room = !box || isFrame || isHeld ? null : box.scrollHeight - box.clientHeight;
  const heard = [];
  const hear = (event) => heard.push(event);
  addEventListener("wheel", hear, { capture: true, passive: true });
  let framed = false;
  requestAnimationFrame(() => { framed = true; });
  return new Promise((resolve) => setTimeout(() => {
    removeEventListener("wheel", hear, { capture: true });
    resolve({
      across: heard.reduce((sum, event) => sum + event.deltaX, 0),
      after: box?.scrollTop ?? 0,
      before,
      down: heard.reduce((sum, event) => sum + event.deltaY, 0),
      framed,
      heard: heard.length,
      missedBox: heard.some((event) => !event.composedPath().includes(box)),
      room,
      taken: heard.some((event) => event.defaultPrevented),
      visibility: document.visibilityState,
    });
  }, ${SETTLE_MS}));
})()`;

type Point = { x: number; y: number };

interface WheelReading {
  across: number;
  after: number;
  before: number;
  down: number;
  framed: boolean;
  heard: number;
  missedBox: boolean;
  room: null | number;
  taken: boolean;
  visibility: string;
}

/**
 * Checks, at most every two seconds a page, that wheels of the person's on a
 * page on screen moved what they were over and that the page still draws, and
 * logs one that did neither. Told of every wheel, with where the pointer last
 * was in the page (`at`), or null before it has moved there, when the page's
 * middle stands in. Left out, since each may rightly move nothing: a box with
 * no room the way the wheels turned, a swipe more sideways than not, wheels
 * that landed on another box, and a page that took the wheel for itself.
 */
export function checkWheel(
  entry: BrowserEntry,
  guest: WebContents,
  at: Point | null,
) {
  const now = Date.now();
  const last = checks.get(entry);
  if (last && now - last.at < CHECK_GAP_MS) {
    last.wheels += 1;
    return;
  }
  if (!entry.shown) {
    return;
  }
  const check = { at: now, wheels: 0 };
  checks.set(entry, check);
  const zoom = guest.getZoomFactor();
  void guest
    .executeJavaScript(checkScript(at && { x: at.x / zoom, y: at.y / zoom }))
    .then((reading: WheelReading) => {
      const { after, before, framed, heard, room, visibility } = reading;
      const isStuck =
        room !== null &&
        after === before &&
        check.wheels >= FEWEST_WHEELS &&
        (heard === 0
          ? before > AT_END_PX && before < room - AT_END_PX
          : shouldHaveMoved({ ...reading, room }));
      if (entry.shown && (isStuck || !framed || visibility !== "visible")) {
        log.warn(
          `wheel moved nothing targetId=${entry.targetId} scrollTop=${Math.round(before)}->${Math.round(after)} room=${room === null ? "unknown" : Math.round(room)} wheels=${check.wheels} heard=${heard} framed=${String(framed)} visibility=${visibility} asleep=${String(entry.asleep)}`,
        );
      }
    })
    .catch(() => undefined);
}

/** Whether the wheels a page heard should have moved the box under the pointer. */
function shouldHaveMoved({
  across,
  before,
  down,
  missedBox,
  room,
  taken,
}: WheelReading & { room: number }): boolean {
  return (
    !taken &&
    !missedBox &&
    Math.abs(down) >= LEAST_TURN &&
    Math.abs(down) > Math.abs(across) &&
    (down > 0 ? before < room - AT_END_PX : before > AT_END_PX)
  );
}
