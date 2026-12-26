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

function onPageZoom(changed: () => void) {
  window.addEventListener("resize", changed);
  return () => {
    window.removeEventListener("resize", changed);
  };
}
