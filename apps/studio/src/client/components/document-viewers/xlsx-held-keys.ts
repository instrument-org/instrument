import { isKeyboardNowhere } from "@/client/lib/keyboard-home";
import { sleep } from "radashi";

export type HeldKeys = ReturnType<typeof holdKeys>;

/**
 * Holds what is pressed while a workbook is opened again, when its grid is
 * gone and the next is not there to take it. Called while the grid that goes
 * has the keyboard, and holds until the keyboard is somewhere other than on
 * nothing or on what the grid stood in. A shortcut is not held.
 */
export function holdKeys() {
  const around = new Set<Element>();
  for (let at = document.activeElement; at; at = at.parentElement) {
    around.add(at);
  }
  /** The grid that came up, while it is given the keys. */
  let grid: Element | null = null;
  const keys: KeyboardEvent[] = [];
  let isStopped = false;
  const onKeyDown = (event: KeyboardEvent) => {
    // One pressed again below.
    if (!event.isTrusted) {
      return;
    }
    const at = document.activeElement;
    if (at && !isKeyboardNowhere() && !around.has(at) && !grid?.contains(at)) {
      stop();
      return;
    }
    // oxlint-disable-next-line studio/no-either-command-key -- skips chords, takes none
    if (event.metaKey || event.ctrlKey || event.isComposing) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    keys.push(event);
  };
  const stop = () => {
    isStopped = true;
    window.removeEventListener("keydown", onKeyDown, true);
  };
  window.addEventListener("keydown", onKeyDown, true);
  return {
    /** Whether any of it types something or clears a cell, rather than moves. */
    hasEdit: () =>
      keys.some(
        ({ key }) =>
          key.length === 1 || key === "Backspace" || key === "Delete",
      ),
    /**
     * Presses what was held, and what is pressed meanwhile, in order in a grid
     * that has the keyboard, and stops holding. False when the grid loses the
     * keyboard first, with the rest still held.
     */
    pressIn: async (gridUp: Element) => {
      grid = gridUp;
      while (!isStopped && gridUp.contains(document.activeElement)) {
        const key = keys.shift();
        if (!key) {
          stop();
          return true;
        }
        press(key);
        // One opens the cell the next is typed in.
        await sleep(0);
      }
      return false;
    },
    stop,
  };
}

function press(key: KeyboardEvent) {
  const at = document.activeElement;
  const isUnanswered = at?.dispatchEvent(new KeyboardEvent(key.type, key));
  // The browser types nothing itself for a press that isn't the person's.
  if (isUnanswered && at instanceof HTMLTextAreaElement) {
    if (key.key === "Backspace") {
      document.execCommand("delete");
    } else if (key.key.length === 1) {
      document.execCommand("insertText", false, key.key);
    }
  }
}
