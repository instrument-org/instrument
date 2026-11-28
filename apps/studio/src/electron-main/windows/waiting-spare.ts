/** How long after a window opens, or the last spare goes, the next one starts. */
const SPARE_DELAY_MS = 4000;

/**
 * The spare window that waits, booted, for a tab's drag, and when one is
 * started. None is until a drag has taken one, which that drag opens for
 * itself: most sessions never take a tab off its row, and a window kept
 * booted costs a renderer for as long as the app runs. From the first one
 * taken, another is started whenever none waits, so the next drag finds one up.
 */
export function createWaitingSpare<
  Spare extends {
    /** Its page can hear what it is given. */
    isUp: boolean;
    window: { destroy: () => void; isDestroyed: () => boolean };
  },
>({
  canOpen,
  keepsOne,
  open,
  watchForStale,
}: {
  /** Whether a spare can start right now. */
  canOpen: () => boolean;
  /** Whether this instance keeps one ready at all, once a drag has taken one. */
  keepsOne: () => boolean;
  open: () => Spare;
  /** Has `renew` called whenever a window kept out of sight may have gone blank. Asked once, as keeping starts. */
  watchForStale: (renew: () => void) => void;
}) {
  let waiting: Spare | null = null;
  let timer: NodeJS.Timeout | undefined;
  /** A drag has taken a spare, so one is kept ready from here. */
  let isKeeping = false;

  /** Starts a spare before long, if there is not one. */
  const keepReady = () => {
    if (!isKeeping) {
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!waiting && canOpen()) {
        waiting = open();
      }
    }, SPARE_DELAY_MS);
  };

  /**
   * Starts the waiting spare again. A window kept out of sight for hours is the
   * one likeliest to come back blank after the computer sleeps or the GPU
   * process goes, and a drag finding it so would put a blank window up.
   */
  const renew = () => {
    // Closing it starts another (`closed`).
    if (waiting && !waiting.window.isDestroyed()) {
      waiting.window.destroy();
    }
  };

  return {
    /** A window closed: where it was the one waiting, another starts. */
    closed(window: Spare["window"]) {
      if (waiting?.window === window) {
        waiting = null;
        keepReady();
      }
    },
    keepReady,
    /**
     * The spare waiting with its page up, for a drag to use, or none, where
     * the drag opens one. A spare is kept ready from the first drag to ask.
     */
    take(): Spare | null {
      if (!isKeeping && keepsOne()) {
        isKeeping = true;
        watchForStale(renew);
      }
      if (!waiting?.isUp) {
        return null;
      }
      const taken = waiting;
      waiting = null;
      return taken;
    },
    /** A spare a drag took and did not use waits again, unless another does: false then. */
    takeBack(taken: Spare) {
      if (waiting) {
        return false;
      }
      waiting = taken;
      return true;
    },
  };
}
