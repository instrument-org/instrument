import { safe } from "@orpc/client";

import { isPointerHeld } from "@/client/lib/page-pointer";
import { pageZoom } from "@/client/lib/page-zoom";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type PressesOffBy, type SystemPress } from "@/shared/system-press";

import { describeTarget } from "./slow-interactions";

/** How long a press has to reach the window after macOS gave it to the app. */
const REACH_MS = 500;
/** How far apart main's and the window's reading of one press may be. */
const SAME_PRESS_MS = 1000;
const SAME_PLACE_PX = 4;
/** The least time between two told, so a person pressing over and over writes a few lines. */
const TOLD_GAP_MS = 5000;

const CONTROL =
  'button, a[href], input, textarea, select, [role="button"], [role="tab"], [role="menuitem"], [contenteditable="true"]';

/**
 * Tells main about a press on one of the window's controls that did nothing:
 * macOS gave it to the app and the window never heard it, or the window heard
 * it with presses turned off for all of it. A web page's presses go to its own
 * process and are left out. macOS only, where the app hears of a press before
 * Chromium does. See docs/follow-ups/presses-that-do-nothing.md.
 */
export function watchMissedPresses(signal: AbortSignal) {
  if (!isMacOS()) {
    return;
  }
  const missed = createMissedPresses(signal);
  void (async () => {
    const [, presses] = await safe(
      rpcClient.window.events.systemPress.call(undefined, { signal }),
    );
    if (!presses) {
      return;
    }
    await safe(
      (async () => {
        for await (const press of presses) {
          missed(press);
        }
      })(),
    );
  })();
}

/** Hears the window's presses, and answers what takes each one macOS gave it. */
export function createMissedPresses(signal: AbortSignal) {
  let heard: { at: number; offBy: PressesOffBy; x: number; y: number }[] = [];
  let toldAt = Number.NEGATIVE_INFINITY;
  window.addEventListener(
    "pointerdown",
    (event) => {
      heard = [
        ...heard.slice(-9),
        // Read before any handler, since a press starts a drag's hold itself.
        {
          at: Date.now(),
          offBy: pressesOffBy(),
          x: event.clientX,
          y: event.clientY,
        },
      ];
    },
    { capture: true, signal },
  );
  return (press: SystemPress) => {
    const x = press.x / pageZoom();
    const y = press.y / pageZoom();
    // oxlint-disable-next-line studio/no-loose-timers -- the window listens for as long as it lives
    setTimeout(() => {
      const apart = (each: { at: number }) => Math.abs(each.at - press.at);
      // The nearest in time, since a double click is two in one place.
      const own = heard
        .filter(
          (each) =>
            apart(each) < SAME_PRESS_MS &&
            Math.hypot(each.x - x, each.y - y) < SAME_PLACE_PX,
        )
        .toSorted((a, b) => apart(a) - apart(b))[0];
      const offBy = own?.offBy ?? pressesOffBy();
      const control = document.elementFromPoint(x, y)?.closest(CONTROL);
      const didNothing = own
        ? offBy !== "nothing"
        : offBy !== "nothing" || Boolean(control);
      if (signal.aborted || !didNothing || press.at - toldAt < TOLD_GAP_MS) {
        return;
      }
      toldAt = press.at;
      void safe(
        rpcClient.window.noteMissedPress.call({
          offBy,
          on: control ? describeTarget(control) : undefined,
          press,
          wasHeard: own !== undefined,
        }),
      );
    }, REACH_MS);
  };
}

function pressesOffBy(): PressesOffBy {
  if (isPointerHeld("tab-held")) {
    return "held";
  }
  return document.body.style.pointerEvents === "none" &&
    !document.documentElement.hasAttribute("data-overlay-open")
    ? "leftover"
    : "nothing";
}
