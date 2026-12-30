import type { BrowserWindow } from "electron";

/** Sent as a window's title bar turns active or inactive. */
const WM_NCACTIVATE = 0x0086;

type FrontWindow = Pick<
  BrowserWindow,
  "hookWindowMessage" | "isDestroyed" | "isEnabled" | "isFocused" | "setEnabled"
>;

/**
 * Has Windows look again at whether the window is covered as it really comes
 * in front, after it was shown behind another app's window.
 *
 * Shown where Windows won't give it the front, a window is told it is active
 * all the same, so Electron counts it as focused and sends no `focus` once it
 * does come in front. Chromium misses that too: the page stays hidden and the
 * window blank, whatever is clicked, until it is minimized or loses focus.
 * A title bar turning active on a window already counted as focused is that
 * moment. See docs/findings/electron-page-visibility.md.
 */
export function drawOnceInFront(window: FrontWindow) {
  if (process.platform !== "win32") {
    return;
  }
  window.hookWindowMessage(WM_NCACTIVATE, (wParam) => {
    if (wParam.readUInt32LE(0) !== 1 || !window.isFocused()) {
      return;
    }
    // Once the message has been handled.
    setImmediate(() => {
      // One a dialog has turned off stays off.
      if (window.isDestroyed() || !window.isEnabled()) {
        return;
      }
      // The change of state is what Chromium looks again at. Showing the
      // window again also draws it, but its page then never counts as
      // covered.
      window.setEnabled(false);
      window.setEnabled(true);
    });
  });
}
