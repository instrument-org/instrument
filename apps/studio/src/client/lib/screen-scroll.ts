import { commandKeyHeld } from "./utils";

/**
 * Asks a viewer that moves its pages itself, with no scroller of the
 * browser's in it, to go on by most of a screen. `detail` is 1 for down and
 * -1 for up.
 */
export const SCREEN_SCROLL_EVENT = "instrument:screen-scroll";

/** Marks the element of such a viewer that answers the event. */
export const SCREEN_SCROLL_ATTRIBUTE = "data-screen-scroll";

/** How much of a view's height one screen moves it, leaving a line or two to read on from. */
export const SCREEN_SCROLL_SHARE = 0.875;

const LINE_SCROLL = 40;
/** Further than any document goes, which stops at its end. */
const TO_THE_END = 1e9;

/**
 * How far a key scrolls a document's pages, as it would a scroller of the
 * browser's; null for one that scrolls nothing.
 */
export function keyScroll(
  event: Pick<
    KeyboardEvent,
    "altKey" | "ctrlKey" | "key" | "metaKey" | "shiftKey" | "target"
  >,
  height: number,
): null | { behavior?: "smooth"; left?: number; top?: number } {
  const { target } = event;
  if (event.altKey) {
    return null;
  }
  if (commandKeyHeld(event)) {
    return event.key === "ArrowUp"
      ? { top: -TO_THE_END }
      : event.key === "ArrowDown"
        ? { top: TO_THE_END }
        : null;
  }
  const screen = height * SCREEN_SCROLL_SHARE;
  switch (event.key) {
    case " ": {
      // Presses a button the keyboard is on.
      if (target instanceof HTMLElement && target.matches("button")) {
        return null;
      }
      return { behavior: "smooth", top: event.shiftKey ? -screen : screen };
    }
    case "ArrowDown": {
      return { top: LINE_SCROLL };
    }
    case "ArrowLeft": {
      return { left: -LINE_SCROLL };
    }
    case "ArrowRight": {
      return { left: LINE_SCROLL };
    }
    case "ArrowUp": {
      return { top: -LINE_SCROLL };
    }
    case "End": {
      return { top: TO_THE_END };
    }
    case "Home": {
      return { top: -TO_THE_END };
    }
    case "PageDown": {
      return { behavior: "smooth", top: screen };
    }
    case "PageUp": {
      return { behavior: "smooth", top: -screen };
    }
    default: {
      return null;
    }
  }
}

/** The largest box in `element` that scrolls: a document's pages, and not the thumbnails beside them. */
export function largestScrollerIn(element: Element) {
  let largest: { area: number; scroller: HTMLElement } | null = null;
  for (const scroller of element.querySelectorAll<HTMLElement>("*")) {
    const area = scroller.clientHeight * scroller.clientWidth;
    if (
      scroller.scrollHeight > scroller.clientHeight + 1 &&
      area > (largest?.area ?? 0) &&
      /^(?:auto|scroll|overlay)$/.test(getComputedStyle(scroller).overflowY)
    ) {
      largest = { area, scroller };
    }
  }
  return largest?.scroller ?? null;
}

/**
 * Scrolls the document in `frame` for a key pressed while the keyboard is on
 * the frame and on nothing in it, as it is when a file has just opened. A
 * viewer that moves its pages itself is given the key.
 */
export function scrollFrameByKey(event: KeyboardEvent, frame: Element) {
  if (event.target !== frame || event.defaultPrevented) {
    return;
  }
  const pages = frame.querySelector(`[${SCREEN_SCROLL_ATTRIBUTE}]`);
  if (pages) {
    if (keyScroll(event, 0)) {
      event.preventDefault();
      pages.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: event.ctrlKey,
          key: event.key,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        }),
      );
    }
    return;
  }
  const scroller = largestScrollerIn(frame);
  const scroll = scroller && keyScroll(event, scroller.clientHeight);
  if (scroll) {
    event.preventDefault();
    scroller.scrollBy(scroll);
  }
}
