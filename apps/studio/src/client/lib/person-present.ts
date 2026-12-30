/**
 * Whether a person is here for sound starting now: a focused window they have
 * clicked or typed in since it loaded, which the browser's sticky user
 * activation tells. What comes back at launch or by a reload, or opens while
 * they are in another app, waits for them.
 */
export function isPersonPresent() {
  return (
    document.hasFocus() &&
    "userActivation" in navigator &&
    navigator.userActivation.hasBeenActive
  );
}

/**
 * Why a page made again for a tab on screen may play sound from its start:
 * the person went back to the tab, or the window came up with it, as a
 * browser plays the tab it restores. Null while they are in another app.
 */
export function heardAgainFor(): "restore" | "return" | null {
  if (isPersonPresent()) {
    return "return";
  }
  return navigator.userActivation.hasBeenActive ? null : "restore";
}
