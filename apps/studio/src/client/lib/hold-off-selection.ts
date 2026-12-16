/**
 * Refuses text selection until the press under way ends, or until the next
 * press or key when it never ends in this window.
 *
 * Electron's file drag (`startFileDrag`) takes the press into the system's
 * drag session, and Blink never sees its button come up: it still reads the
 * press as held, so a later move with no button down extends a selection
 * from where the press began, across whatever lies between. The next press
 * starts Blink over, and a key is the person's own act, which may select.
 */
export function holdOffSelection() {
  const refuse = (event: Event) => {
    event.preventDefault();
  };
  const stop = () => {
    document.removeEventListener("selectstart", refuse, { capture: true });
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("pointerdown", stop, { capture: true });
    window.removeEventListener("keydown", stop, { capture: true });
  };
  document.addEventListener("selectstart", refuse, { capture: true });
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("pointerdown", stop, { capture: true });
  window.addEventListener("keydown", stop, { capture: true });
}
