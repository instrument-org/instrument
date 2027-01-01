import { type RelaunchView } from "@/electron-main/lib/idle-restart-policy";
import { is } from "@electron-toolkit/utils";
import { type BrowserWindow } from "electron";

/**
 * Whether studio-drive started this development run for an agent to drive.
 * Such a run shares the machine with the person at it, so its windows keep out
 * of their way: they render and take input without being on screen, and keep
 * drawing once covered, minimized, or on another Space, where Chromium would
 * otherwise stop painting a window and stop delivering input to it.
 */
export function isDrivenInstance() {
  return is.dev && Boolean(process.env.STUDIO_DRIVE_PURPOSE);
}

/**
 * Whether a person has taken this driven run over by clicking its Dock
 * icon, after which its windows are theirs and come up as any run's do.
 */
let takenOver = false;

/**
 * Whether this run's windows wait off screen until someone asks for one.
 * `studio-drive boot --visible` puts them up as a development run would,
 * and so does a person taking the run over from the Dock: a window they
 * open next (New Window, a tab torn off) comes up for them.
 */
export function keepsOffScreen() {
  return (
    isDrivenInstance() && process.env.STUDIO_DRIVE_VISIBLE !== "1" && !takenOver
  );
}

/**
 * Whether a window has the keyboard, in its own page, in a web page it shows
 * or in a window of its own over it, such as an extension's popup. The page's
 * `document.hasFocus()` is false while a web page in it has the keyboard. A
 * window held off screen never has it, and is shown as one that does.
 */
export function hasKeyboard(
  window: Pick<BrowserWindow, "getChildWindows" | "isFocused">,
) {
  return (
    keepsOffScreen() ||
    window.isFocused() ||
    window.getChildWindows().some((child) => child.isFocused())
  );
}

/** What this module asks of a window, so a test can hand it a stand-in. */
type ScreenWindow = Pick<
  BrowserWindow,
  "isDestroyed" | "maximize" | "minimize" | "moveTop" | "show" | "showInactive"
> & {
  once: ((event: "focus", listener: () => void) => unknown) &
    ((event: "restore", listener: () => void) => unknown);
  setAlwaysOnTop: (flag: boolean, level?: "normal", relative?: number) => void;
};

/** Windows held off screen, each with whether it comes up maximized. */
const held = new Map<ScreenWindow, { maximized: boolean }>();

/**
 * How the first window comes up on a launch that is the app restarting itself
 * to install an update while it was not in use: as it was left, and never
 * taking focus from whatever the person is doing.
 */
let relaunchView: RelaunchView | undefined;

/** How many windows the launch still brings back that way. */
let relaunchWindows = 1;

/** The windows one level under normal, behind every other app's (`putOnScreen`), the front one last. */
const lowered = new Set<ScreenWindow>();

/** Called once at launch, before any window, with what the restart left. */
export function comeBackAsLeft(view: RelaunchView | undefined) {
  relaunchView = view;
}

/** Whether this launch is the app restarting itself, its windows to come back as they were. */
export function isComingBackAsLeft() {
  return relaunchView !== undefined;
}

/** How many windows this launch brings back at once, each of which comes back that way. */
export function expectRestoredWindows(count: number) {
  relaunchWindows = Math.max(count, 1);
}

/**
 * Put a window made with `show: false` on screen the way this run should.
 *
 * A packaged build brings it to the front and gives it focus. A development
 * run brings it up without focus, since main-process rebuilds relaunch it over
 * and over while someone types elsewhere. A driven instance holds it off
 * screen: a window put up even without focus can land on a Space its display
 * is not showing, and macOS then scrolls the display there and hands focus to
 * whatever is in front on it. A launch that is the app restarting itself
 * brings it back as it was left (`comeBackAsLeft`), without focus, and one
 * asked to come up `behindOtherApps` comes up so too.
 */
export function putOnScreen(
  window: ScreenWindow,
  {
    behindOtherApps = false,
    maximized = false,
  }: { behindOtherApps?: boolean; maximized?: boolean } = {},
) {
  const view = relaunchView ?? (behindOtherApps ? "front" : undefined);
  relaunchWindows -= 1;
  if (relaunchWindows <= 0) {
    relaunchView = undefined;
  }
  // A window left hidden waits the same way, until the Dock icon is clicked
  // (macOS only).
  if (keepsOffScreen() || view === "hidden") {
    held.set(window, { maximized });
    return;
  }
  if (view === "minimized") {
    // Maximizing it here would show it, so that waits until the person does.
    if (maximized) {
      window.once("restore", () => {
        window.maximize();
      });
    }
    window.minimize();
    return;
  }
  // Maximized only once there is a window to maximize: on Windows and Linux
  // maximizing one that has not been shown is itself what shows it, which
  // would put this window up before its first paint.
  if (maximized) {
    window.maximize();
  }
  if (view === "front") {
    // Left in view behind the app the person was using, so it comes back
    // behind it: `showInactive` alone orders it over every other app's
    // windows on macOS. One level under normal keeps it below them until one
    // of the app's is first focused, which puts them all back at the normal
    // level. The activation that focuses it ordered them front while they
    // were still a level under, and a level change alone moves nothing, so
    // they are ordered front again, the focused one last, or they stay behind
    // until the app is activated a second time.
    if (process.platform === "darwin") {
      window.setAlwaysOnTop(true, "normal", -1);
      lowered.add(window);
      window.once("focus", () => {
        if (!lowered.delete(window)) {
          return;
        }
        for (const each of [...lowered, window]) {
          if (!each.isDestroyed()) {
            each.setAlwaysOnTop(false);
            each.moveTop();
          }
        }
        lowered.clear();
      });
    }
    window.showInactive();
  } else if (is.dev) {
    window.showInactive();
  } else {
    window.show();
  }
}

/**
 * Why nothing of a window is on screen, or undefined while it is: minimized,
 * or hidden (the app hidden, a window not shown yet). An agent's own
 * instance draws its windows held off screen, so there an unshown window
 * still counts as on screen. The one fact for what the agent is told is on
 * screen, where its tabs land and which of its commands are refused, and
 * whether `window look` can see the window.
 */
export function outOfSightOf(
  window: Pick<BrowserWindow, "isMinimized" | "isVisible">,
): "hidden" | "minimized" | undefined {
  if (window.isMinimized()) {
    return "minimized";
  }
  return window.isVisible() || isDrivenInstance() ? undefined : "hidden";
}

/** Whether a window waits off screen for someone to ask for it. */
export function isHeldOffScreen(window: ScreenWindow) {
  return held.has(window);
}

/**
 * Put up every window held off screen, for a person who asked for the app by
 * clicking its Dock icon. Whether there were any.
 */
export function showHeldWindows() {
  const windows = [...held].filter(([window]) => !window.isDestroyed());
  if (windows.length > 0) {
    takenOver = true;
  }
  held.clear();
  for (const [window, { maximized }] of windows) {
    if (maximized) {
      window.maximize();
    }
    window.show();
  }
  return windows.length > 0;
}
