import { type Bitmap, decodePng } from "./png.ts";

/** How much of a piece goes into the image, each way, past what an earlier piece holds. */
export function placedSize(
  piece: { height: number; width: number },
  skip: { x: number; y: number },
) {
  return {
    height: Math.max(0, piece.height - skip.y),
    width: Math.max(0, piece.width - skip.x),
  };
}

/**
 * Copies a piece into an image at a place in it, from `skip` pixels in from
 * the piece's left and top, leaving out what falls outside the image.
 * Answers how many pixels of the piece it had to place, each way.
 */
export function drawPiece(
  image: Bitmap,
  piece: Bitmap,
  {
    left,
    skip,
    top,
  }: { left: number; skip: { x: number; y: number }; top: number },
) {
  const size = placedSize(piece, skip);
  const pixels = Math.min(size.width, image.width - left);
  const lines = Math.min(size.height, image.height - top);
  if (pixels <= 0) {
    return size;
  }
  for (let line = 0; line < lines; line++) {
    const from = ((skip.y + line) * piece.width + skip.x) * 4;
    image.data.set(
      piece.data.subarray(from, from + pixels * 4),
      ((top + line) * image.width + left) * 4,
    );
  }
  return size;
}

/** The pieces of a capture taken in several, each PNG where it goes in the image. */
export interface PiecesToJoin {
  height: number;
  pieces: {
    left: number;
    png: Uint8Array;
    skip: { x: number; y: number };
    top: number;
  }[];
  width: number;
}

/** The image the pieces make (`PiecesToJoin`): each drawn where it goes, past what an earlier one holds. */
export function joinPieces({ height, pieces, width }: PiecesToJoin): Bitmap {
  const image = { data: new Uint8Array(width * height * 4), height, width };
  for (const { left, png, skip, top } of pieces) {
    drawPiece(image, decodePng(png), { left, skip, top });
  }
  return image;
}
