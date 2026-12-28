import { getAppZoom } from "@/electron-main/stores/workspace/window-state";
import { type BrowserWindow, screen } from "electron";

import { keepsOffScreen } from "./on-screen";
import { canPlaceWindows } from "./tab-carry";
import { type Bounds, boundsAtRelease, type Point } from "./tab-carry-rules";
import { openTabPicture, type TabPicture } from "./tab-picture";

/** How long the picture stands in for a window slow to come up, and then over it while it draws. */
const STAND_IN_LIMIT_MS = 3000;
const COVER_MS = 100;

/** The picture of a split's side held past the edge of its window. */
let carried: undefined | { from: BrowserWindow; picture: TabPicture };

/** A point in a window's page, in its CSS px, on the screen. */
function onScreen(window: BrowserWindow, point: Point): Point {
  const { x, y } = window.getContentBounds();
  const zoom = getAppZoom();
  return { x: x + point.x * zoom, y: y + point.y * zoom };
}

/**
 * Has a picture of a split's side go with the pointer past the edge of the
 * window it is held in, which can draw nothing there itself. False where a
 * window cannot be placed, and the window has to say it all.
 */
export function startSidePicture(
  from: BrowserWindow,
  {
    card,
    point,
    ...taken
  }: { card: Bounds; hold: Point; image: string; point: Point },
): boolean {
  endSidePicture();
  if (!canPlaceWindows() || keepsOffScreen()) {
    return false;
  }
  const picture = openTabPicture(from, card, taken);
  carried = { from, picture };
  // Its window gone or crashed can no longer end it.
  from.once("closed", endSidePicture);
  from.webContents.once("render-process-gone", endSidePicture);
  picture.show(onScreen(from, point));
  return true;
}

/** Where the pointer is, or none once it is back over the window. */
export function moveSidePicture(point: Point | undefined) {
  if (!carried) {
    return;
  }
  if (point) {
    carried.picture.show(onScreen(carried.from, point));
  } else {
    carried.picture.hide();
  }
}

/** Puts the picture away. */
export function endSidePicture() {
  letGo()?.close();
}

/** The picture, which nothing moves from here. */
function letGo() {
  const { from, picture } = carried ?? {};
  carried = undefined;
  if (from && !from.isDestroyed()) {
    from.off("closed", endSidePicture);
    from.webContents.off("render-process-gone", endSidePicture);
  }
  return picture;
}

/** Where a window opens for something let go at a point of `from`'s page, or none where windows cannot be placed. */
export function boundsLetGoAt(from: BrowserWindow, point: Point) {
  if (!canPlaceWindows()) {
    return undefined;
  }
  const at = onScreen(from, point);
  return boundsAtRelease(
    at,
    from.getNormalBounds(),
    screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) })
      .workArea,
  );
}

/** Grows the picture into the window opening for the side, and puts it away once that window is up. */
export async function growSidePictureInto(
  window: BrowserWindow | null,
  bounds: Bounds,
) {
  const picture = letGo();
  if (!picture) {
    return;
  }
  if (window) {
    const isUp = new Promise<void>((resolve) => {
      window.once("show", () => {
        resolve();
      });
      setTimeout(resolve, STAND_IN_LIMIT_MS);
    });
    await picture.growTo(bounds);
    await isUp;
    await new Promise((resolve) => {
      setTimeout(resolve, COVER_MS);
    });
  }
  picture.close();
}
