import type { Ref } from "react";

import { focusScreenHome, isKeyboardNowhere } from "@/client/lib/keyboard-home";
import { isShown } from "@/client/lib/keyboard-place";

/**
 * Where the keyboard goes as a menu or popover closes: back to where it was
 * when the layer opened. One opened from the keyboard was opened from its
 * focused trigger, so the keyboard goes back there, ringed. One opened with
 * the pointer left the keyboard where it was, since a press on a button does
 * (`keyboard-home.ts`), so it goes back to that and the trigger shows no ring.
 * Radix sends it to the trigger either way.
 *
 * A content element gives `rememberFocus` its ref and `returnFocus` its
 * `onCloseAutoFocus`. Where the keyboard was is read as the content mounts,
 * which is before Radix's focus scope moves the keyboard into it, and kept by
 * the element, which Radix fires the close event on.
 */
const focusBeforeOpen = new WeakMap<Element, HTMLElement | null>();

/** The content's ref: notes where the keyboard is, then hands the element to the caller's `ref`. */
export function rememberFocus(
  element: HTMLDivElement | null,
  ref: Ref<HTMLDivElement> | undefined,
) {
  // A ref made afresh each render is called again on each, by then with the
  // keyboard in the layer.
  if (element && !focusBeforeOpen.has(element)) {
    const focused = document.activeElement;
    focusBeforeOpen.set(
      element,
      focused instanceof HTMLElement && focused !== document.body
        ? focused
        : null,
    );
  }
  if (typeof ref === "function") {
    return ref(element);
  }
  if (ref) {
    ref.current = element;
  }
  return undefined;
}

/**
 * The content's `onCloseAutoFocus`. The caller's own handler runs first, and
 * one that prevents the default (handing the keyboard to a rename field, say)
 * has the last word. Something that took the keyboard while the layer went
 * keeps it; a place gone from the screen gives way to the screen's home.
 */
export function returnFocus(
  event: Event,
  onCloseAutoFocus: ((event: Event) => void) | undefined,
) {
  onCloseAutoFocus?.(event);
  const content = event.target instanceof Element ? event.target : null;
  const place = content ? focusBeforeOpen.get(content) : undefined;
  if (content) {
    focusBeforeOpen.delete(content);
  }
  if (event.defaultPrevented || place === undefined) {
    return;
  }
  event.preventDefault();
  if (!isKeyboardNowhere()) {
    return;
  }
  if (place?.isConnected && isShown(place)) {
    place.focus({ preventScroll: true });
  } else {
    focusScreenHome({ leaving: false });
  }
}
