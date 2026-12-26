import { zoomAroundPages } from "@/electron-main/browser-view/site-zoom";
import { onKeptStateSet } from "@/electron-main/stores/workspace/kept-state";
import { getAppZoom } from "@/electron-main/stores/workspace/window-state";
import { APP_ZOOM_KEY } from "@/shared/zoom";
import { type BrowserWindow } from "electron";

/** Two zoom factors this close are the same zoom. */
const SAME_ZOOM = 0.001;

/** Every window at the app's zoom, with what else follows it as it moves. */
const windows = new Map<BrowserWindow, (zoom: number) => void>();

let stopFollowing: (() => void) | undefined;

/**
 * Keeps a window's page at the app's zoom: each document it loads, every
 * change to the zoom, and again where Chromium let go of it, which it does on
 * Windows and Linux as a window comes back or changes display. The kept zoom
 * alone says what it is: Chromium remembers one too, by the page's address,
 * and that is set over rather than read. `onZoomed` places what the system
 * draws over the page, at every change and never at first.
 */
export function followAppZoom(
  window: BrowserWindow,
  onZoomed: (zoom: number) => void = () => {},
) {
  windows.set(window, onZoomed);
  window.once("closed", () => {
    windows.delete(window);
  });
  stopFollowing ??= onKeptStateSet((file, key) => {
    if (file === "view" && key === APP_ZOOM_KEY) {
      zoomWindows();
      const zoom = getAppZoom();
      for (const place of windows.values()) {
        place(zoom);
      }
    }
  });
  // As the document commits, which is before its first script and frame.
  window.webContents.on("did-navigate", zoomWindows);
  for (const event of [
    "focus",
    "moved",
    "resized",
    "restore",
    "show",
  ] as const) {
    // Typed one overload at a time, which a loop over the names matches none of.
    window.on(event as "focus", zoomWindows);
  }
}

/** Zooms each window not at the app's zoom, leaving the pages in them at their own. */
function zoomWindows() {
  const zoom = getAppZoom();
  const off = [...windows.keys()].filter(
    (window) =>
      !window.isDestroyed() &&
      // The launch's shape draws itself at the zoom (`launch-page.ts`).
      !window.webContents.getURL().startsWith("data:") &&
      Math.abs(window.webContents.getZoomFactor() - zoom) >= SAME_ZOOM,
  );
  if (off.length === 0) {
    return;
  }
  zoomAroundPages(() => {
    for (const window of off) {
      window.webContents.setZoomFactor(zoom);
    }
  });
}
