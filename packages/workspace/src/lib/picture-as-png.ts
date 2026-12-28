import { execa } from "execa";
import fs from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";
import { z } from "zod";

import { FFPROBE_PATH } from "./ffmpeg";
import { type ImageSize } from "./image-view-size";
import {
  exceedsDecodeBudget,
  MAX_DECODED_PIXELS,
  measureImage,
  pictureFromFfmpeg,
  pictureInput,
} from "./render-image";

/**
 * What came of reading a picture. `unreadable` is about the picture.
 * `unavailable` is not: ffmpeg could not run or was stopped, so the same
 * file may read another time.
 */
export type PictureAsPng =
  | { png: Buffer; state: "read" }
  | { state: "unavailable" }
  | { state: "unreadable" };

/** How much of a file is read for its size and format, which come first in it. */
const HEAD_BYTES = 512 * 1024;
/** Room for a 48-megapixel photo whose pixels barely compress. */
const MAX_PNG_BYTES = 256 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** The brands a HEIF file opens with, some of which image-size does not know. */
const HEIF_BRANDS = /^(?:avif|avis|hei[cmsx]|hev[cx]|mif1|msf1)$/;

/**
 * A person's picture as a PNG, in any format the bundled ffmpeg reads (PNG,
 * JPEG, GIF, WebP, HEIC, AVIF, TIFF, BMP, ICO), turned the way its own data
 * says to show it. The first frame of an animated one, the largest size of an
 * icon. Read from its path, off the calling process.
 */
export async function pictureAsPng(
  file: string,
  {
    longest,
    maxPixels = MAX_DECODED_PIXELS,
    signal,
  }: {
    /** Scales a larger picture down until neither side is past this. */
    longest?: number;
    /** A picture with more pixels than this is not decoded. */
    maxPixels?: number;
    signal?: AbortSignal;
  } = {},
): Promise<PictureAsPng> {
  const head = await readBytes(file, 0, HEAD_BYTES);
  if (head === undefined) {
    return { state: "unavailable" };
  }
  const isHeif =
    head.toString("latin1", 4, 8) === "ftyp" &&
    HEIF_BRANDS.test(head.toString("latin1", 8, 12));
  const size = measureImage(head);
  if (
    size &&
    (exceedsDecodeBudget(size) || size.width * size.height > maxPixels)
  ) {
    return { state: "unreadable" };
  }
  if (await isTiffReadBlack(file, head)) {
    return { state: "unreadable" };
  }
  const input = await pictureInput(file, isHeif ? "heif" : size?.format);
  const alpha = isHeif ? await alphaInput(file, head, input) : undefined;
  const whole =
    alpha === undefined
      ? input
      : `${input}format=rgba[color];${alpha}format=gray[alpha];[color][alpha]alphamerge,`;
  const scale = longest === undefined ? "" : `${scaleWithin(longest)},`;
  const png = await pictureFromFfmpeg(
    [
      "-hide_banner",
      "-loglevel",
      "error",
      // Holds for a file whose size its head does not give, a TIFF among them.
      "-max_pixels",
      String(maxPixels),
      "-i",
      file,
      "-filter_complex",
      `${whole}${scale}format=rgb24|rgba`,
      "-frames:v",
      "1",
      "-f",
      "image2",
      "-c:v",
      "png",
      // Half the time of the default on a photo, for a tenth more bytes.
      "-compression_level",
      "1",
      "pipe:1",
    ],
    { maxBuffer: MAX_PNG_BYTES, signal, timeoutMs: TIMEOUT_MS },
  );
  if (png === "unavailable") {
    return { state: "unavailable" };
  }
  if (
    png === undefined ||
    (isHeif && input === "[0:v]" && !isWhole(png, size, longest))
  ) {
    return { state: "unreadable" };
  }
  const profile = isHeif ? colorProfileOf(head) : undefined;
  return { png: profile ? withColorProfile(png, profile) : png, state: "read" };
}

function scaleWithin(longest: number) {
  const side = (name: "ih" | "iw") =>
    `'max(1,round(${name}*min(1,${longest}/max(iw,ih))))'`;
  return `scale=${side("iw")}:${side("ih")}:flags=lanczos`;
}

/** What a HEIF file calls the picture in it that says what is clear in another. */
const HEIF_ALPHA =
  /urn:mpeg:(?:hevc:2015:auxid:1|mpegB:cicp:systems:auxiliary:alpha)\0/;

const SizeSchema = z.object({ height: z.number(), width: z.number() });

/** What ffprobe says of a HEIF file's pictures: those in tiles, and every one by itself, a tile among them. */
const HeifPicturesSchema = z.object({
  stream_groups: z.array(
    z.object({ components: z.array(SizeSchema), index: z.number() }),
  ),
  streams: z.array(
    SizeSchema.extend({
      disposition: z.object({ dependent: z.number() }),
      index: z.number(),
    }),
  ),
});

/**
 * The filtergraph input for what is clear in a HEIF file's picture, which it
 * keeps as a second, gray picture: the only other one of the same size, in
 * tiles or not as `input`, the picture itself, is. Looked for only where the
 * file names one, since a phone's photo keeps gray pictures of other things
 * too, how far away everything is or how bright.
 */
