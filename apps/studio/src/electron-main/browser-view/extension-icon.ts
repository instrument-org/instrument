import { nativeImage } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * An extension's own icon, the one its manifest names and the store shows,
 * as a data URL: what the window draws wherever it names the extension. Its
 * button in the browser's row is the other icon, which the extension
 * redraws as it likes (1Password adds a lock while it is locked) and draws
 * for 16px.
 */

/** Alpha at or under this is the room around an icon's artwork, or the faint end of its shadow. */
const PADDING_ALPHA = 24;

/**
 * The square around an icon's artwork, which the store asks to be drawn
 * with room to spare (96px in a 128px image): what is left once the
 * transparent edges go, kept square around the artwork's middle so a round
 * icon stays round. Null where there is nothing to take off, or nothing
 * drawn. `pixels` is four bytes a pixel with alpha last.
 */
export function artworkSquare(
  pixels: Uint8Array,
  width: number,
  height: number,
): null | { size: number; x: number; y: number } {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((pixels[(y * width + x) * 4 + 3] ?? 0) > PADDING_ALPHA) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < 0) {
    return null;
  }
  const size = Math.min(
    Math.max(right - left + 1, bottom - top + 1),
    width,
    height,
  );
  if (size === width && size === height) {
    return null;
  }
  const within = (start: number, end: number, limit: number) =>
    Math.min(
      Math.max(Math.round((start + end + 1 - size) / 2), 0),
      limit - size,
    );
  return {
    size,
    x: within(left, right, width),
    y: within(top, bottom, height),
  };
}

const read = new Map<string, Promise<null | string>>();

/**
 * The largest icon up to 128px a manifest names, from the extension's
 * folder `dir`, with the room around its artwork taken off; null for a
 * manifest that names none, or one whose file is outside the folder or
 * can't be read. Read once for each file, which a version never changes.
 */
export function readExtensionIcon(
  dir: string,
  icons: Record<string, string>,
): Promise<null | string> {
  const largest = Object.entries(icons)
    .toSorted(([a], [b]) => Number(a) - Number(b))
    .findLast(([size]) => Number(size) <= 128)?.[1];
  const file = largest && path.resolve(dir, `./${largest}`);
  if (!file || !file.startsWith(dir + path.sep)) {
    return Promise.resolve(null);
  }
  let icon = read.get(file);
  if (!icon) {
    icon = fs.readFile(file).then(
      (bytes) =>
        file.endsWith(".svg")
          ? `data:image/svg+xml;base64,${bytes.toString("base64")}`
          : `data:image/png;base64,${trimmed(bytes).toString("base64")}`,
      () => null,
    );
    read.set(file, icon);
  }
  return icon;
}

/** The most px a side of an icon kept in the synced list of extensions: a row's 40px at twice the density. */
const SMALL_ICON_PX = 80;

/** An icon small enough to keep in the workspace, as a data URL; null for one that can't be read as a picture. */
export function smallIcon(icon: null | string): null | string {
  const image = icon === null ? null : nativeImage.createFromDataURL(icon);
  if (!image || image.isEmpty()) {
    return null;
  }
  const { height, width } = image.getSize();
  return Math.max(height, width) <= SMALL_ICON_PX
    ? icon
    : image
        .resize({
          quality: "best",
          ...(width >= height
            ? { width: SMALL_ICON_PX }
            : { height: SMALL_ICON_PX }),
        })
        .toDataURL();
}

/** A PNG without the room around its artwork; the bytes as they are where they can't be read as a picture. */
function trimmed(png: Buffer): Buffer {
  const image = nativeImage.createFromBuffer(png);
  if (image.isEmpty()) {
    return png;
  }
  const { height, width } = image.getSize();
  const square = artworkSquare(image.toBitmap(), width, height);
  return square
    ? image
        .crop({
          height: square.size,
          width: square.size,
          x: square.x,
          y: square.y,
        })
        .toPNG()
    : png;
}
