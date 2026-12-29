import { captureException } from "@/client/lib/capture-exception";
import { pageLostKeyboard, pageTookKeyboard } from "@/client/lib/page-keyboard";
import { mainClient } from "@/client/rpc/main-client";
import { type PopupEvent } from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/client";

/**
 * The keyboard in a popup's page. A `<webview>` is an element of the window's
 * document, so focusing it, or anything else, moves the keyboard. A popup's
 * page is a native view beside the document: focusing the element that stands
 * for it moves nothing, and while the view has the keyboard the document has
 * no focus, so an element focused here takes no key and fires no event.
 *
 * This makes the two agree. The window's focused element is the one place
 * that says where the keyboard belongs, as it is for any page, and main moves
 * it into the popup's page or back to the window's to match (`settle`). A
 * popup's page that takes the keyboard by itself, as one a person presses
 * does, makes its element the focused one.
 */

type PopupPage = {
  element: HTMLElement;
  /** Whether a slot shows the page: one out of sight is given no keyboard. */
  isShown: () => boolean;
  targetId: BrowserTargetId;
};

/**
 * How long the window has back the keyboard with a popup's element focused
 * before the popup's page is handed it, in ms: a press that brought the window
 * back, or took the keyboard from the page, moves the focus right after.
 */
const WINDOW_BACK_MS = 50;

const pages = new Map<Element, PopupPage>();

/** The popup whose page main last said has the keyboard. */
let holder: null | PopupPage = null;

/** Keeps a popup's page and its element agreed on the keyboard, until the returned function is called. */
export function followPopupKeyboard(page: PopupPage): () => void {
  const { element } = page;
  pages.set(element, page);
  // Focused by the browser (Tab, or the window coming back to the front with
  // the element still focused) or by the window's code, which has settled by
  // then.
  let settling: number | undefined;
  const onFocus = () => {
    window.clearTimeout(settling);
    settling = window.setTimeout(settle, WINDOW_BACK_MS);
  };
  element.addEventListener("focus", onFocus);
  // The window can focus the element while the document has no focus, which
  // fires nothing. Main hears at once, ahead of whatever the caller asks next
  // of the page with the keyboard (a menu's Copy).
  element.focus = (options) => {
    HTMLElement.prototype.focus.call(element, options);
    settle();
  };
  return () => {
    window.clearTimeout(settling);
    element.removeEventListener("focus", onFocus);
    pages.delete(element);
    if (holder === page) {
      setHolder(null);
    }
  };
}

/** Takes main's word that a popup's page took or lost the keyboard. */
export function hearPopupKeyboard(
  element: HTMLElement,
  event: Extract<PopupEvent, { name: "blur" | "focus" }>,
) {
  const page = pages.get(element);
  if (!page) {
    return;
  }
  if (event.name === "blur") {
    if (holder === page) {
      setHolder(null);
    }
    pageLostKeyboard(page.targetId);
    return;
  }
  setHolder(page);
  if (document.activeElement !== element) {
    if (event.detail.asked) {
      // The focus has moved on since the window asked for this.
      settle();
      return;
    }
    HTMLElement.prototype.focus.call(element, { preventScroll: true });
  }
  pageTookKeyboard(page.targetId, element);
}

/** Has main put the keyboard where the window's focused element says it belongs. */
function settle() {
  const { activeElement } = document;
  const wanted = activeElement ? pages.get(activeElement) : undefined;
  if (wanted?.isShown()) {
    // With neither, another app has the keyboard.
    if (wanted !== holder && (holder !== null || document.hasFocus())) {
      moveKeyboard(wanted, true);
    }
  } else if (holder) {
    moveKeyboard(holder, false);
  }
}

function moveKeyboard({ targetId }: PopupPage, intoPage: boolean) {
  mainClient.browser.popup.moveKeyboard
    .call({ intoPage, targetId })
    .catch(captureException);
}

/**
 * Hears every element focused or blurred by the window's code while a popup's
 * page has the keyboard: the document has no focus then, and fires no event
 * for either.
 */
let stopHearing: (() => void) | null = null;

function setHolder(page: null | PopupPage) {
  holder = page;
  if (page === null) {
    stopHearing?.();
    stopHearing = null;
    return;
  }
  stopHearing ??= hearFocusMoves(() => {
    queueMicrotask(settle);
  });
}

function hearFocusMoves(moved: () => void): () => void {
  const prototype = HTMLElement.prototype;
  const focus = Object.getOwnPropertyDescriptor(prototype, "focus");
  const blur = Object.getOwnPropertyDescriptor(prototype, "blur");
  if (!focus || !blur) {
    return () => undefined;
  }
  const heard = (method: PropertyDescriptor): PropertyDescriptor => ({
    ...method,
    value(this: HTMLElement, ...args: unknown[]) {
      // The browser's own `focus` or `blur`.
      (method.value as (...given: unknown[]) => void).apply(this, args);
      moved();
    },
  });
  Object.defineProperty(prototype, "focus", heard(focus));
  Object.defineProperty(prototype, "blur", heard(blur));
  return () => {
    Object.defineProperty(prototype, "focus", focus);
    Object.defineProperty(prototype, "blur", blur);
  };
}
