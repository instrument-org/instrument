import {
  type Bitmap,
  decodePng,
  encodePngInBands,
  pngColorChunks,
  pngIccProfile,
  pngInBands,
  pngRows,
  unfilterRow,
} from "./png.ts";
import {
  bitmapToSrgb,
  rowToSrgb,
  srgbConversionOf,
  type SrgbConversion,
} from "./srgb.ts";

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
 * The color space the pieces' pixels are in, which the first piece says for
 * every piece of one capture: on a display that is not sRGB the guest tags
 * each with the display's ICC profile. Where the profile is one
 * `srgbConversionOf` reads, the conversion to sRGB; otherwise the color
 * chunks and the profile, for the image to say the same.
 */
function colorsOf({ pieces }: PiecesToJoin):
  | { colorChunks?: undefined; iccProfile?: undefined; toSrgb: SrgbConversion }
  | {
      colorChunks: Uint8Array[];
      iccProfile: Uint8Array | undefined;
      toSrgb?: undefined;
    } {
  const first = pieces[0];
  const iccProfile = first && pngIccProfile(first.png);
  const toSrgb = iccProfile && srgbConversionOf(iccProfile);
  return toSrgb
    ? { toSrgb }
    : { colorChunks: first ? pngColorChunks(first.png) : [], iccProfile };
}

/**
 * The image the pieces make (`joinPieces`), its pixels converted to sRGB
 * where their profile allows (`colorsOf`), and otherwise with the profile
 * they are in, for its encoding to carry.
 */
export function joinedBitmap(
  pieces: PiecesToJoin,
): Bitmap & { iccProfile?: Uint8Array } {
  const { iccProfile, toSrgb } = colorsOf(pieces);
  const image = joinedIn(pieces, toSrgb);
  return iccProfile ? { ...image, iccProfile } : image;
}

/** The image the pieces make (`joinPieces`), in sRGB where `toSrgb` is given. */
function joinedIn(
  pieces: PiecesToJoin,
  toSrgb: SrgbConversion | undefined,
): Bitmap {
  const image = joinPieces(pieces);
  if (toSrgb) {
    bitmapToSrgb(image, toSrgb);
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
 * Rows `from` to `from + count` of a PNG's filtered rows, RGB or RGBA, as
 * sRGB's (`toSrgb`), filtered again: the first unfiltered, so it reads the
 * same whatever row is above it, and each after by its difference from the
 * one above.
 */
function srgbRows(
  {
    channels,
    rows,
    width,
  }: { channels: 3 | 4; rows: Uint8Array; width: number },
  from: number,
  count: number,
  toSrgb: SrgbConversion,
): Buffer {
  const stride = width * channels;
  const out = Buffer.allocUnsafe((stride + 1) * count);
  let previous = new Uint8Array(stride);
  let line = new Uint8Array(stride);
  let above = new Uint8Array(stride);
  let converted = new Uint8Array(stride);
  for (let y = 0; y < from + count; y += 1) {
    unfilterRow(rows.subarray(y * (stride + 1), (y + 1) * (stride + 1)), {
      channels,
      line,
      previous,
    });
    [previous, line] = [line, previous];
    if (y < from) {
      continue;
    }
    converted.set(previous);
    rowToSrgb(converted, channels, toSrgb);
    const at = (y - from) * (stride + 1);
    if (y === from) {
      out[at] = 0;
      out.set(converted, at + 1);
    } else {
      // Filter 2, "up".
      out[at] = 2;
      for (let index = 0; index < stride; index += 1) {
        out[at + 1 + index] =
          ((converted[index] ?? 0) - (above[index] ?? 0)) & 0xff;
      }
    }
    [above, converted] = [converted, above];
  }
  return out;
}

/**
 * The pieces as one PNG, where they stack in one column, each as wide as
 * the image and with the same color type. In sRGB (`toSrgb`), each piece's
 * rows are read, converted and filtered again (`srgbRows`). Otherwise
 * nothing is decoded: each piece's filtered rows go in as they are, past
 * what an earlier piece holds, but for the first, whose filter can read the
 * row above, which in the image is another piece's (`unfilteredInPlace`),
 * in the color space `colorChunks` say. Undefined for pieces laid out any
 * other way.
 */
async function stackedPng(
  { height, pieces, width }: PiecesToJoin,
  {
    colorChunks,
    toSrgb,
  }: {
    colorChunks?: readonly Uint8Array[] | undefined;
    toSrgb?: SrgbConversion | undefined;
  },
): Promise<Buffer | undefined> {
  const read = pieces.map((piece) => ({ ...piece, ...pngRows(piece.png) }));
  const colorType = read[0]?.colorType;
  if (toSrgb && colorType !== 2 && colorType !== 6) {
    return undefined;
  }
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
    if (toSrgb) {
      parts.push(
        srgbRows(
          { ...piece, channels: piece.colorType === 6 ? 4 : 3 },
          piece.skip.y,
          placed,
          toSrgb,
        ),
      );
      lines += placed;
      continue;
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
 * The image the pieces make (`PiecesToJoin`) as a PNG: stacked row by row
 * where they can be (`stackedPng`), as a full page's are, and drawn into one
 * image that is then encoded otherwise (`joinPieces`). Either is in sRGB
 * where the pieces' profile allows (`colorsOf`), untagged as sRGB is, since
 * a model reading the image takes its pixels as sRGB's whatever it says,
 * and otherwise says the space it is in.
 */
export async function joinedPng(pieces: PiecesToJoin): Promise<Buffer> {
  const colors = colorsOf(pieces);
  return (
    (await stackedPng(pieces, colors)) ??
    (await encodePngInBands(joinedIn(pieces, colors.toSrgb), {
      colorChunks: colors.colorChunks,
    }))
  );
}
