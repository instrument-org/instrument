import { TOOLBAR_HEIGHT } from "@/shared/constants";

/** Breathing room kept between portalled content and the window edge. */
const VIEWPORT_GUTTER = "2rem";

/**
 * A `max-width`/`max-height` for portalled content: `intrinsic`, how much room
 * the content wants, capped by the window it has to fit inside. Omit it to ask
 * for as much room as the window allows.
 *
 * A value rather than Tailwind classes, because a class is the one form of this
 * that can be lost: `cn()` merges a caller's `max-w-*` over the primitive's own,
 * taking the window cap with it, and nothing says so at the call site. An inline
 * style outranks every class, so a dialog's size can only be set by passing an
 * intrinsic size in -- which is the point, since a dropped cap looks correct
 * until the window is small or someone zooms in.
 */
export function windowMaxSize(axis: "height" | "width", intrinsic?: string) {
  return capped(intrinsic, `calc(${viewportOf(axis)} - ${VIEWPORT_GUTTER})`);
}

/**
 * {@link windowMaxSize} for a dialog, which keeps a toolbar band's depth clear
 * on every side: one that runs out of window stops below the band (and the
 * macOS traffic lights over it) and keeps the same edge on the other three
 * sides.
 *
 * Pair `intrinsic` with an `h-full` class for a dialog that should grow with
 * the window up to that size, rather than sizing itself to its content.
 */
export function dialogMaxSize(axis: "height" | "width", intrinsic?: string) {
  return capped(
    intrinsic,
    `calc(${viewportOf(axis)} - ${2 * TOOLBAR_HEIGHT}px)`,
  );
}

function viewportOf(axis: "height" | "width") {
  return axis === "width" ? "100vw" : "100vh";
}

function capped(intrinsic: string | undefined, windowCeiling: string) {
  return intrinsic ? `min(${intrinsic}, ${windowCeiling})` : windowCeiling;
}
