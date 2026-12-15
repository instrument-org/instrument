import { safe } from "@orpc/client";

import { isShown, PAGE_ON_SCREEN } from "@/client/lib/keyboard-place";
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
 * Command or Control is not told: the app menu takes many in main, with no
 * trace here, so one the window let through may still have done its work.
 * See docs/follow-ups/keys-that-go-nowhere.md.
 */
export function installKeysNowhere() {
  const controller = new AbortController();
  const { signal } = controller;
  let isTold = false;
  let toldAt = Number.NEGATIVE_INFINITY;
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

/** What the keyboard was on when nothing could take a key, or null when something could. */
function heldNowhere(target: Element | null) {
  if (target === null || target === document.body) {
    return "body";
  }
  if (target.tagName === "WEBVIEW") {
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
