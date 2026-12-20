import { publisher } from "@/electron-main/rpc/publisher";
import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import { type InputEvent } from "electron";

/**
 * How long a ping can go unanswered before its page counts as not
 * responding: Chromium's own hang monitor waits `kHungRendererDelay` for an
 * input event's ack (15s on desktop, `components/input/input_constants.h`),
 * then pings the renderer's main thread and waits `kHungRendererPingTimeout`
 * (1s) more before it reports a hang (`RenderInputRouter::OnInputEventAckTimeout`).
 */
export const PAGE_HANG_MS = 15_000 + 1000;

/**
 * How long after the person's last press or key the page is pinged again
 * each time it answers. Whether a ping runs before or after the script the
 * input starts is up to the renderer, so one ping alone can answer just
 * before a page locks up.
 */
const FOLLOW_INPUT_MS = 1000;

/** The pause between one answered ping and the next while following input. */
const PING_GAP_MS = 250;

/**
 * The input that starts or follows a watch: presses, releases, keys and
 * taps, which the page answers on its main thread and the person waits on.
 * Pointer moves and scrolls are left out: the compositor often answers those
 * alone, and a pointer passing over a page asks nothing of it.
 */
const WATCHED_INPUT = new Set<InputEvent["type"]>([
  "char",
  "gestureTap",
  "keyDown",
  "keyUp",
  "mouseDown",
  "mouseUp",
  "rawKeyDown",
  "touchEnd",
  "touchStart",
]);

export function isWatchedInput(type: InputEvent["type"]): boolean {
  return WATCHED_INPUT.has(type);
}

/** What the watch on one guest needs from it. */
interface Guest {
  /**
   * Whether a missed answer counts right now: the tab is on screen, and
   * nothing the page is waiting on holds its main thread (a dialog of its
   * own, a breakpoint in DevTools) or stops it (sleep).
   */
  counts: () => boolean;
  /**
   * Asks the page's main thread for an answer, settling once it gives one.
   * Nothing should interrupt the page to get it, or a page stuck in a loop
   * would answer.
   */
  ping: () => Promise<unknown>;
  /**
   * Logs where the page's main thread is stuck, read once per watch when the
   * page first counts as not responding.
   */
  readStack: () => Promise<void>;
  /** What Reload does for a page stuck this way. */
  reload: () => void;
}

interface Watch extends Guest {
  guestId: number;
  /** Whether the page missed its time and nobody chose Wait since. */
  hung: boolean;
  /** Whether a ping is out, unanswered. */
  pinging: boolean;
  /** When the person last pressed or typed in the page. */
  pressedAt: number;
  /** Whether its stack was read, which one watch does once. */
  stackRead: boolean;
  targetId: BrowserTargetId;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * The tabs' pages that stopped answering the person, by guest. A person's
 * press or key pings the page's main thread, again each time it answers
 * until `FOLLOW_INPUT_MS` after their last; a ping not answered within
 * `PAGE_HANG_MS` puts the page here until it answers, the person chooses
 * Wait (which gives it the same time again), or the guest goes or moves on
 * to another page. An agent's input never starts a watch, so a page that
 * hangs under an agent comes up only once the person presses in it.
 *
 * Electron's own `unresponsive` event never comes for a tab's guest: Electron
 * drops it for a contents with a debugger attached
 * (`ShouldIgnoreUnresponsiveRenderer`), and main keeps one on every guest.
 */
export function createPageHangs(onChange: () => void) {
  const watches = new Map<number, Watch>();

  const isCurrent = (watch: Watch) => watches.get(watch.guestId) === watch;

  const arm = (watch: Watch) => {
    clearTimeout(watch.timer);
    watch.timer = setTimeout(() => {
      if (!isCurrent(watch)) {
        return;
      }
      if (!watch.counts()) {
        arm(watch);
        return;
      }
      watch.hung = true;
      onChange();
      if (!watch.stackRead) {
        watch.stackRead = true;
        void watch.readStack();
      }
    }, PAGE_HANG_MS);
  };

  const forget = (guestId: number) => {
    const watch = watches.get(guestId);
    if (!watch) {
      return;
    }
    clearTimeout(watch.timer);
    watches.delete(guestId);
    if (watch.hung) {
      onChange();
    }
  };

  const ping = (watch: Watch) => {
    watch.pinging = true;
    arm(watch);
    const answered = () => {
      if (!isCurrent(watch)) {
        return;
      }
      if (Date.now() - watch.pressedAt >= FOLLOW_INPUT_MS) {
        forget(watch.guestId);
        return;
      }
      clearTimeout(watch.timer);
      watch.pinging = false;
      if (watch.hung) {
        watch.hung = false;
        onChange();
      }
      watch.timer = setTimeout(() => {
        if (isCurrent(watch) && !watch.pinging) {
          ping(watch);
        }
      }, PING_GAP_MS);
    };
    watch.ping().then(answered, answered);
  };

  const hungWatchOf = (targetId: BrowserTargetId) =>
    [...watches.values()].find(
      (watch) => watch.hung && watch.targetId === targetId,
    );

  return {
    /** Forgets the guest's watch: it went, or moved on to another page. */
    forget,
    /** The tabs whose page is not responding, for the window to draw over. */
    list(): BrowserTargetId[] {
      return [...watches.values()]
        .filter((watch) => watch.hung)
        .map((watch) => watch.targetId);
    },
    /**
     * A press or key of the person's reached the guest. A ping already out
     * keeps its clock, as Chromium's one clock covers every input in flight.
     */
    pressed(guestId: number, targetId: BrowserTargetId, guest: Guest) {
      const watch = watches.get(guestId);
      if (watch) {
        watch.pressedAt = Date.now();
        return;
      }
      const started: Watch = {
        ...guest,
        guestId,
        hung: false,
        pinging: false,
        pressedAt: Date.now(),
        stackRead: false,
        targetId,
        timer: undefined,
      };
      watches.set(guestId, started);
      ping(started);
    },
    /** Reload on the dialog: what the guest does for a stuck page. */
    reload(targetId: BrowserTargetId) {
      hungWatchOf(targetId)?.reload();
    },
    /** Wait on the dialog: the page gets its time again, and the dialog comes back if it still does not answer. */
    wait(targetId: BrowserTargetId) {
      const watch = hungWatchOf(targetId);
      if (!watch) {
        return;
      }
      watch.hung = false;
      onChange();
      arm(watch);
    },
  };
}

/** The tabs' pages not responding, which the window draws a card over. */
export const pageHangs = createPageHangs(() => {
  publisher.publish("browser.page-hangs-changed", null);
});
