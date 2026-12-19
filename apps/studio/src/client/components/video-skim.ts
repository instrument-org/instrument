import { type Storyboard } from "@/shared/video-storyboard";

/** The shape a video's card holds until its own is known. */
export const VIDEO_PLACEHOLDER_RATIO = 16 / 9;

/**
 * The moment of a video under the pointer: its place across the frame as a
 * share of the video's length. `across` is the pointer's distance from the
 * frame's left edge and `width` the frame's, in the same units.
 */
export function skimTime({
  across,
  duration,
  width,
}: {
  across: number;
  duration: number;
  width: number;
}): number {
  if (!(width > 0) || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, across / width)) * duration;
}

/**
 * The storyboard frame for a moment, drawn to cover a box: the sheet's size
 * and its offset, as CSS `background-size` and `background-position`, so one
 * frame fills the box, centered, cut as `object-cover` cuts a picture.
 */
export function storyboardCrop(
  storyboard: Pick<
    Storyboard,
    "columns" | "count" | "frameHeight" | "frameWidth" | "interval" | "rows"
  >,
  time: number,
  box: { height: number; width: number },
): { backgroundPosition: string; backgroundSize: string } {
  const { columns, count, frameHeight, frameWidth, interval, rows } =
    storyboard;
  const index = Math.min(count - 1, Math.max(0, Math.floor(time / interval)));
  const column = index % columns;
  const row = Math.floor(index / columns);
  const scale = Math.max(box.width / frameWidth, box.height / frameHeight);
  const left =
    (box.width - frameWidth * scale) / 2 - column * frameWidth * scale;
  const top =
    (box.height - frameHeight * scale) / 2 - row * frameHeight * scale;
  return {
    backgroundPosition: `${px(left)} ${px(top)}`,
    backgroundSize: `${px(columns * frameWidth * scale)} ${px(rows * frameHeight * scale)}`,
  };
}

function px(value: number) {
  return `${Math.round(value * 100) / 100}px`;
}

/** A video's length or a moment in it as a player says it: `0:08`, `12:05`, `1:02:03`. */
export function formatVideoTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}
