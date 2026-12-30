/**
 * When a focus ring shows: once the person moves around with the keyboard
 * (Tab, or an arrow key outside a text field), until their next press of the
 * pointer, as a Mac draws rings only for keyboard navigation. Chromium's own
 * guess (`:focus-visible`) rings whatever code focuses after any key, Escape
 * included, or after a focus it rang, so a menu or dialog handing the keyboard
 * on left rings in front of a person who only ever clicked. A text field
 * shows its ring whenever it has the keyboard, as a Mac's does.
 *
 * Outside those times the focused element is marked with `data-no-focus-ring`
 * where Chromium would ring it, and the styles read that: the base outline in
 * `globals.css` and every `focus-visible:` utility, whose variant is redefined
 * there to match. Code that asks whether an element shows its ring asks
 * `showsFocusRing`.
 *
 * The mark is for hiding a ring and not for showing one because a `:has()`
 * reads it, so each change of it has everything above the element looked at
 * again: moving around with Tab changes none. The root's `data-keyboard-nav`
 * says that rings show, for code alone. A style that read it would restyle the
 * whole window each time a person went from the pointer to the keyboard.
 */

import { isTypingTarget } from "@/client/lib/is-typing-target";

const NAV_ATTRIBUTE = "data-keyboard-nav";
const NO_RING_ATTRIBUTE = "data-no-focus-ring";

/** What shows its ring whenever it has the keyboard. */
const ALWAYS_RINGED =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const NAV_KEYS = new Set([
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);

/** Whether `element` has the keyboard and shows its ring for it. */
export function showsFocusRing(element: Element) {
  return (
    element.matches(":focus-visible") &&
    (document.documentElement.hasAttribute(NAV_ATTRIBUTE) ||
      isTypingTarget(element))
  );
}

/** Marks the window while rings show, for the app window to install once. */
export function installFocusRing() {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.documentElement;
  let unringed: Element | null = null;
  const settle = (focused: Element | null) => {
    const next =
      focused?.matches(":focus-visible") &&
      !root.hasAttribute(NAV_ATTRIBUTE) &&
      !focused.matches(ALWAYS_RINGED)
        ? focused
        : null;
    if (next === unringed) {
      return;
    }
    unringed?.removeAttribute(NO_RING_ATTRIBUTE);
    next?.setAttribute(NO_RING_ATTRIBUTE, "");
    unringed = next;
  };
  window.addEventListener(
    "keydown",
    (event) => {
      // A chord (Control-Tab moves between tabs) is not moving around.
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (
        event.key === "Tab" ||
        (NAV_KEYS.has(event.key) && !isTypingTarget(event.target))
      ) {
        root.setAttribute(NAV_ATTRIBUTE, "");
        settle(document.activeElement);
      }
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "focusin",
    (event) => {
      if (event.target instanceof Element) {
        settle(event.target);
      }
    },
    { capture: true, signal },
  );
  window.addEventListener(
    "pointerdown",
    () => {
      root.removeAttribute(NAV_ATTRIBUTE);
      settle(document.activeElement);
    },
    { capture: true, signal },
  );
  return () => {
    controller.abort();
    root.removeAttribute(NAV_ATTRIBUTE);
    settle(null);
  };
}
