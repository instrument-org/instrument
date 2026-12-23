/**
 * How long a window brought up for a quit's question gets to come on screen
 * before the question goes up without it.
 */
export const QUESTION_WINDOW_MS = 5000;

/** The part of a window a quit's question reads. */
export type QuestionWindow = {
  isDestroyed(): boolean;
  isVisible(): boolean;
  once(event: "closed", listener: () => void): unknown;
  once(event: "show", listener: () => void): unknown;
  removeListener(event: "closed", listener: () => void): unknown;
  removeListener(event: "show", listener: () => void): unknown;
};

/**
 * The window a quit's question hangs from, as a sheet, or none to ask with
 * no window: the window up (`visibleWindow`) where there is one. On macOS a
 * question with no window under it is an app-wide alert, whose modal loop
 * holds main's thread until it is answered (Electron's `runModal`), and the
 * windows, the host and every timer of main's wait with it. So there one is
 * brought up for it (`bringUpWindow`), the windows the menu bar icon's Quit
 * leaves put away most often, and the question waits for it to come on
 * screen, up to `QUESTION_WINDOW_MS`; one that never does, or none where
 * no window can come up, leaves the question to go up with no window, as
 * the last way left to ask. Elsewhere a question with no window holds
 * nothing (Windows asks on a thread of its own, GTK alongside main's loop),
 * so it goes up as it is.
 */
export async function windowForQuitQuestion<W extends QuestionWindow>({
  bringUpWindow,
  platform,
  visibleWindow,
}: {
  bringUpWindow: () => W | null;
  platform: NodeJS.Platform;
  visibleWindow: () => W | null;
}): Promise<W | null> {
  const up = visibleWindow();
  if (up || platform !== "darwin") {
    return up;
  }
  const brought = bringUpWindow();
  if (!brought || brought.isDestroyed()) {
    return null;
  }
  if (brought.isVisible()) {
    return brought;
  }
  return new Promise((resolve) => {
    const settle = (window: W | null) => {
      clearTimeout(timer);
      brought.removeListener("show", shown);
      brought.removeListener("closed", closed);
      resolve(window);
    };
    const shown = () => {
      settle(brought);
    };
    const closed = () => {
      settle(null);
    };
    const timer = setTimeout(closed, QUESTION_WINDOW_MS);
    brought.once("show", shown);
    brought.once("closed", closed);
  });
}
