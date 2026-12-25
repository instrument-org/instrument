import zlib from "node:zlib";

import { deflateInBands } from "./deflate-in-bands.ts";

/**
 * An image's pixels as Chromium hands them over (`nativeImage.toBitmap`):
 * four bytes each, blue, green, red and alpha, with the colors premultiplied
 * by the alpha, rows from the top.
 */
export interface Bitmap {
  data: Uint8Array;
  height: number;
  width: number;
}

const SIGNATURE = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/**
 * The chunks that say what color space a PNG's pixels are in: a color
 * profile, sRGB, a gamma and primaries, or coding points.
 */
const COLOR_CHUNKS = new Set(["cHRM", "cICP", "gAMA", "iCCP", "sRGB"]);

/** PNG's color types this codec reads and writes: gray, RGB, gray with alpha, RGBA. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** How hard zlib works on a PNG's rows: what Chromium's encoder uses. */
const COMPRESSION_LEVEL = 6;

/**
 * How zlib works on a fast PNG's rows: its fastest level, looking only for
 * runs of one byte, which the "up" filter leaves on a page's flat colors.
 * On a 2560x1440 frame that is about 7 ms where level 6 takes 40 on a page
 * of text, for a PNG about 1.8 times the size, and 30 ms where it takes 120
 * on random pixels, which no setting shrinks.
 */
const FAST_DEFLATE = { level: 1, strategy: zlib.constants.Z_RLE };

/** A PNG's size, read from its header alone; undefined for bytes that are not a PNG. */
export function pngSize(
  png: Uint8Array,
): undefined | { height: number; width: number } {
  if (png.byteLength < 24 || !SIGNATURE.every((byte, at) => png[at] === byte)) {
    return undefined;
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { height: view.getUint32(20), width: view.getUint32(16) };
}

/** A bitmap's rows as a PNG keeps them, each filtered, with the PNG color type they are in. */
interface FilteredRows {
  colorType: 2 | 6;
  rows: Buffer;
}

/**
 * A bitmap's rows as a PNG keeps them: RGB where every pixel is opaque, as
 * Chromium writes a page's picture, and RGBA otherwise, colors no longer
 * premultiplied. Each row is filtered by its difference from the row above,
 * which on a page's flat colors and text leaves zlib long runs to work with.
 */
function filteredRows({ data, height, width }: Bitmap): FilteredRows {
  // Each pixel as one number, its bytes read little-endian, as on every
  // platform the app runs on: alpha, red, green, blue from the top byte.
  const pixels = new Uint32Array(
    data.byteOffset % 4 === 0 ? data.buffer : data.slice().buffer,
    data.byteOffset % 4 === 0 ? data.byteOffset : 0,
    width * height,
  );
  let opaque = true;
  // Indexed: a typed array's iterator is many times slower here.
  for (let at = 0; at < pixels.length; at += 1) {
    if ((pixels[at] ?? 0) >>> 24 !== 0xff) {
      opaque = false;
      break;
    }
  }
  if (opaque) {
    // An opaque pixel's colors are its own, so the row above is read from
    // the bitmap as it is. A byte array keeps the low byte of what it is
    // given, which is each color and each difference.
    const stride = width * 3;
    const rows = Buffer.allocUnsafe((stride + 1) * height);
    for (let y = 0, to = 0; y < height; y += 1) {
      // Filter 2, "up": each byte less the one above it.
      rows[to++] = 2;
      const start = y * width;
      const end = start + width;
      if (y === 0) {
        for (let at = start; at < end; at += 1) {
          const pixel = pixels[at] ?? 0;
          rows[to++] = pixel >>> 16;
          rows[to++] = pixel >>> 8;
          rows[to++] = pixel;
        }
      } else {
        for (let at = start, up = start - width; at < end; at += 1, up += 1) {
          const pixel = pixels[at] ?? 0;
          const above = pixels[up] ?? 0;
          rows[to++] = (pixel >>> 16) - (above >>> 16);
          rows[to++] = (pixel >>> 8) - (above >>> 8);
          rows[to++] = pixel - above;
        }
      }
    }
    return { colorType: 2, rows };
  }
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  const line = new Uint8Array(stride);
  const above = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    let from = y * width * 4;
    for (let x = 0, to = 0; x < width; x += 1, from += 4) {
      const alpha = data[from + 3] ?? 0xff;
      const blue = data[from] ?? 0;
      const green = data[from + 1] ?? 0;
      const red = data[from + 2] ?? 0;
      if (alpha === 0xff || alpha === 0) {
        line[to++] = red;
        line[to++] = green;
        line[to++] = blue;
      } else {
        line[to++] = Math.min(0xff, Math.round((red * 0xff) / alpha));
        line[to++] = Math.min(0xff, Math.round((green * 0xff) / alpha));
        line[to++] = Math.min(0xff, Math.round((blue * 0xff) / alpha));
      }
      line[to++] = alpha;
    }
    const start = y * (stride + 1);
    rows[start] = 2;
    for (let at = 0; at < stride; at += 1) {
      rows[start + 1 + at] = ((line[at] ?? 0) - (above[at] ?? 0)) & 0xff;
    }
    above.set(line);
  }
  return { colorType: 6, rows };
}

