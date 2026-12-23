import {
  type Bitmap,
  decodePng,
  encodePngInBands,
  pngColorChunks,
  pngInBands,
  pngRows,
  unfilterRow,
} from "./png.ts";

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

/**
 * Rewrites row `index` of a PNG's filtered rows unfiltered, so it reads the
 * same whatever row is above it. A row whose filter reads none (none, or
 * "sub") is left as it is.
 */
function unfilteredInPlace(
  rows: Uint8Array,
  index: number,
  { channels, width }: { channels: number; width: number },
): void {
  const stride = width * channels;
  const rowAt = (y: number) =>
    rows.subarray(y * (stride + 1), (y + 1) * (stride + 1));
  if ((rows[index * (stride + 1)] ?? 0) <= 1) {
    return;
  }
  // Read back down from the nearest row at or above it that reads nothing
  // above, or from the first, whose row above is all zeros.
  let from = index;
  while (from > 0 && (rows[from * (stride + 1)] ?? 0) > 1) {
    from -= 1;
  }
  let previous = new Uint8Array(stride);
  let line = new Uint8Array(stride);
  for (let y = from; y <= index; y += 1) {
    unfilterRow(rowAt(y), { channels, line, previous });
    [previous, line] = [line, previous];
  }
  const row = rowAt(index);
  row[0] = 0;
  row.set(previous, 1);
}

/**
 * The pieces as one PNG without decoding them, where they stack in one
 * column, each as wide as the image and with the same color type: each
 * piece's filtered rows go in as they are, past what an earlier piece holds,
 * but for the first, whose filter can read the row above, which in the
 * image is another piece's (`unfilteredInPlace`), in the color space
 * `colorChunks` say. Undefined for pieces laid out any other way.
 */
async function stackedPng(
  { height, pieces, width }: PiecesToJoin,
  colorChunks: readonly Uint8Array[] | undefined,
): Promise<Buffer | undefined> {
  const read = pieces.map((piece) => ({ ...piece, ...pngRows(piece.png) }));
  const colorType = read[0]?.colorType;
  let top = 0;
  for (const piece of read) {
    if (
      piece.left !== 0 ||
      piece.skip.x !== 0 ||
      piece.top !== top ||
      piece.width !== width ||
      piece.colorType !== colorType
    ) {
      return undefined;
    }
    top += placedSize(piece, piece.skip).height;
  }
  const parts: Uint8Array[] = [];
  let lines = 0;
  for (const piece of read) {
    const placed = Math.min(
      placedSize(piece, piece.skip).height,
      height - piece.top,
    );
    if (placed <= 0) {
      break;
    }
    if (piece.top > 0 || piece.skip.y > 0) {
      unfilteredInPlace(piece.rows, piece.skip.y, piece);
    }
    const stride = width * piece.channels + 1;
    parts.push(
      piece.rows.subarray(
        piece.skip.y * stride,
        (piece.skip.y + placed) * stride,
      ),
    );
    lines += placed;
  }
  if (colorType === undefined || lines === 0) {
    return undefined;
  }
  return await pngInBands({
    colorChunks,
    colorType,
    height: lines,
    parts,
    width,
  });
}

/**
 * The image the pieces make (`PiecesToJoin`) as a PNG: stacked as they are
 * kept where they can be (`stackedPng`), as a full page's are, and drawn
 * into one image that is then encoded otherwise (`joinPieces`). Either is in
 * the color space the first piece says its pixels are in, which every piece
 * of one capture shares.
 */
export async function joinedPng(pieces: PiecesToJoin): Promise<Buffer> {
  const first = pieces.pieces[0];
  const colorChunks = first && pngColorChunks(first.png);
  return (
    (await stackedPng(pieces, colorChunks)) ??
    (await encodePngInBands(joinPieces(pieces), { colorChunks }))
  );
}
