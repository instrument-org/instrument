import { isMacOS } from "@/client/lib/utils";
import { mainClient } from "@/client/rpc/main-client";

/** A rectangle of the window, in the window's own pixels. */
export interface Area {
  height: number;
  width: number;
  x: number;
  y: number;
}

const areas = new Map<string, Area>();
let isTelling = false;
let told = "[]";

/**
 * Says where a website's page stands in the window, or null once it is out of
 * sight. A click that brings the window forward does not press a page there,
 * as in Safari and Chrome, where the window's own controls take it
 * (`setSiteAreas`, `native/mac-helper/addon`). macOS only: elsewhere such a
 * click presses a page in the system's own browsers too.
 */
export function noteSiteArea(key: string, area: Area | null) {
  if (!isMacOS()) {
    return;
  }
  if (area) {
    const { height, width, x, y } = area;
    areas.set(key, { height, width, x, y });
  } else {
    areas.delete(key);
  }
  if (isTelling) {
    return;
  }
  // One message for a switch of tabs, which takes one page away and shows
  // another in the same commit.
  isTelling = true;
  queueMicrotask(tellMain);
}

function tellMain() {
  isTelling = false;
  const shown = [...areas.values()];
  const words = JSON.stringify(shown);
  if (words === told) {
    return;
  }
  told = words;
  mainClient.window.noteSiteAreas.call({ areas: shown }).catch(() => {
    // Told again with the next change.
    told = "";
  });
}

/** The part of `bounds` inside `clip`, or null where none of it is. */
export function partInside(bounds: Area, clip: Area | undefined): Area | null {
  if (!clip) {
    return bounds;
  }
  const x = Math.max(bounds.x, clip.x);
  const y = Math.max(bounds.y, clip.y);
  const right = Math.min(bounds.x + bounds.width, clip.x + clip.width);
  const bottom = Math.min(bounds.y + bounds.height, clip.y + clip.height);
  return right > x && bottom > y
    ? { height: bottom - y, width: right - x, x, y }
    : null;
}
