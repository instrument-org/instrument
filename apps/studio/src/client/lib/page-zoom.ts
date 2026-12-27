import { ZOOM_MAX, ZOOM_MIN } from "@/shared/zoom";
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
 * Says the page's zoom on the document as `--app-zoom`, by a media query for
 * each zoom the app allows. Zooming lays the page out before any script hears
 * of it whenever a text box has the keyboard, and a media query is settled in
 * that same layout: a length over the zoom ({@link inPage}) is never laid out
 * at the wrong size, nor a web page in it.
 */
export function installPageZoom() {
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets.push(sheet);
  let resolution: MediaQueryList | undefined;
  let saidScale = 0;
  const say = () => {
    resolution?.removeEventListener("change", say);
    resolution = window.matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    resolution.addEventListener("change", say);
    const screenScale = devicePixelRatio / pageZoom();
    if (Math.abs(screenScale - saidScale) > 0.001) {
      saidScale = screenScale;
      sheet.replaceSync(zoomRules(screenScale));
    }
  };
  say();
  window.addEventListener("resize", say);
}

/** A rule for each whole percent, which is what the app's zoom is kept to (`clampZoom`). */
function zoomRules(screenScale: number) {
  const rules: string[] = [];
  for (
    let percent = Math.round(ZOOM_MIN * 100);
    percent <= Math.round(ZOOM_MAX * 100);
    percent++
  ) {
    const least = ((percent - 0.5) / 100) * screenScale;
    const under = ((percent + 0.5) / 100) * screenScale;
    rules.push(
      `@media (${least}dppx <= resolution < ${under}dppx) { :root { ${ZOOM_PROPERTY}: ${percent / 100} } }`,
    );
  }
  return rules.join("\n");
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
