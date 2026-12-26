import { useSyncExternalStore } from "react";

/**
 * What this window's page is zoomed by (`electron-main/windows/app-zoom.ts`).
 * The page is laid out, measured and pressed in its own px, so almost nothing
 * asks: only a length that crosses to or from what the zoom does not scale,
 * times this on the way out and over it on the way in. That is the guests'
 * own px, a rect handed to main, a pointer's `screenX`, and what the system
 * draws over the page.
 *
 * Read from Chromium rather than from the kept zoom, which changes before the
 * page does. 1 outside the app.
 */
export function pageZoom(): number {
  return "api" in window ? (window.api.pageZoom?.() ?? 1) : 1;
}

/** {@link pageZoom} for a render, drawn again as it changes: a zoom always resizes the page. */
export function usePageZoom(): number {
  return useSyncExternalStore(onPageZoom, pageZoom);
}

/** The page's zoom as a stylesheet reads it. */
const ZOOM_PROPERTY = "--app-zoom";

/**
 * Says the page's zoom on the document as `--app-zoom`. Call before anything
 * that listens for a resize: a length over the zoom ({@link inPage}) is right
 * again before anything is measured, where one written out in px would lay
 * its box out once at the zoom's own step first, and a web page in it with it.
 */
export function installPageZoom() {
  const say = () => {
    document.documentElement.style.setProperty(
      ZOOM_PROPERTY,
      pageZoom().toString(),
    );
  };
  say();
  window.addEventListener("resize", say);
}

/** A length in the window's px as a style of the page's, which keeps its size on screen through a zoom. */
export function inPage(length: number) {
  return `calc(${length}px / var(${ZOOM_PROPERTY}, 1))`;
}

function onPageZoom(changed: () => void) {
  window.addEventListener("resize", changed);
  return () => {
    window.removeEventListener("resize", changed);
  };
}
