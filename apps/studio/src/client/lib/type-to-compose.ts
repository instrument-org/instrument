import { isPageElement } from "@/client/lib/page-element";
import {
  isWindowHeld,
  windowHoldsAtom,
} from "@/client/atoms/tab-navigation-block";
import { composerWithKeyboard } from "@/client/lib/keyboard-home";
import { onAnswersChange } from "@/client/lib/keyboard-place";
import { getDefaultStore } from "jotai";

import { isTypingInto } from "./is-typing-into";

/** What reads letters as its own, or lies over the side the composer is on. */
const READS_LETTERS = [
  "dialog",
  "alertdialog",
  "menu",
  "menubar",
  "listbox",
  "combobox",
  "tree",
  "grid",
  "application",
  "textbox",
]
  .map((role) => `[role="${role}"]`)
  .join(",");

/** What a composer's editor does for the keyboard coming to it from elsewhere. */
interface Composer {
  /**
   * Takes the keyboard with its caret and selection where its words have
   * them. Words put in while the keyboard is elsewhere, as by a menu's item,
   * leave the page's own caret behind, and a DOM focus alone goes to that.
   */
  focus: () => void;
  /** Shows or hides a still caret where the next letter goes in. */
  showRestingCaret: (shown: boolean) => void;
  /**
   * Takes the keyboard for the letter. A DOM focus alone does not do: the
   * editor puts its caret back a moment later, after the letter has gone in
   * wherever Chromium had the caret.
   */
  takeKeyboard: () => void;
}

/** Each composer's editor, by its editable element. */
const composers = new WeakMap<Element, Composer>();

/** Makes an editor a composer until the returned function is called. */
export function setComposer(editable: Element, composer: Composer) {
  composers.set(editable, composer);
  return () => {
    composers.delete(editable);
  };
}

/** Gives a composer the keyboard by its editable element; false for any other element. */
export function focusComposer(editable: Element): boolean {
  const composer = composers.get(editable);
  composer?.focus();
  return composer !== undefined;
}

/**
 * The composer that what is typed or pasted at `target` belongs to: the one
 * on show in the side with the keyboard, so a side showing a page or a file
 * never sends either into the chat on the other. None when `target` takes
 * typing or pasting for itself, or something lies over the side.
 */
function composerFor(target: EventTarget | null) {
  if (
    isTypingInto(target) ||
    (target instanceof Element && target.closest(READS_LETTERS) !== null) ||
    // A web page's keys and pastes are its own.
    isPageElement(document.activeElement) ||
    // A menu, popover or dialog is up, whatever has the keyboard.
    document.querySelector("[data-radix-focus-guard]") !== null ||
    isWindowHeld()
  ) {
    return null;
  }
  return composerWithKeyboard();
}

/**
 * A letter typed, or a paste made, while the keyboard is in nothing that
 * takes one goes into the composer (`composerFor`). The composer takes the
 * keyboard as the key goes down and the key is left alone, so the browser
 * types it, and everything that reads typing (the slash menu, undo) sees an
 * ordinary press. A paste already has its target, so it is made again on the
 * composer, which reads files, pictures and long text as it always does.
 *
 * Space stays a button's press and the transcript's scroll.
 *
 * Meanwhile the composer the next letter goes to shows a resting caret, so
 * a person sees where typing lands before they type.
 */
export function installTypeToCompose() {
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      event.metaKey ||
      // AltGr, which types characters, reads as Control and Alt on Windows.
      ((event.ctrlKey || event.altKey) &&
        !event.getModifierState("AltGraph")) ||
      event.key.length !== 1 ||
      event.key === " "
    ) {
      return;
    }
    const composer = composerFor(event.target);
    if (composer) {
      composers.get(composer)?.takeKeyboard();
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    if (event.defaultPrevented || !event.clipboardData?.types.length) {
      return;
    }
    const composer = composerFor(event.target);
    const take = composer && composers.get(composer)?.takeKeyboard;
    if (!take) {
      return;
    }
    event.preventDefault();
    take();
    composer.dispatchEvent(
      new ClipboardEvent("paste", {
        cancelable: true,
        clipboardData: event.clipboardData,
      }),
    );
  };
  let resting: Element | null = null;
  const moveRestingCaret = () => {
    // A window behind another shows no caret, as no field in it does.
    const next = document.hasFocus()
      ? composerFor(document.activeElement)
      : null;
    if (resting && resting !== next) {
      composers.get(resting)?.showRestingCaret(false);
    }
    resting = next;
    if (next) {
      composers.get(next)?.showRestingCaret(true);
    }
  };
  const stopAnswers = onAnswersChange(moveRestingCaret);
  const stopHolds = getDefaultStore().sub(windowHoldsAtom, moveRestingCaret);
  window.addEventListener("focus", moveRestingCaret);
  window.addEventListener("blur", moveRestingCaret);
  // Bubbling, after whatever on the way up takes the letter or the paste for
  // itself, as a list of files does to find a name.
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("paste", onPaste);
  return () => {
    stopAnswers();
    stopHolds();
    window.removeEventListener("focus", moveRestingCaret);
    window.removeEventListener("blur", moveRestingCaret);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("paste", onPaste);
  };
}
