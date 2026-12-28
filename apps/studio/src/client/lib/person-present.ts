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
