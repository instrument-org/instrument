import { PAGE_DRAWN_CHANNEL } from "@/shared/browser-guest-channels";

import { type GuestEventMap } from "./guest-handle";

/**
 * How long a page that has finished loading is given to draw, for one whose
 * scripts fill it in after that. One with nothing Chromium counts as content
 * (an empty page, a PDF, which draws in a frame of its own) never says it drew.
 */
const LOADED_UNDRAWN_MS = 500;

/**
 * Calls `listener` once, when the first page of a guest just made has drawn:
 * its first text or picture (`PAGE_DRAWN_CHANNEL`), a moment after it
 * finished loading without one, as its load failed or was stopped, or as the
 * guest was sent to another address before it drew. The blank document the
 * guest is made on counts for nothing.
 */
export function onFirstDraw(guest: EventTarget, listener: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  let hasPage = false;
  let firstUrl: string | undefined;
  let loaded: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    controller.abort();
    clearTimeout(loaded);
    listener();
  };
  guest.addEventListener(
    "ipc-message",
    (event) => {
      // The guest's message, as Electron's `<webview>` fires it.
      if (
        (event as Event & { channel?: string }).channel === PAGE_DRAWN_CHANNEL
      ) {
        end();
      }
    },
    { signal },
  );
  guest.addEventListener(
    "did-start-navigation",
    (event) => {
      // The navigation's own fields, as Electron's `<webview>` fires them.
      const { isInPlace, isMainFrame, url } = event as Event &
        GuestEventMap["did-start-navigation"];
      if (!isMainFrame || isInPlace || url === "about:blank") {
        return;
      }
      firstUrl ??= url;
      if (url !== firstUrl) {
        end();
      }
    },
    { signal },
  );
  guest.addEventListener(
    "did-navigate",
    (event) => {
      // The address, as Electron's `<webview>` fires it.
      const { url } = event as Event & GuestEventMap["did-navigate"];
      hasPage = url !== "about:blank";
    },
    { signal },
  );
  guest.addEventListener(
    "did-stop-loading",
    () => {
      if (hasPage) {
        clearTimeout(loaded);
        loaded = setTimeout(end, LOADED_UNDRAWN_MS);
      }
    },
    { signal },
  );
  guest.addEventListener(
    "did-fail-load",
    (event) => {
      // The failure's own fields, as Electron's `<webview>` fires them.
      const { isMainFrame } = event as Event & GuestEventMap["did-fail-load"];
      if (isMainFrame) {
        end();
      }
    },
    { signal },
  );
}