/**
 * A PNG of rows as a PNG keeps them, eight bits a channel, their zlib stream
 * given, in the color space `colorChunks` say (`pngColorChunks`), or untagged.
 */
function pngOfRows({
  colorChunks = [],
  colorType,
  compressed,
  height,
  width,
}: {
  colorChunks?: readonly Uint8Array[] | undefined;
  colorType: number;
  compressed: Uint8Array;
  height: number;
  width: number;
}): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    ...colorChunks,
    chunk("IDAT", compressed),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * A bitmap as a PNG (`filteredRows`). `fast` trades size for time
 * (`FAST_DEFLATE`), for a picture sent on at once and many a second, as a
 * screencast's frames are.
 */
export function encodePng(
  bitmap: Bitmap,
  { fast = false }: { fast?: boolean } = {},
): Buffer {
  const { colorType, rows } = filteredRows(bitmap);
  return pngOfRows({
    colorType,
    compressed: zlib.deflateSync(
      rows,
      fast ? FAST_DEFLATE : { level: COMPRESSION_LEVEL },
    ),
    height: bitmap.height,
    width: bitmap.width,
  });
}

/**
 * A PNG of rows as a PNG keeps them (`parts`, one after another), compressed
 * a band at a time on several of the process's threads at once
 * (`deflateInBands`), for a picture large enough that one thread's zlib is
 * most of the wait. `fast` is `encodePng`'s, `colorChunks` `pngOfRows`'s.
 */
export async function pngInBands(
  {
    colorChunks,
    colorType,
    height,
    parts,
    width,
  }: {
    colorChunks?: readonly Uint8Array[] | undefined;
    colorType: number;
    height: number;
    parts: readonly Uint8Array[];
    width: number;
  },
  { fast = false }: { fast?: boolean } = {},
): Promise<Buffer> {
  return pngOfRows({
    colorChunks,
    colorType,
    compressed: await deflateInBands(
      parts,
      fast ? FAST_DEFLATE : { level: COMPRESSION_LEVEL },
    ),
    height,
    width,
  });
}

/**
 * The PNG `encodePng` makes of a bitmap, compressed as `pngInBands` does, in
 * the color space `colorChunks` say.
 */
export async function encodePngInBands(
  bitmap: Bitmap,
  {
    colorChunks,
    ...options
  }: { colorChunks?: readonly Uint8Array[] | undefined; fast?: boolean } = {},
): Promise<Buffer> {
  const { colorType, rows } = filteredRows(bitmap);
  return await pngInBands(
    {
      colorChunks,
      colorType,
      height: bitmap.height,
      parts: [rows],
      width: bitmap.width,
    },
    options,
  );
}

function chunk(type: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.byteLength, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body, zlib.crc32(head.subarray(4))), 0);
  return Buffer.concat([head, body, crc]);
}

/** A PNG's chunks in order up to its end, each with its type, its body, and its bytes whole. */
function chunksOf(
  bytes: Buffer,
): { body: Buffer; type: string; whole: Buffer }[] {
  const found: { body: Buffer; type: string; whole: Buffer }[] = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    found.push({
      body: bytes.subarray(at + 8, at + 8 + length),
      type,
      whole: bytes.subarray(at, at + 12 + length),
    });
    if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  return found;
}

/**
 * The chunks of a PNG that say what color space its pixels are in, whole,
 * as `pngOfRows` writes them into another PNG of the same pixels. A display
 * that is not sRGB tags a page's capture with its own profile.
 */
export function pngColorChunks(png: Uint8Array): Buffer[] {
  return chunksOf(Buffer.from(png.buffer, png.byteOffset, png.byteLength))
    .filter(({ type }) => COLOR_CHUNKS.has(type))
    .map(({ whole }) => whole);
}