async function alphaInput(file: string, head: Buffer, input: string) {
  if (!HEIF_ALPHA.test(head.toString("latin1"))) {
    return;
  }
  const probe = await execa(
    FFPROBE_PATH,
    [
      "-v",
      "error",
      "-show_entries",
      "stream_group=index:stream_group_component=width,height:stream=index,width,height:stream_disposition=dependent",
      "-of",
      "json",
      file,
    ],
    { reject: false, stdin: "ignore" },
  );
  let found;
  try {
    found = HeifPicturesSchema.parse(JSON.parse(probe.stdout));
  } catch {
    // Not a file ffprobe reads, or one laid out some other way.
    return;
  }
  const isInTiles = input !== "[0:v]";
  const pictures = isInTiles
    ? found.stream_groups.flatMap(({ components, index }) =>
        components.map((size) => ({ ...size, input: `[0:g:${index}]` })),
      )
    : found.streams
        .filter(({ disposition }) => disposition.dependent === 0)
        .map(({ height, index, width }) => ({
          height,
          input: `[0:${index}]`,
          width,
        }));
  // `[0:v]` is the first of them.
  const main = isInTiles
    ? pictures.find((picture) => picture.input === input)
    : pictures[0];
  const others = pictures.filter(
    (picture) =>
      picture !== main &&
      picture.height === main?.height &&
      picture.width === main.width,
  );
  return others.length === 1 ? others[0]?.input : undefined;
}

/**
 * The color profile in a HEIF file's head. A phone's photo is in wider colors
 * than an untagged picture is taken to be in, and ffmpeg drops the profile
 * that says so, which would leave the photo dull.
 */
function colorProfileOf(head: Buffer): Buffer | undefined {
  const at = head.indexOf("colrprof", 0, "latin1");
  if (at < 4) {
    return undefined;
  }
  const profile = head.subarray(at + 8, at - 4 + head.readUInt32BE(at - 4));
  // A profile names the color space of the pixels it is for, here always RGB.
  return profile.toString("latin1", 16, 20) === "RGB " ? profile : undefined;
}

/** Where a PNG's first chunk, its size, ends. */
const AFTER_PNG_HEADER = 33;

function withColorProfile(png: Buffer, profile: Buffer): Buffer {
  const chunk = Buffer.concat([
    // Its type, the profile's name, and how it is compressed, deflate.
    Buffer.from("iCCPICC Profile\0\0", "latin1"),
    deflateSync(profile),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(chunk.length - 4);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(chunk));
  return Buffer.concat([
    png.subarray(0, AFTER_PNG_HEADER),
    length,
    chunk,
    checksum,
    png.subarray(AFTER_PNG_HEADER),
  ]);
}

/**
 * Whether a HEIF file's first stream, read because the file names no tile
 * grid, is the picture rather than one tile of it.
 */
function isWhole(png: Buffer, size: ImageSize | undefined, longest = Infinity) {
  const read = measureImage(png);
  return (
    read !== undefined &&
    size !== undefined &&
    Math.max(read.height, read.width) >=
      Math.min(longest, size.height, size.width)
  );
}

/** The tags of a TIFF that say how its pixels are stored. */
const TIFF_COMPRESSION = 259;
const TIFF_TILE_WIDTH = 322;
const TIFF_TILE_OFFSETS = 324;
/** The two ways a TIFF's pixels are kept as a JPEG. */
const TIFF_JPEG = new Set([6, 7]);
/** The bytes each tag takes. */
const TIFF_TAG_BYTES = 12;

/**
 * Whether a file is a TIFF ffmpeg answers for with a black picture and no
 * error: one kept as a JPEG, as scanners and Photoshop write, or in tiles, as
 * maps and microscopes do. Told by the tags of its first picture, the one
 * ffmpeg reads, which can be anywhere in the file. Tags that can't be read are
 * left to ffmpeg, which refuses the file.
 */
async function isTiffReadBlack(file: string, head: Buffer): Promise<boolean> {
  const mark = head.toString("latin1", 0, 4);
  const isLittle = mark === "II*\0";
  if ((!isLittle && mark !== "MM\0*") || head.length < 8) {
    return false;
  }
  const uint16 = (bytes: Buffer, at: number) =>
    isLittle ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at);
  const tagsAt = isLittle ? head.readUInt32LE(4) : head.readUInt32BE(4);
  const count = await readBytes(file, tagsAt, 2);
  if (count?.length !== 2) {
    return false;
  }
  // At most 65,535 of them, under a megabyte.
  const tags = await readBytes(
    file,
    tagsAt + 2,
    uint16(count, 0) * TIFF_TAG_BYTES,
  );
  for (
    let at = 0;
    tags !== undefined && at + TIFF_TAG_BYTES <= tags.length;
    at += TIFF_TAG_BYTES
  ) {
    const tag = uint16(tags, at);
    if (
      tag === TIFF_TILE_WIDTH ||
      tag === TIFF_TILE_OFFSETS ||
      (tag === TIFF_COMPRESSION && TIFF_JPEG.has(uint16(tags, at + 8)))
    ) {
      return true;
    }
  }
  return false;
}

/** Up to `length` of a file's bytes from `at`, fewer where it ends first; undefined where it can't be read. */
async function readBytes(
  file: string,
  at: number,
  length: number,
): Promise<Buffer | undefined> {
  try {
    const handle = await fs.open(file, "r");
    try {
      const { buffer, bytesRead } = await handle.read(
        Buffer.alloc(length),
        0,
        length,
        at,
      );
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}
