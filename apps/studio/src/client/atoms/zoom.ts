import { type AppCommand } from "@/shared/app-command";
import {
  APP_ZOOM_KEY,
  clampZoom,
  steppedZoom,
  ZOOM_MAX,
  ZOOM_MIN,
} from "@/shared/zoom";
import { keptAtom } from "@/client/lib/kept-state";
import { atom } from "jotai";

/**
 * The app's zoom, kept across launches and shared by every window. Setting it
 * is all a zoom takes: main hears the kept value and zooms every window's page
 * to it (`electron-main/windows/app-zoom.ts`), so this is for reading a level
 * out and stepping it. What needs the zoom the page is drawn at asks for that
 * (`pageZoom`), which follows a moment later.
 */
export const zoomAtom = keptAtom<number>(
  "view",
  APP_ZOOM_KEY,
  1,
  (value, initial) =>
    typeof value === "number" && Number.isFinite(value)
      ? clampZoom(value)
      : initial,
);

/**
 * The zoom last picked as a text size, in setup or the dialog that offers
 * one, which `ZoomToast` doesn't read out: the person just picked it, by
 * another name.
 */
export const zoomPickedAsTextSizeAtom = atom<null | number>(null);

/** Whether `zoom` is the text size just picked, which is asked once. */
export const takeZoomPickedAsTextSizeAtom = atom(
  null,
  (get, set, zoom: number) => {
    const isPicked = get(zoomPickedAsTextSizeAtom) === zoom;
    set(zoomPickedAsTextSizeAtom, null);
    return isPicked;
  },
);

/** The app's zoom after a zoom chord, from `factor`. */
export function appZoomAfter(
  command: AppCommand["type"],
  factor: number,
): number {
  if (command === "zoomReset") {
    return 1;
  }
  return steppedZoom({
    direction: command === "zoomIn" ? "in" : "out",
    factor,
    max: ZOOM_MAX,
    min: ZOOM_MIN,
  });
}
