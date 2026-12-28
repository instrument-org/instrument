// Desktop Chrome's zoom ladder (percent). Zooming in/out snaps to the
// neighboring rung rather than adding a fixed step, so the readout lands on
// familiar stops (100, 110, 125, 150, ...) instead of arbitrary values after a
// trackpad pinch. Shared by the app-window UI zoom and the in-app browser guest
// zoom; each passes its own min/max so the ladder is restricted to that range
// and the ends clamp there.
const ZOOM_LADDER_PERCENTS = [
  25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500,
];

/**
 * The next zoom factor when stepping in/out from `factor`, snapping to the
 * neighboring ladder rung within [min, max] and clamping at the ends. Works in
 * factor units (1 = 100%) to match Electron's `setZoomFactor`.
 */
export function steppedZoom({
  direction,
  factor,
  max,
  min,
}: {
  direction: "in" | "out";
  factor: number;
  max: number;
  min: number;
}): number {
  const percent = factor * 100;
  const rungs = ZOOM_LADDER_PERCENTS.filter(
    (p) => p >= min * 100 && p <= max * 100,
  );
  // Epsilon so a factor already sitting on a rung advances to the next one
  // instead of returning itself.
  const next =
    direction === "in"
      ? rungs.find((p) => p > percent + 0.5)
      : rungs.findLast((p) => p < percent - 0.5);
  const bounded = next ?? (direction === "in" ? max * 100 : min * 100);
  return bounded / 100;
}

/**
 * The highest rung of the zoom ladder at or below `factor`, or the lowest rung
 * where `factor` is under every one, so a zoom worked out from a width reads
 * as a familiar stop.
 */
export function ladderZoomAtMost(factor: number): number {
  const percent = factor * 100;
  const rung =
    ZOOM_LADDER_PERCENTS.findLast((p) => p <= percent + 1e-6) ??
    Math.min(...ZOOM_LADDER_PERCENTS);
  return rung / 100;
}

/** The furthest the app's own zoom goes, each way. */
export const ZOOM_MAX = 2;
export const ZOOM_MIN = 0.5;

/** The sizes setup offers, a run of the zoom ladder with 100% among them. */
export const SETUP_TEXT_SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

/** The kept `view` key the app's own zoom is under. */
export const APP_ZOOM_KEY = "zoom.v1";

/** A factor within what the app's own zoom allows, to a whole percent. */
export function clampZoom(value: number) {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}
