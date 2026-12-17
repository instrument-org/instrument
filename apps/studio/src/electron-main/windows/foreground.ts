import {
  getAppWindow,
  getAppWindows,
  windowOnSpace,
} from "@/electron-main/windows/app-window";
import { isHeldOffScreen } from "@/electron-main/windows/on-screen";
import { type BrowserWindow } from "electron";

/**
 * The window the app comes forward as when something outside it asks: a deep
 * link, a sign-in that finished in the browser, a second launch.
 * It is the app window last in front, setup included, which draws over it.
 *
 * A read of the windows that already exist, and nothing more. Putting one on
 * screen is `ensureForegroundWindowVisible`, which lives apart because it
 * reaches the factories a window is built from; asking which window is in front
 * costs nothing and is done from all over the main process.
 */
export function getForegroundWindow(): BrowserWindow | null {
  return getAppWindow();
}

/**
 * Bring the foreground window to the front, as a sign-in that finished in the
 * browser does, so the person lands back where they started: on macOS the
 * window on the Space they are looking at where the one in front is on
 * another, and that one, Space and all, where no app window is on it
 * (`windowOnSpace`). `webContentsId` names the window that sent the person to
 * the browser, which comes forward in place of those while it is open.
 */
export function focusAppWindow(webContentsId?: number) {
  const target =
    getAppWindows().find((window) => window.webContents.id === webContentsId) ??
    windowOnSpace({ orNew: false }) ??
    getForegroundWindow();
  // An agent's instance waiting off screen stays there; the person at the
  // machine did not ask for it.
  if (target && !isHeldOffScreen(target)) {
    if (target.isMinimized()) {
      target.restore();
    }
    target.show();
    // Temporarily set always-on-top to reliably bring window to front on Windows
    target.setAlwaysOnTop(true);
    target.focus();
    target.setAlwaysOnTop(false);
  }
}
