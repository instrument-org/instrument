import { type KeyboardEvent } from "react";

/** Put on a dialog's default answer, its filled button. */
export const DEFAULT_ANSWER = { "data-default": "" };

/**
 * Return presses a dialog's default answer (`DEFAULT_ANSWER`) wherever the
 * keyboard is, as a desktop dialog's does. A text field and a link keep
 * Return for themselves, and Space still presses the focused button.
 */
export function pressDefaultOnReturn(event: KeyboardEvent<HTMLElement>) {
  const { currentTarget, target } = event;
  if (
    event.key !== "Enter" ||
    event.nativeEvent.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    !(target instanceof HTMLElement) ||
    // A menu or a second dialog opened from this one has its own answers.
    !currentTarget.contains(target) ||
    target.closest("a[href], input, textarea, [contenteditable='true']") ||
    // A radio and a checkbox turn Return down themselves, for a form's sake,
    // which leaves it to the dialog; anything else that took the key keeps it.
    (event.defaultPrevented && !target.closest("[role=radio], [role=checkbox]"))
  ) {
    return;
  }
  const answers = currentTarget.querySelectorAll<HTMLButtonElement>(
    "[data-default]:not(:disabled)",
  );
  const answer = answers[answers.length - 1];
  if (answer) {
    event.preventDefault();
    answer.click();
  }
}
