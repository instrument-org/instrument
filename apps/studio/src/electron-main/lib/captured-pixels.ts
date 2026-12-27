import { type NativeImage } from "electron";

/**
 * A captured page's own pixels. A capture carries the scale of the display it
 * was drawn for, so its `getSize` and `crop` are in the page's points while
 * its bitmap is in pixels, twice as many each way on a Retina display. At a
 * fractional scale the points are rounded, so the width is the one near them
 * that the bitmap divides into.
 */
export function capturedPixels(
  image: Pick<NativeImage, "getScaleFactors" | "getSize" | "toBitmap">,
): { bitmap: Buffer; height: number; width: number } {
  const bitmap = image.toBitmap();
  const pixels = bitmap.length / 4;
  const scale = captureScale(image);
  const size = image.getSize();
  const [nearWidth, nearHeight] = [size.width * scale, size.height * scale];
  let best = { height: 0, miss: Number.POSITIVE_INFINITY, width: 0 };
  const reach = Math.ceil(scale);
  for (
    let width = Math.max(1, Math.floor(nearWidth) - reach);
    width <= Math.ceil(nearWidth) + reach;
    width += 1
  ) {
    const height = pixels / width;
    const miss = Math.abs(width - nearWidth) + Math.abs(height - nearHeight);
    if (Number.isInteger(height) && miss < best.miss) {
      best = { height, miss, width };
    }
  }
  return { bitmap, height: best.height, width: best.width };
}

/** How many of a capture's pixels are one of the page's points. */
export function captureScale(
  image: Pick<NativeImage, "getScaleFactors">,
): number {
  return image.getScaleFactors()[0] ?? 1;
}
