// The scripts that keep a form control's own popup closed for an agent's
// input, kept free of imports so a real-browser test can run them against a
// real DOM.

/**
 * What a control puts up over the page in a window of the system's or of
 * Chromium's: "menu" for a dropdown's options, "picker" for a color or date
 * field's, "" for neither. A dropdown styled to draw its options in the page
 * (`appearance: base-select` on both it and its picker) puts up nothing.
 */
export const CONTROL_POPUP_SOURCE = `(el) => {
  if (!el) return "";
  if (el.localName === "input") {
    return ["color", "date", "datetime-local", "month", "time", "week"].includes(el.type) ? "picker" : "";
  }
  if (el.localName !== "select" || el.multiple || el.size > 1 || el.matches(":disabled")) return "";
  const styles = el.ownerDocument.defaultView;
  const inPage = (pseudo) => styles.getComputedStyle(el, pseudo).appearance === "base-select";
  return inPage() && inPage("::picker(select)") ? "" : "menu";
}`;

/**
 * Called on the element a press is about to land on: when that is a dropdown
 * that would put its menu up, its next mousedown gives it focus, as a press
 * does, and opens nothing. Answers "menu" then, "" otherwise. A press that
 * never arrives is given up on after `limit` milliseconds, so a later one of
 * the person's opens the menu.
 */
export const KEEP_MENU_CLOSED_SOURCE = `function (limit) {
  const el = this.closest ? this.closest("select") : null;
  if ((${CONTROL_POPUP_SOURCE})(el) !== "menu") return "";
  const win = el.ownerDocument.defaultView;
  const stop = () => {
    clearTimeout(timer);
    win.removeEventListener("mousedown", onPress, true);
  };
  const onPress = (event) => {
    if (!event.isTrusted) return;
    stop();
    event.preventDefault();
    el.focus({ preventScroll: true });
  };
  const timer = setTimeout(stop, limit);
  win.addEventListener("mousedown", onPress, true);
  return "menu";
}`;
