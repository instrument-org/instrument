/**
 * Of the app windows, the one last in front first, the window to show
 * something in for a person who asked for no window in particular: the
 * first on the Space they are looking at (`isOnActiveSpace`, macOS). Where
 * every window answers and none is on it, `"new"` with `orNew`, so a window
 * opens there rather than macOS switching to another Space, and otherwise
 * the one last in front, which macOS switches to as it does for the Dock
 * icon. A window with no answer (off macOS, a build without the bridge's
 * call) is passed over, and where no window answers it is the one last in
 * front. Null with no window open.
 */
export function windowOnActiveSpace<W>(
  windows: readonly W[],
  isOnActiveSpace: (window: W) => boolean | undefined,
  { orNew }: { orNew: boolean },
): W | "new" | null {
  let answered = false;
  for (const window of windows) {
    const onSpace = isOnActiveSpace(window);
    if (onSpace === true) {
      return window;
    }
    answered ||= onSpace === false;
  }
  return answered && orNew ? "new" : (windows[0] ?? null);
}
