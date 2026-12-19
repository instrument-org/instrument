/** Every player on a page of the window, playing or not. */
export const players = new Set<HTMLMediaElement>();

/**
 * Plays or pauses the player inside `root`, for a key pressed outside it.
 * Says whether there was one, so a screen with none leaves the key alone.
 * The columns' preview's players (`data-stage-player`) play from their own
 * buttons alone: Space beside them opens Quick Look.
 */
export function togglePlayerIn(root: Element) {
  for (const media of players) {
    if (root.contains(media) && !media.closest("[data-stage-player]")) {
      if (media.paused) {
        media.play().catch(() => undefined);
      } else {
        media.pause();
      }
      return true;
    }
  }
  return false;
}

/**
 * Skips the player inside `root` back or on, for ← or → pressed outside it:
 * the press is handed to the player as its own arrow, so it skips as far and
 * shows it as the player's own key does. Says whether there was one.
 */
export function skipPlayerIn(
  root: Element | null,
  direction: "left" | "right",
) {
  // The player's own element, which its keys are heard on.
  const player = root?.querySelector("[data-preset]");
  if (!player) {
    return false;
  }
  player.dispatchEvent(
    new KeyboardEvent("keydown", {
      cancelable: true,
      key: direction === "left" ? "ArrowLeft" : "ArrowRight",
    }),
  );
  return true;
}
