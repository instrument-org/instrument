/**
 * How long a pointer arriving with Option already held waits before the
 * line shows, so sweeping across a paragraph with it down does not flash
 * every link.
 */
const ARRIVAL_DELAY_MS = 150;

/** How long a pointer rests before a tooltip opens on its own: Radix's default, which the app's one provider keeps. */
const REST_MS = 700;

/** Whether Option (Alt off macOS) is held and nothing else, as a key, a click or a pointer's move says. */
export function isAltAlone(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}) {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

/**
 * The line's timing over one item, apart from the DOM: Option pressed while
 * the pointer is on it shows the line at once, a pointer arriving with
 * Option held shows it after `delayMs`, and Option let go, another key
 * joining it, the pointer leaving or a press on the item takes it down. A
 * press keeps it down until the pointer leaves.
 *
 * `onChange` also says, as the line goes, whether the pointer has rested on
 * the item long enough that its own tooltip would be up (`restMs`), so that
 * one stays with what it already said.
 */
export function createOutsideHint({
  delayMs = ARRIVAL_DELAY_MS,
  onChange,
  restMs = REST_MS,
  // Called through, never as `timers.set`: the browser's own refuses a
  // `this` other than the window.
  timers = {
    clear: (handle) => {
      clearTimeout(handle);
    },
    now: () => performance.now(),
    set: (run, ms) => setTimeout(run, ms),
  },
}: {
  delayMs?: number;
  onChange: (isShown: boolean, { hasRested }: { hasRested: boolean }) => void;
  restMs?: number;
  timers?: {
    clear: (handle: ReturnType<typeof setTimeout>) => void;
    now: () => number;
    set: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  };
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let enteredAt: number | undefined;
  let isHeld = false;
  let isPressed = false;
  let isShown = false;
  const stop = () => {
    if (timer !== undefined) {
      timers.clear(timer);
      timer = undefined;
    }
  };
  const show = (next: boolean) => {
    if (next === isShown) {
      return;
    }
    isShown = next;
    onChange(next, {
      hasRested: enteredAt !== undefined && timers.now() - enteredAt >= restMs,
    });
  };
  return {
    /** The pointer arrives, with the keys its event says are held. */
    enter: (held: boolean) => {
      enteredAt = timers.now();
      isPressed = false;
      isHeld = held;
      stop();
      if (held) {
        timer = timers.set(() => {
          timer = undefined;
          show(true);
        }, delayMs);
      }
    },
    /** Option alone held or not, as the window's keys or the pointer's moves say. */
    held: (held: boolean) => {
      if (held === isHeld) {
        return;
      }
      isHeld = held;
      stop();
      show(held && enteredAt !== undefined && !isPressed);
    },
    leave: () => {
      stop();
      show(false);
      enteredAt = undefined;
      isPressed = false;
    },
    /** A press on the item, which opens it and closes its tooltip. */
    press: () => {
      isPressed = true;
      stop();
      show(false);
    },
  };
}
