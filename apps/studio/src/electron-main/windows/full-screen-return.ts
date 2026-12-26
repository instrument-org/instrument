import { type BrowserWindow } from "electron";
import { debounce } from "radashi";

/**
 * How long a window keeps the focus before it goes. What brought the person
 * here, such as a file or a link to open, arrives just after the focus and
 * opens in the window on the Space they are looking at: a window already on
 * its way to a Space of its own is not there, so a second one opens for it
 * and stops this one short.
 */
const SETTLE_MS = 300;

/** What this module asks of a window, so a test can hand it a stand-in. */
type ReturningWindow = Pick<
  BrowserWindow,
  "isDestroyed" | "isFocused" | "setFullScreen"
> & {
  off(event: "focus", listener: () => void): unknown;
  on(event: "focus", listener: () => void): unknown;
  once(event: "enter-full-screen", listener: () => void): unknown;
};

/** Each window left full screen that is not back in it yet, with what asks for it. */
const returning = new WeakMap<ReturningWindow, () => void>();

/**
 * Takes a window that was left full screen back to it, once the person gets
 * to the window.
 *
 * Full screen waits for the window's focus because asking sooner goes wrong
 * both ways on macOS. A window behind the app in use takes the whole screen
 * from it. With the screen locked or the display asleep, which is how a
 * restart for an update tends to find them, macOS turns the request down
 * without a word. A focused window can be turned down too, while another one
 * is on its way into full screen, so each focus asks until one lands.
 *
 * `isHeld` keeps it waiting while windows are still coming up, each of which
 * takes the focus as it shows; `goBackToFullScreen` asks once that is over.
 */
export function returnToFullScreen(
  window: ReturningWindow,
  { isHeld = () => false }: { isHeld?: () => boolean } = {},
) {
  const ask = debounce({ delay: SETTLE_MS }, () => {
    if (!window.isDestroyed() && window.isFocused() && !isHeld()) {
      window.setFullScreen(true);
    }
  });
  returning.set(window, ask);
  window.on("focus", ask);
  window.once("enter-full-screen", () => {
    ask.cancel();
    window.off("focus", ask);
    returning.delete(window);
  });
}

/** Whether a window left full screen is not back in it yet. */
export function isReturningToFullScreen(window: ReturningWindow) {
  return returning.has(window);
}

/** Asks for a window that already has the focus, which no event will say again. */
export function goBackToFullScreen(window: ReturningWindow) {
  returning.get(window)?.();
}
