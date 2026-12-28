import { pageZoom } from "@/client/lib/page-zoom";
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
 * Says where the window shows something a click that brings it forward is not
 * to press (a website, a chat, an open dialog), or null once it is out of
 * sight. Such a click there only brings the window forward, as on a page in
 * Safari and Chrome, and anywhere else it presses the control under it
 * (`setWakeOnlyAreas`, `native/mac-helper/addon`). An area missing here leaves
 * the click pressing what is under it, and one out of date costs a second
 * click; a window in front never reads them. macOS only: elsewhere the
 * system's own apps take such a click too.
 */
export function noteWakeOnlyArea(key: string, area: Area | null) {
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
  mainClient.window.noteWakeOnlyAreas.call({ areas: shown }).catch(() => {
    // Told again with the next change.
    told = "";
  });
}

/** The elements marked with `wakeOnly` that are mounted, each with its key. */
const marked = new Map<HTMLElement, string>();
let markedCount = 0;
let resizes: ResizeObserver | undefined;

function measure(element: HTMLElement, key: string) {
  const isShown = element.checkVisibility({ visibilityProperty: true });
  const { height, width, x, y } = element.getBoundingClientRect();
  const zoom = pageZoom();
  noteWakeOnlyArea(
    key,
    isShown && width > 0 && height > 0
      ? {
          height: height * zoom,
          width: width * zoom,
          x: x * zoom,
          y: y * zoom,
        }
      : null,
  );
}

/**
 * Measures every marked element again. Run as the window goes behind another,
 * the one time the areas are read, so one that moved without resizing (two
 * sides of a split swapped) or went out of sight is right by then.
 */
export function measureWakeOnlyAreas() {
  for (const [element, key] of marked) {
    measure(element, key);
  }
}

/** A ref for an element that a click bringing the window forward is not to press into. */
export function wakeOnly(element: HTMLElement | null) {
  if (!element || !isMacOS()) {
    return;
  }
  markedCount += 1;
  const key = `marked-${markedCount}`;
  marked.set(element, key);
  // Any of them resizing can move the others.
  resizes ??= new ResizeObserver(measureWakeOnlyAreas);
  resizes.observe(element);
  return () => {
    resizes?.unobserve(element);
    marked.delete(element);
    noteWakeOnlyArea(key, null);
  };
}

/** More than any window measures, so nothing has to follow its size. */
const WHOLE_WINDOW = { height: 100_000, width: 100_000, x: 0, y: 0 };

/** Has a click that brings the window forward press nothing anywhere in it, until the returned way back is called. */
export function coverWithWakeOnly() {
  markedCount += 1;
  const key = `whole-${markedCount}`;
  noteWakeOnlyArea(key, WHOLE_WINDOW);
  return () => {
    noteWakeOnlyArea(key, null);
  };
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
