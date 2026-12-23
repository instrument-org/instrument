import ms from "ms";

import { otherDeviceUsesWorkspace } from "../computers";

/**
 * After this computer slept, a turn holds its next step a short while where
 * another device uses the workspace: the person may have stopped the turn,
 * moved it to another computer or gone on with the chat there meanwhile,
 * and those records reach the workspace folder only once its sync engine is
 * back. A computer that is offline goes on once the hold is over. What was
 * already under way as it slept (a command running, a request the provider
 * took) is not held.
 */
export const WAKE_HOLD_MS = ms("10 seconds");

const BEAT_MS = ms("5 seconds");

/** A gap between beats this long is the computer's sleep, or as good as one. */
const SLEPT_MS = ms("1 minute");

let lastBeat: number | undefined;
let holdsUntil = 0;

/** Notes a sleep once the clock has moved on by more than a beat's wait. */
function beat(): void {
  const now = Date.now();
  if (lastBeat !== undefined && now - lastBeat >= SLEPT_MS) {
    holdsUntil = now + WAKE_HOLD_MS;
  }
  lastBeat = now;
}

/** Watches for this computer's sleeps from now on. Answers what stops it. */
export function watchForSleep(): () => void {
  beat();
  const timer = setInterval(beat, BEAT_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
    lastBeat = undefined;
    holdsUntil = 0;
  };
}

/** Resolves once a step may start: at once, but just after a sleep. */
export async function heldAfterWake(signal: AbortSignal): Promise<void> {
  // The step can come before the first beat after the sleep does.
  if (lastBeat !== undefined) {
    beat();
  }
  const left = holdsUntil - Date.now();
  if (left <= 0 || signal.aborted || !(await otherDeviceUsesWorkspace())) {
    return;
  }
  await new Promise<void>((resolve) => {
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", over);
      resolve();
    };
    const timer = setTimeout(over, left);
    signal.addEventListener("abort", over);
  });
}
