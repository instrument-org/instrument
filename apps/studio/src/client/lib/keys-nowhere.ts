import { isPageElement } from "@/client/lib/page-element";
import { safe } from "@orpc/client";

import { isTypingInto } from "@/client/lib/is-typing-into";
import { isShown, PAGE_ON_SCREEN } from "@/client/lib/keyboard-place";
import { isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";

/**
 * Tells main about a key a person pressed that nothing took: the window was
 * in front, and the keyboard was on its body, in a part out of sight, or on a
 * page's element whose guest had let go of it, and no handler of the
 * window's took the key. Once each time the keyboard ends up nowhere (a
 * focus or a press starts over), and at most once every 30 seconds.
 * Installed after the window's other key handlers, so it hears a key last.
 *
 * A key that types is told only as `typing`, never which. A chord with
 * Command or Control the window let through, with the keyboard off any text
 * field, goes to main on its own, at most once every 30 seconds: the app menu
 * may still answer it there, and main logs it only when none of the menu's
 * items can. See docs/follow-ups/keys-that-go-nowhere.md.
 */
export function installKeysNowhere() {
  const controller = new AbortController();
  const { signal } = controller;
  let isTold = false;
  let toldAt = Number.NEGATIVE_INFINITY;
  let chordToldAt = Number.NEGATIVE_INFINITY;
  let lastPress: { at: number; on: string } | null = null;
  const startOver = () => {
    isTold = false;
  };
  window.addEventListener(
    "mousedown",
    (event) => {
      startOver();
      lastPress = {
        at: event.timeStamp,
        on: event.target instanceof Element ? pressedOn(event.target) : "none",
      };
    },
    { capture: true, signal },
  );
  document.addEventListener("focusin", startOver, { signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        isChordLeftAlone(event) &&
        event.timeStamp - chordToldAt >= KEYS_NOWHERE_GAP_MS
      ) {
        chordToldAt = event.timeStamp;
        const focused = document.activeElement;
        void safe(
          rpcClient.browser.noteChordLeftAlone.call({
            alt: event.altKey,
            code: event.code.slice(0, 40),
            control: event.ctrlKey,
            held:
              focused === null || focused === document.body
                ? "body"
                : pressedOn(focused),
            key: event.key.slice(0, 40),
            meta: event.metaKey,
            shift: event.shiftKey,
          }),
        );
        return;
      }
      const key = keyTold(event);
      if (
        key === null ||
        isTold ||
        event.defaultPrevented ||
        event.timeStamp - toldAt < KEYS_NOWHERE_GAP_MS
      ) {
        return;
      }
      // Where the keyboard is once every handler has had the key, since
      // one may have moved it (typing goes to a composer).
      const held = heldNowhere(document.activeElement);
      if (held === null) {
        return;
      }
      isTold = true;
      toldAt = event.timeStamp;
      void safe(
        rpcClient.browser.noteKeyWentNowhere.call({
          held,
          key,
          lastPress: lastPress
            ? { ago: event.timeStamp - lastPress.at, on: lastPress.on }
            : undefined,
          pageOnScreen: document.querySelector(`[${PAGE_ON_SCREEN}]`) !== null,
        }),
      );
    },
    { signal },
  );
  return () => {
    controller.abort();
  };
}

const KEYS_NOWHERE_GAP_MS = 30_000;

/** The keys told by name; every other key without Command or Control types. */
const NAMED_KEYS = new Set([
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "Backspace",
  "Delete",
  "End",
  "Enter",
  "Escape",
  "Home",
  "PageDown",
  "PageUp",
]);

/** What a key is told as, or null for one not told. */
function keyTold(event: KeyboardEvent): string | null {
  // Every chord is left out, a text-system Control chord on macOS included:
  // none is told, so none is taken.
  // oxlint-disable-next-line studio/no-either-command-key -- skips chords, takes none
  if (event.repeat || event.isComposing || event.metaKey || event.ctrlKey) {
    return null;
  }
  if (NAMED_KEYS.has(event.key)) {
    return event.key;
  }
  return event.key.length === 1 ? "typing" : null;
}

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

/**
 * A Command or Control chord no handler of the window took, pressed with the
 * keyboard off any text field. A field runs chords of its own unprevented (⌘←
 * moves the caret) and is where passwords are typed, so a chord there is
 * never told; so is Control with Alt off a Mac, which is AltGr typing a
 * character.
 */
function isChordLeftAlone(event: KeyboardEvent) {
  // oxlint-disable-next-line studio/no-either-command-key -- tells chords, takes none
  if (!(event.metaKey || event.ctrlKey)) {
    return false;
  }
  return !(
    event.repeat ||
    event.isComposing ||
    event.defaultPrevented ||
    MODIFIER_KEYS.has(event.key) ||
    (event.ctrlKey && event.altKey && !isMacOS()) ||
    isTypingInto(document.activeElement)
  );
}

/** What the keyboard was on when nothing could take a key, or null when something could. */
function heldNowhere(target: Element | null) {
  if (target === null || target === document.body) {
    return "body";
  }
  if (isPageElement(target)) {
    return "page";
  }
  return isShown(target) ? null : "hidden";
}

/** A pressed element named by its role or tag, with none of its words. */
function pressedOn(target: Element) {
  const named = target.closest("[role], button, a, input, textarea");
  if (!named) {
    return target.tagName.toLowerCase();
  }
  return (named.getAttribute("role") ?? named.tagName.toLowerCase()).slice(
    0,
    40,
  );
}
