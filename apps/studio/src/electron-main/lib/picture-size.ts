import { imageSizeFromFile } from "image-size/fromFile";
import fs from "node:fs/promises";

import { downloadToRead } from "./cloud-download";

/** A picture's size in pixels, turned the way its own data says to show it. */
export interface PictureSize {
  height: number;
  width: number;
}

/**
 * The kinds whose size the file's first bytes say for certain. A HEIC
 * photo's own rotation and tiles are left to the browser that decodes it.
 */
const READ_FROM_HEAD = /\.(?:bmp|gif|jpe?g|png|webp)$/i;
/** EXIF orientations that show the picture on its side. */
const ON_ITS_SIDE = new Set([5, 6, 7, 8]);
/** How many files' sizes are kept, the oldest asked for going first. */
const KEPT = 2000;

const sizes = new Map<string, null | PictureSize>();

/**
 * The size of the picture at `filePath`, read from the head of the file
 * rather than by decoding it, so a window can lay a picture out before any
 * of it arrives. Null for a kind not read this way, or a file that won't
 * read. Kept per path and version, so asking again costs a stat.
 */
export async function pictureSize(
  filePath: string,
): Promise<null | PictureSize> {
  if (!READ_FROM_HEAD.test(filePath)) {
    return null;
  }
  const stats = await fs.stat(filePath).catch(() => null);
  if (!stats?.isFile()) {
    return null;
  }
  const key = `${filePath}\0${stats.mtimeMs}\0${stats.size}`;
  const kept = sizes.get(key);
  if (kept !== undefined) {
    sizes.delete(key);
    sizes.set(key, kept);
    return kept;
  }
  try {
    await downloadToRead(filePath);
  } catch {
    // Still in the cloud, so not kept: its size is there to read once it is here.
    return null;
  }
  const size = await imageSizeFromFile(filePath).then(
    ({ height, orientation, width }): null | PictureSize =>
      width > 0 && height > 0
        ? ON_ITS_SIDE.has(orientation ?? 1)
          ? { height: width, width: height }
          : { height, width }
        : null,
    () => null,
  );
  sizes.set(key, size);
  if (sizes.size > KEPT) {
    const oldest = sizes.keys().next().value;
    if (oldest !== undefined) {
      sizes.delete(oldest);
    }
  }
  return size;
}
