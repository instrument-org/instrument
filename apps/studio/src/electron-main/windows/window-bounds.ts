import {
  isWindowBoundsVisible,
  rememberWorkAreaFromMaximized,
  setWindowState,
  shrinkBelowAutoMaximize,
  type WindowBounds,
  type WindowStateName,
} from "@/electron-main/stores/workspace/window-state";
import { isReturningToFullScreen } from "@/electron-main/windows/full-screen-return";
import { app, type BrowserWindow } from "electron";
import { debounce } from "radashi";

/** Where each window was made, and what it said its bounds were there. */
const madeAt = new WeakMap<
  Pick<BrowserWindow, "getBounds">,
  { bounds: WindowBounds; reads: WindowBounds }
>();

/**
 * Notes the bounds a window was made with, for `trackWindowBounds` to save
 * while it is still there. On Windows at a display scale between whole
 * numbers (125%, 150%), a window says it is a few pixels larger than it was
 * made, so saving what it says makes it grow with every launch. Called as
 * soon as it is made, before anything can move it.
 */
export function noteMadeAt(
  window: Pick<BrowserWindow, "getBounds">,
  bounds: WindowBounds,
) {
  madeAt.set(window, { bounds, reads: window.getBounds() });
}

/**
 * `bounds` as a window says them, with the size and the place it was made with
 * where each is unchanged since.
 */
function boundsToKeep(
  window: Pick<BrowserWindow, "getBounds">,
  bounds: WindowBounds,
): WindowBounds {
  const made = madeAt.get(window);
  if (!made) {
    return bounds;
  }
  const { height, width } =
    bounds.width === made.reads.width && bounds.height === made.reads.height
      ? made.bounds
      : bounds;
  const { x, y } =
    bounds.x === made.reads.x && bounds.y === made.reads.y
      ? made.bounds
      : bounds;
  return { height, width, x, y };
}

/**
 * Keeps the size and place a window comes back to, and whether it was
 * maximized or full screen.
 *
 * Every window that a person sizes wants this, and what makes it more than
 * `getBounds` on close is a list of moments where the bounds on offer are not
 * the ones to keep: a maximize animates through frames that read as ordinary
 * resizes, a minimized window reports nothing usable, Mission Control can
 * report a position on no display at all, and a quit destroys windows rather
 * than closing them. One copy of that, because a second window with its own
 * copy is a second window that learns each of those the hard way again.
 *
 * The caller says which events mean the window moved: they differ per window,
 * and the ones that also drive window chrome belong with the chrome.
 *
 * `isHeld` keeps everything from being saved while it is true, close and quit
 * included: a window at a shape of the app's choosing (setup's) is not where
 * the person left it.
 *
 * `opened` is the place the window was made at, for one that has been on
 * screen since before this began and may be maximized already.
 */
export function trackWindowBounds(
  window: TrackedWindow,
  name: WindowStateName,
  {
    isHeld = () => false,
    opened = { bounds: window.getBounds(), isMaximized: false },
  }: {
    isHeld?: () => boolean;
    opened?: { bounds: WindowBounds; isMaximized: boolean };
  } = {},
) {
  // The size and position to come back to, which is the window's own only
  // while it is normal: maximize, fullscreen, minimize and bogus cross-display
  // move events all report bounds that would be useless to restore.
  let lastVisibleBounds = opened.bounds;
  // Whether it is maximized under full screen, which reports it as not.
  let isMaximized = opened.isMaximized;
  // A page's own full screen (a video's button) takes the window with it. It
  // is over once the app quits, so the window does not come back that way,
  // unless the person had the window full screen before the page asked.
  let isPersonsFullScreen = window.isFullScreen();
  let isPagesFullScreen = false;
  window.on("enter-html-full-screen", () => {
    isPagesFullScreen = !isPersonsFullScreen;
  });
  window.on("enter-full-screen", () => {
    // Windows says so just ahead of the page's own event, macOS well after it.
    setImmediate(() => {
      isPersonsFullScreen = !isPagesFullScreen;
    });
  });
  window.on("leave-full-screen", () => {
    isPersonsFullScreen = false;
    isPagesFullScreen = false;
  });

  const save = () => {
    if (isHeld()) {
      return;
    }
    try {
      // A minimized window reports neither usable bounds nor, on Windows and
      // Linux, the maximized state it will come back to, so leave the state the
      // user last saw alone.
      if (window.isMinimized()) {
        return;
      }

      const isFullScreen = window.isFullScreen();
      const bounds = window.getBounds();
      if (!isFullScreen) {
        isMaximized = window.isMaximized();
        if (isMaximized) {
          rememberWorkAreaFromMaximized(bounds);
        }
      }

      // Sampled once the window has settled rather than from each resize event
      // it passes through: a maximize animates, and the frames along the way
      // are reported as ordinary resizes of a normal window, so reading them
      // records a nearly-maximized size as the one to come back to.
      if (isWindowNormal(window) && isWindowBoundsVisible(bounds)) {
        lastVisibleBounds = boundsToKeep(window, bounds);
      }

      setWindowState(name, {
        bounds: shrinkBelowAutoMaximize(lastVisibleBounds),
        // Still so while it waits to go back: quitting before the person got
        // to it leaves it as they left it.
        isFullScreen:
          (isFullScreen && !isPagesFullScreen) ||
          isReturningToFullScreen(window),
        isMaximized,
      });
    } catch {
      // Window may be destroyed
    }
  };

  const saveSoon = debounce({ delay: 500 }, save);

  const saveNow = () => {
    saveSoon.cancel();
    save();
  };

  window.on("close", saveNow);
  // Quitting never reaches the handler above: the quit teardown ends in
  // `app.exit`, which destroys windows instead of closing them. Without this,
  // a quit persists only what the debounce happened to have written, so the
  // last half second of moving, resizing, or unmaximizing is lost.
  app.on("before-quit", saveNow);
  window.on("closed", () => {
    app.off("before-quit", saveNow);
    saveNow();
  });

  return {
    /**
     * Where the window last was as an ordinary window, for a caller that has
     * to put it back there.
     */
    get lastVisibleBounds() {
      return lastVisibleBounds;
    },
    /** Record the window's state now, for a moment that will not come again. */
    saveNow,
    /** Record it once the window has settled. */
    saveSoon,
  };
}

/** What tracking asks of a window, so a test can hand it a stand-in. */
type TrackedWindow = Parameters<typeof isReturningToFullScreen>[0] &
  Pick<
    BrowserWindow,
    "getBounds" | "isFullScreen" | "isMaximized" | "isMinimized"
  > & {
    on(
      event:
        | "close"
        | "closed"
        | "enter-full-screen"
        | "enter-html-full-screen"
        | "leave-full-screen",
      listener: () => void,
    ): unknown;
  };

function isWindowNormal(window: TrackedWindow) {
  return (
    !window.isMaximized() && !window.isMinimized() && !window.isFullScreen()
  );
}
