import { scrollsInside } from "@/client/components/ui/scroll-owner/scroll-owner";
import { isShown } from "@/client/lib/keyboard-place";
import { describeElement, OVER_WINDOW_UI } from "@/client/lib/wheel-target";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";

/** How often a chat's wheels are checked, at most. */
const CHECK_GAP_MS = 2000;

/** How often main is told, at most. */
const TELL_GAP_MS = 30_000;

/** How long after the first wheel the chat is read again. */
const SETTLE_MS = 250;

/** The fewest wheels in that time worth a line: the last of a flick move nothing. */
const FEWEST_WHEELS = 4;

/** The least the wheels turn up or down together, in px, for a chat to have somewhere to go. */
const LEAST_TURN = 10;

/** How close to an end, in px, a chat counts as at it. */
const AT_END_PX = 2;

interface Check {
  across: number;
  before: number;
  down: number;
  framed: boolean;
  /** Something other than the chat rightly took one: a table inside it, a zoom, a menu. */
  isTaken: boolean;
  events: WheelEvent[];
  /** The window's element over the chat that the last wheel to miss it was aimed at. */
  over: Element | null;
  scrolls: number;
  /** Stops watching for scrolls and a frame. */
  stop: () => void;
  viewport: HTMLElement;
}

/**
 * Tells main about a chat on screen that a person's wheels did not scroll,
 * though it had room the way they turned: whether the wheels reached the chat
 * or another of the window's elements over it, and whether it scrolled and was
 * put back. Checked at most every two seconds and told at most once every 30.
 * A wheel the window never hears leaves no line. See
 * docs/follow-ups/chats-that-stop-scrolling.md.
 */
export function installChatWheels() {
  const controller = new AbortController();
  const { signal } = controller;
  let check: Check | null = null;
  let settling = 0;
  let checkedAt = Number.NEGATIVE_INFINITY;
  let toldAt = Number.NEGATIVE_INFINITY;
  document.addEventListener(
    "wheel",
    (event) => {
      if (!check) {
        if (
          event.timeStamp - checkedAt < CHECK_GAP_MS ||
          event.timeStamp - toldAt < TELL_GAP_MS
        ) {
          return;
        }
        const viewport = chatUnder(event);
        if (!viewport) {
          return;
        }
        checkedAt = event.timeStamp;
        const started = startCheck(viewport);
        check = started;
        window.clearTimeout(settling);
        settling = window.setTimeout(() => {
          check = null;
          started.stop();
          if (isStuck(started)) {
            toldAt = performance.now();
            tell(started);
          }
        }, SETTLE_MS);
      }
      hear(check, event);
    },
    { capture: true, passive: true, signal },
  );
  return () => {
    controller.abort();
    window.clearTimeout(settling);
    check?.stop();
  };
}

function chatUnder(event: WheelEvent) {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[data-slot="message-scroller-viewport"]',
    ),
  ].find((viewport) => isUnder(viewport, event) && isShown(viewport));
}

function isUnder(element: Element, { clientX, clientY }: WheelEvent) {
  const box = element.getBoundingClientRect();
  return (
    clientX >= box.left &&
    clientX < box.right &&
    clientY >= box.top &&
    clientY < box.bottom
  );
}

function startCheck(viewport: HTMLElement): Check {
  const check: Check = {
    across: 0,
    before: viewport.scrollTop,
    down: 0,
    events: [],
    framed: false,
    isTaken: false,
    over: null,
    scrolls: 0,
    stop: () => {
      viewport.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    },
    viewport,
  };
  const onScroll = () => {
    check.scrolls += 1;
  };
  viewport.addEventListener("scroll", onScroll, { passive: true });
  const frame = requestAnimationFrame(() => {
    check.framed = true;
  });
  return check;
}

function hear(check: Check, event: WheelEvent) {
  const { viewport } = check;
  const target = event.target instanceof Element ? event.target : null;
  check.events.push(event);
  check.down += event.deltaY;
  check.across += event.deltaX;
  if (event.ctrlKey || !target) {
    check.isTaken = true;
  } else if (viewport.contains(target)) {
    check.isTaken ||= scrollsInside(target, viewport, event.deltaY);
  } else if (
    // A swipe goes on to what it began on, wherever the pointer is by then.
    !isUnder(target, event) ||
    target.closest(OVER_WINDOW_UI)
  ) {
    check.isTaken = true;
  } else {
    check.over = target;
  }
}

function isStuck({
  across,
  before,
  down,
  events,
  isTaken,
  viewport,
}: Check): boolean {
  const end = viewport.scrollHeight - viewport.clientHeight;
  return (
    !isTaken &&
    events.length >= FEWEST_WHEELS &&
    Math.abs(down) >= LEAST_TURN &&
    Math.abs(down) > Math.abs(across) &&
    Math.abs(viewport.scrollTop - before) < 1 &&
    (down > 0 ? before < end - AT_END_PX : before > AT_END_PX) &&
    !events.some((event) => event.defaultPrevented) &&
    isShown(viewport)
  );
}

function tell({ down, events, framed, over, scrolls, viewport }: Check) {
  void safe(
    rpcClient.browser.noteChatStuck.call({
      down: Math.round(down),
      framed,
      mode: viewport.dataset.scrollMode ?? "none",
      over: over ? describeElement(over) : undefined,
      overflow: getComputedStyle(viewport).overflowY,
      room: Math.round(viewport.scrollHeight - viewport.clientHeight),
      scrolls,
      scrollTop: Math.round(viewport.scrollTop),
      wheels: events.length,
    }),
  );
}
