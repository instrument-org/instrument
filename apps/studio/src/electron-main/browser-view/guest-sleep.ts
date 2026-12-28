import type { WebContents } from "electron";

import { whileEmbedderComposites } from "./embedder-draw";
import { type BrowserEntry, hasGuest } from "./entry";
import { log } from "./log";

// A guest no slot shows stays in paint-host, laid out and painted so capture
// and CDP input keep working, and with background throttling off it draws
// every frame of whatever the page animates, for as long as the tab lives. A
// guest asleep stops drawing: the pool hides its element (`visibility:
// hidden`) and its background throttling comes back on, so it renders no
// frames, runs no animation frames and has its timers throttled. The page and
// its state stay as they were, so waking it is undoing both and waiting for a
// frame, with no reload.

/** How long a woken guest is given to render a frame before the command that woke it goes on anyway. */
const WAKE_FRAME_TIMEOUT_MS = 2000;

/** How long the wake waits between frame probes. */
const PROBE_GAP_MS = 16;

const FRAME_PROBE_SCRIPT =
  "new Promise((resolve) => { requestAnimationFrame(() => resolve(true)); setTimeout(() => resolve(false), 250); })";

/** Wakes already under way, so a burst of commands waits on one frame. */
const waking = new WeakMap<BrowserEntry, Promise<void>>();

/**
 * Whether a guest may sleep: not while a slot shows it, its page is in HTML
 * full screen, the page that opened it could still hear from it, or it is
 * busy the way the discard rules count it (sound, a download, DevTools).
 */
export function mayGuestSleep(
  entry: BrowserEntry,
  doing: { busy: boolean; fullScreen: boolean },
): boolean {
  return !entry.shown && mayStopDrawing(entry, doing);
}

/** Whether a guest a slot shows may rest while its window is covered: by the same rules, but for being shown. */
export function mayGuestRest(
  entry: BrowserEntry,
  doing: { busy: boolean; fullScreen: boolean },
): boolean {
  return entry.shown && mayStopDrawing(entry, doing);
}

function mayStopDrawing(
  entry: BrowserEntry,
  { busy, fullScreen }: { busy: boolean; fullScreen: boolean },
): boolean {
  const guest = entry.webContents;
  return (
    hasGuest(entry) &&
    guest !== null &&
    !guest.isDestroyed() &&
    // The page that opened this one may be waiting on it, as a sign-in's
    // opener is, for as long as the link between them holds: until either
    // goes, or either cuts it. Nothing else says which of them still expects
    // an answer, and a sign-in can take as long as the person does.
    guest.opener == null &&
    !fullScreen &&
    !busy
  );
}

/** Puts the guest to sleep; the caller has checked `mayGuestSleep` and tells the pool. */
export function sleepGuest(entry: BrowserEntry, guest: WebContents) {
  entry.asleep = true;
  guest.setBackgroundThrottling(true);
  log.info(`guest asleep targetId=${entry.targetId}`);
}

/** Lets a shown guest stop drawing with its window (`covered-pages.ts`); the caller has checked `mayGuestRest`. */
export function restGuest(entry: BrowserEntry) {
  entry.resting = true;
  entry.webContents?.setBackgroundThrottling(true);
  log.info(`guest resting targetId=${entry.targetId}`);
}

/** Ends a guest's rest as its window comes back into view, which draws it with nothing to wait for. */
export function unrestGuest(entry: BrowserEntry) {
  if (!entry.resting) {
    return;
  }
  entry.resting = false;
  const guest = entry.webContents;
  if (guest && !guest.isDestroyed()) {
    guest.setBackgroundThrottling(false);
  }
}

/**
 * Wakes a sleeping or resting guest, the caller telling the pool to show its element
 * again: settles once the guest has rendered a frame, or after
 * WAKE_FRAME_TIMEOUT_MS, so the command behind it never hangs on the wake.
 */
export function wakeGuest(
  entry: BrowserEntry,
  tellPool: () => void,
): Promise<void> {
  const pending = waking.get(entry);
  if (pending) {
    return pending;
  }
  const guest = entry.webContents;
  const stopped = entry.asleep || entry.resting;
  entry.resting = false;
  if (!stopped || !guest || guest.isDestroyed()) {
    entry.asleep = false;
    return Promise.resolve();
  }
  entry.asleep = false;
  guest.setBackgroundThrottling(false);
  tellPool();
  const startedAt = Date.now();
  const woken = (async () => {
    try {
      const drew = await whileEmbedderComposites(guest, firstFrame(guest));
      log.info(
        `guest awake targetId=${entry.targetId} frame=${drew ? "yes" : "no"} after=${Date.now() - startedAt}ms`,
      );
    } finally {
      waking.delete(entry);
    }
  })();
  waking.set(entry, woken);
  return woken;
}

// Asks the guest for an animation frame until it renders one or the wake's
// budget runs out. The pool's element becomes visible a round trip after the
// wake, so the first asks can come back empty.
async function firstFrame(guest: WebContents): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let outOfTime = false;
  const deadline = new Promise<false>((resolve) => {
    timeout = setTimeout(() => {
      outOfTime = true;
      resolve(false);
    }, WAKE_FRAME_TIMEOUT_MS);
  });
  const drawn = (async () => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by the deadline's timer while a frame was awaited
    while (!outOfTime && !guest.isDestroyed()) {
      const drew: unknown = await guest
        .executeJavaScript(FRAME_PROBE_SCRIPT)
        .catch(() => false);
      if (drew === true) {
        return true;
      }
      // A probe that fails at once, as on a guest on its way out, settles in
      // a microtask, so without a task between probes the loop would hold the
      // main thread and the deadline's timer could never run.
      await new Promise((resolve) => setTimeout(resolve, PROBE_GAP_MS));
    }
    return false;
  })();
  try {
    // A page whose main thread is blocked never answers the probe, so the
    // wait is bounded here rather than in the page.
    return await Promise.race([drawn, deadline]);
  } finally {
    clearTimeout(timeout);
    outOfTime = true;
  }
}
