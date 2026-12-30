import type { WindowBox } from "../../schemas/window-look";

import { type Bitmap, encodePng } from "./png.ts";
import { drawPointer } from "./window-pointer.ts";

/** A frame of a window as its pixels (`WindowCamera.frame`), with how many of them one of the window's points takes. */
export interface WindowPixels extends Bitmap {
  scale: number;
}

/** Four bytes a pixel, the same gray in each color channel, so their order does not matter. */
const GRAY = Buffer.from([0x80, 0x80, 0x80, 0xff]).readUInt32LE();

/**
 * A window's frame as a PNG, with every part `blanked` names painted gray
 * and, where `pointer` says it is, the mouse pointer drawn.
 */
export function maskedWindow({
  blanked,
  frame,
  pointer,
}: {
  blanked: readonly WindowBox[];
  frame: WindowPixels;
  pointer?: { x: number; y: number };
}): Buffer {
  const { data, height, scale, width } = frame;
  blank({ blanked, data, height, width });
  if (pointer) {
    drawPointer({ bitmap: data, height, pointer, scale, width });
  }
  return encodePng(frame);
}

/**
 * Paints over every part a mask names, in place. A part's edges go out to
 * the next whole pixel, so nothing of what is left out is left.
 */
function blank({
  blanked,
  data,
  height,
  width,
}: {
  blanked: readonly WindowBox[];
  data: Uint8Array;
  height: number;
  width: number;
}) {
  const pixels = new Uint32Array(
    data.buffer,
    data.byteOffset,
    data.byteLength / 4,
  );
  for (const box of blanked) {
    const from = Math.max(0, Math.floor(box.x * width));
    const to = Math.min(width, Math.ceil((box.x + box.width) * width));
    const bottom = Math.min(height, Math.ceil((box.y + box.height) * height));
    for (let y = Math.max(0, Math.floor(box.y * height)); y < bottom; y += 1) {
      if (to > from) {
        pixels.fill(GRAY, y * width + from, y * width + to);
      }
    }
  }
}
