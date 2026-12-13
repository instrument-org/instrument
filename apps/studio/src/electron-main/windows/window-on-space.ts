/**
 * Of the app windows, the one last in front first, the window a hand-over
 * from outside opens a new tab group in: the first on the Space the person
 * is looking at (`isOnActiveSpace`, macOS), or `"new"` where every window
 * answers and none is on it, so a window opens there rather than macOS
 * switching to another Space. A window with no answer (off macOS, a build
 * without the bridge's call) is passed over, and where no window answers
 * it is the one last in front. Null with no window open.
 */
export function windowOnActiveSpace<W>(
  windows: readonly W[],
  isOnActiveSpace: (window: W) => boolean | undefined,
): W | "new" | null {
  let answered = false;
  for (const window of windows) {
    const onSpace = isOnActiveSpace(window);
    if (onSpace === true) {
      return window;
    }
    answered ||= onSpace === false;
  }
  return answered ? "new" : (windows[0] ?? null);
}