/** The ICC profile a PNG's `iCCP` chunk holds, uncompressed; undefined for a PNG with none. */
export function pngIccProfile(png: Uint8Array): Buffer | undefined {
  const found = chunksOf(
    Buffer.from(png.buffer, png.byteOffset, png.byteLength),
  ).find(({ type }) => type === "iCCP");
  // The profile's name, a zero, the compression method's byte, then the
  // profile's zlib stream.
  const named = found?.body.indexOf(0) ?? -1;
  return found && named >= 0
    ? zlib.inflateSync(found.body.subarray(named + 2))
    : undefined;
}

/**
 * A PNG's rows as it keeps them, filtered, with what they are: eight bits a
 * channel, not interlaced, gray or RGB with or without alpha, what a
 * browser's screenshot is written as. Throws on anything else, and on bytes
 * that are not a whole PNG.
 */
export function pngRows(png: Uint8Array): {
  channels: number;
  colorType: number;
  height: number;
  rows: Buffer;
  width: number;
} {
  const size = pngSize(png);
  if (!size) {
    throw new Error("Not a PNG");
  }
  const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  const { height, width } = size;
  const depth = bytes[24];
  const colorType = bytes[25] ?? -1;
  const interlace = bytes[28];
  const channels = CHANNELS[colorType];
  if (depth !== 8 || interlace !== 0 || channels === undefined) {
    throw new Error(
      `A PNG of bit depth ${String(depth)}, color type ${String(colorType)} and interlace ${String(interlace)} can't be read`,
    );
  }
  const compressed: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (type === "IDAT") {
      compressed.push(bytes.subarray(at + 8, at + 8 + length));
    }
    if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }
  const rows = zlib.inflateSync(Buffer.concat(compressed));
  if (rows.length < (width * channels + 1) * height) {
    throw new Error("The PNG ends early");
  }
  return { channels, colorType, height, rows, width };
}

/** A PNG's pixels (`Bitmap`), of a PNG `pngRows` reads. */
export function decodePng(png: Uint8Array): Bitmap {
  const { channels, height, rows, width } = pngRows(png);
  const stride = width * channels;
  const data = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  let line = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    unfilterRow(rows.subarray(y * (stride + 1), (y + 1) * (stride + 1)), {
      channels,
      line,
      previous,
    });
    let to = y * width * 4;
    for (let x = 0; x < width; x += 1, to += 4) {
      const from = x * channels;
      const gray = channels < 3;
      const red = line[from] ?? 0;
      const green = gray ? red : (line[from + 1] ?? 0);
      const blue = gray ? red : (line[from + 2] ?? 0);
      const alpha =
        channels === 2 || channels === 4
          ? (line[from + channels - 1] ?? 0xff)
          : 0xff;
      data[to] = premultiplied(blue, alpha);
      data[to + 1] = premultiplied(green, alpha);
      data[to + 2] = premultiplied(red, alpha);
      data[to + 3] = alpha;
    }
    [previous, line] = [line, previous];
  }
  return { data, height, width };
}

/**
 * One filtered row of a PNG (its filter's byte, then the row) read back into
 * `line`, the row's own bytes, from `previous`, the row above's.
 */
export function unfilterRow(
  row: Uint8Array,
  {
    channels,
    line,
    previous,
  }: { channels: number; line: Uint8Array; previous: Uint8Array },
): void {
  const filter = row[0];
  const stride = line.length;
  // A loop for each filter: one row is thousands of bytes, and a joined
  // capture tens of thousands of rows.
  if (filter === 2) {
    for (let at = 0; at < stride; at += 1) {
      line[at] = ((row[1 + at] ?? 0) + (previous[at] ?? 0)) & 0xff;
    }
    return;
  }
  if (filter === 1) {
    for (let at = 0; at < stride; at += 1) {
      line[at] =
        ((row[1 + at] ?? 0) +
          (at >= channels ? (line[at - channels] ?? 0) : 0)) &
        0xff;
    }
    return;
  }
  if (filter !== 3 && filter !== 4) {
    line.set(row.subarray(1, 1 + stride));
    return;
  }
  for (let at = 0; at < stride; at += 1) {
    const raw = row[1 + at] ?? 0;
    const left = at >= channels ? (line[at - channels] ?? 0) : 0;
    const up = previous[at] ?? 0;
    const upLeft = at >= channels ? (previous[at - channels] ?? 0) : 0;
    line[at] =
      (raw + (filter === 3 ? (left + up) >> 1 : paeth(left, up, upLeft))) &
      0xff;
  }
}

function premultiplied(color: number, alpha: number): number {
  return alpha === 0xff ? color : Math.round((color * alpha) / 0xff);
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  return toLeft <= toUp && toLeft <= toUpLeft
    ? left
    : toUp <= toUpLeft
      ? up
      : upLeft;
}
