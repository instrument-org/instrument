import type { Ref } from "react";

import { focusScreenHome, isKeyboardNowhere } from "@/client/lib/keyboard-home";
import { isShown } from "@/client/lib/keyboard-place";
import { focusComposer } from "@/client/lib/type-to-compose";

/**
 * Where the keyboard goes as a menu, popover, select or dialog closes: back
 * to where it was when the layer opened. One opened from the keyboard was
 * opened from its focused trigger, so the keyboard goes back there. One
 * opened with the pointer left the keyboard where it was, since a press on a
 * button does (`keyboard-home.ts`), so it goes back to that. Radix sends it to
 * the trigger either way, and a dialog opened from a menu item has none.
 *
 * A content element gives `rememberFocus` its ref and `returnFocus` its
 * `onCloseAutoFocus`. Where the keyboard was is read as the content mounts,
 * which is before Radix's focus scope moves the keyboard into it, and kept by
 * the element, which Radix fires the close event on. A layer opened from
 * inside another, as a dialog chosen from a menu is, keeps where the outer
 * one was opened from too, for when the item it was opened from has gone.
 */
const focusBeforeOpen = new Map<Element, HTMLElement[]>();

/** The content's ref: notes where the keyboard is, then hands the element to the caller's `ref`. */
export function rememberFocus(
  element: HTMLDivElement | null,
  ref: Ref<HTMLDivElement> | undefined,
) {
  // A ref made afresh each render is called again on each, by then with the
  // keyboard in the layer.
  if (element && !focusBeforeOpen.has(element)) {
    const focused = document.activeElement;
    const outer = [...focusBeforeOpen].findLast(([content]) =>
      content.contains(focused),
    );
    focusBeforeOpen.set(
      element,
      focused instanceof HTMLElement && focused !== document.body
        ? [focused, ...(outer?.[1] ?? [])]
        : [],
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
  const places = content ? focusBeforeOpen.get(content) : undefined;
  if (content) {
    focusBeforeOpen.delete(content);
  }
  if (event.defaultPrevented || places === undefined) {
    return;
  }
  event.preventDefault();
  if (!isKeyboardNowhere()) {
    return;
  }
  const place = places.find((each) => each.isConnected && isShown(each));
  if (place) {
    if (!focusComposer(place)) {
      place.focus({ preventScroll: true });
    }
  } else {
    focusScreenHome({ leaving: false });
  }
}
