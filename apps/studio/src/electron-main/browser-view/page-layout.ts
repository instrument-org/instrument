import { type PageLayout } from "@instrument-org/workspace/workspace-host-protocol";
import { type WebContents } from "electron";
import { noop } from "radashi";

import { isZoomedAlone } from "./site-zoom";

/** The isolated world the width is read in, apart from the page's and the other agent worlds. */
const LAYOUT_WORLD = 1081;

/** How long the read may take before the page counts as having no layout to tell. */
const READ_TIMEOUT_MS = 500;

/** A zoom this close to 100% is 100%. */
const SAME_ZOOM = 0.005;

/**
 * How wide the guest's page lays out and at what zoom, and whose zoom it is:
 * the agent's side zooms a page on its own (`zoomPageAlone`), and any other
 * zoom is the person's, through their site's. Nothing for a page that zooms
 * itself (Chromium's PDF viewer, in `manual` mode), whose width says nothing
 * of a site's layout, or for a file, which lays out at its side's width
 * whoever opened it.
 */
export async function pageLayoutOf(
  wc: WebContents,
): Promise<PageLayout | undefined> {
  if (
    wc.isDestroyed() ||
    wc.getZoomMode() === "manual" ||
    /^file:/i.test(wc.getURL())
  ) {
    return undefined;
  }
  const width = await readWidth(wc);
  if (
    typeof width !== "number" ||
    !Number.isFinite(width) ||
    width <= 0 ||
    wc.isDestroyed()
  ) {
    return undefined;
  }
  const zoom = wc.getZoomFactor();
  if (Math.abs(zoom - 1) < SAME_ZOOM) {
    return { width, zoom: 1 };
  }
  return {
    width,
    zoom,
    zoomedBy: isZoomedAlone(wc) ? "agent" : "person",
  };
}

async function readWidth(wc: WebContents): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return await Promise.race([
    // Called inside the chain so a contents torn down meanwhile rejects
    // rather than throws.
    Promise.resolve()
      .then(
        // Cast: Electron types the script's answer as `any`.
        () =>
          wc.executeJavaScriptInIsolatedWorld(LAYOUT_WORLD, [
            { code: "window.innerWidth" },
          ]) as Promise<unknown>,
      )
      .catch(noop),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
      }, READ_TIMEOUT_MS);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}
