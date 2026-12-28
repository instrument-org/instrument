import fs from "node:fs/promises";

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
export async function isTiffReadBlack(
  file: string,
  head: Buffer,
): Promise<boolean> {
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
export async function readBytes(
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
