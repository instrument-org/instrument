import { nativeImage } from "electron";

/**
 * What a service's mark is drawn as on the sign-in page: a glyph sits on a
 * white plate; a tile (App Store art, a full square or one with corners of
 * its own) is the plate; a Mac app's squircle, with a clear margin and its
 * own shadow around it, stands bare.
 */
export type MarkShape = "glyph" | "squircle" | "tile";

/** Ink over its box's area past which the ink is a square or a squircle rather than a glyph. */
const PLATE_SOLIDITY = 0.88;
/** Share of each side a tile spans; less is a squircle drawn with a margin. */
const FULL_BLEED = 0.97;

/** The shape of a mark from its pixels, four bytes each with alpha last. */
export function markShapeOfPixels({
  data,
  height,
  width,
}: {
  data: Uint8Array | Uint8ClampedArray;
  height: number;
  width: number;
}): MarkShape {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) < 24) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) return "glyph";
  let inked = 0;
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) > 64) inked += 1;
    }
  }
  const spanX = (right - left + 1) / width;
  const spanY = (bottom - top + 1) / height;
  const solidity = inked / ((right - left + 1) * (bottom - top + 1));
  if (Math.abs(spanX - spanY) >= 0.06 || solidity <= PLATE_SOLIDITY) {
    return "glyph";
  }
  return spanX >= FULL_BLEED && spanY >= FULL_BLEED ? "tile" : "squircle";
}

/** The shape of a mark given as a data address; an SVG, which this can't decode, is a glyph. */
export function markShapeOf(mark: string): MarkShape {
  const image = nativeImage.createFromDataURL(mark);
  if (image.isEmpty()) return "glyph";
  const { height, width } = image.getSize();
  return markShapeOfPixels({ data: image.toBitmap(), height, width });
}
