import {
  type BrowserWindow,
  type WebContents,
  type WebContentsView,
  webContents,
} from "electron";

import { noop } from "radashi";

import { publisher } from "@/electron-main/rpc/publisher";
import { type PopupEvent, type PopupState } from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";

/** The icons each popup's page has named, for a window that comes to it after they were announced. */
const iconsNamed = new WeakMap<WebContents, string[]>();

/** What the window shows of a popup's page: its address, title, history and load. */
export function popupState(page: WebContents): PopupState {
  return {
    canGoBack: page.navigationHistory.canGoBack(),
    canGoForward: page.navigationHistory.canGoForward(),
    favicons: iconsNamed.get(page) ?? [],
    loading: page.isLoading(),
    title: page.getTitle(),
    url: page.getURL(),
    webContentsId: page.id,
    zoom: page.getZoomFactor(),
  };
}

/** Sends the window a popup's page's state, as it is now. */
export function publishPopupState(
  targetId: BrowserTargetId,
  page: WebContents,
  event: PopupEvent | null = null,
): void {
  if (page.isDestroyed()) {
    return;
  }
  publisher.publish("browser.popup-changed", {
    event,
    state: popupState(page),
    targetId,
  });
}

/**
 * Sends the window what a popup's page does, in the shapes a `<webview>`'s
 * own events carry, each with the page's state after it, so the window's
 * handle on the popup reads as a tab's guest does.
 */
export function forwardPopupEvents(
  targetId: BrowserTargetId,
  page: WebContents,
): void {
  const send = (event: PopupEvent) => {
    publishPopupState(targetId, page, event);
  };
  page.on("did-start-loading", () => {
    send({ detail: {}, name: "did-start-loading" });
  });
  page.on("did-stop-loading", () => {
    send({ detail: {}, name: "did-stop-loading" });
  });
  page.on("dom-ready", () => {
    send({ detail: {}, name: "dom-ready" });
  });
  page.on("did-start-navigation", (details) => {
    send({
      detail: {
        isInPlace: details.isSameDocument,
        isMainFrame: details.isMainFrame,
        url: details.url,
      },
      name: "did-start-navigation",
    });
  });
  page.on("did-navigate", (_event, url, httpResponseCode) => {
    iconsNamed.delete(page);
    send({ detail: { httpResponseCode, url }, name: "did-navigate" });
  });
  page.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    send({ detail: { isMainFrame, url }, name: "did-navigate-in-page" });
  });
  page.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      send({
        detail: { errorCode, errorDescription, isMainFrame, validatedURL },
        name: "did-fail-load",
      });
    },
  );
  page.on("page-title-updated", (_event, title) => {
    send({ detail: { title }, name: "page-title-updated" });
  });
  page.on("page-favicon-updated", (_event, favicons) => {
    iconsNamed.set(page, favicons);
    send({ detail: { favicons }, name: "page-favicon-updated" });
  });
  page.on("found-in-page", (_event, result) => {
    send({ detail: { result }, name: "found-in-page" });
  });
  page.on("focus", () => {
    send({ detail: { asked: isAskedFor }, name: "focus" });
  });
  page.on("blur", () => {
    send({ detail: {}, name: "blur" });
  });
}

/** Whether the keyboard a popup's page is taking is one given to it here. */
let isAskedFor = false;

/** Puts the keyboard in a popup's page. Its `focus` event fires within. */
function focusPopup(page: WebContents) {
  isAskedFor = true;
  try {
    page.focus();
  } finally {
    isAskedFor = false;
  }
}

/**
 * Moves the keyboard into a popup's page, or from it back to its window's
 * own page. Only while the window is the one in front: focusing either
 * brings the window to the front.
 */
export function movePopupKeyboard(
  page: WebContents,
  window: BrowserWindow,
  intoPage: boolean,
): void {
  if (!window.isFocused()) {
    return;
  }
  if (intoPage) {
    focusPopup(page);
  } else if (page.isFocused()) {
    window.webContents.focus();
  }
}

/**
 * The keyboard a hidden or closed view had is on nothing, and no key reaches
 * the window: its own page takes it, unless something else has.
 */
export function takeKeyboardFromNothing(window: BrowserWindow): void {
  if (
    !window.isDestroyed() &&
    window.isFocused() &&
    webContents.getFocusedWebContents() === null
  ) {
    window.webContents.focus();
  }
}

/**
 * The isolated world a popup's page is taken out of full screen from, so the
 * page cannot refuse.
 */
const FULL_SCREEN_WORLD = 1083;

/** Takes a popup's page no slot shows out of HTML full screen. */
export function leavePopupFullScreen(page: WebContents): void {
  // Fails only for a page going away, or one that has left it already.
  page
    .executeJavaScriptInIsolatedWorld(FULL_SCREEN_WORLD, [
      { code: "document.exitFullscreen()" },
    ])
    .catch(noop);
}

/**
 * Shows a popup's view over the slot showing its tab, in the window's
 * pixels, or hides it when no slot shows it, or something of the window's
 * own is open over the slot.
 */
export function placePopupView(
  view: WebContentsView,
  bounds: null | { height: number; width: number; x: number; y: number },
): void {
  if (!bounds) {
    view.setVisible(false);
    return;
  }
  view.setBounds({
    height: Math.round(bounds.height),
    width: Math.round(bounds.width),
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
  });
  view.setVisible(true);
}
