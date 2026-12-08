/**
 * The header a HEAD from the computer file channel carries for a picture
 * whose size its first bytes say, as `<width>x<height>` turned the way the
 * picture is shown, so a card lays the picture out before any of it arrives.
 */
export const PICTURE_SIZE_HEADER = "X-Picture-Size";

/** The size `PICTURE_SIZE_HEADER` says, or undefined where it says none. */
export function readPictureSizeHeader(
  value: null | string,
): undefined | { height: number; width: number } {
  const match = value?.match(/^(\d+)x(\d+)$/);
  if (!match) {
    return undefined;
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { height, width } : undefined;
}
