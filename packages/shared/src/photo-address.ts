import { APP_NAME_SLUG } from "./constants";

/**
 * How a reply's picture names a photo in the person's Photos library: by its
 * PhotoKit id, which is that library's on this Mac alone. It is an address
 * only the app's own Markdown reads; nothing answers it, a page's request
 * included.
 */
const PHOTO_ADDRESS = new RegExp(
  String.raw`^${APP_NAME_SLUG}://photo/([\w-]+/L0/\d+)$`,
  "i",
);

/** The photo a picture's source names, or undefined for any other source. */
export function photoIdOf(src: string | undefined): string | undefined {
  return src === undefined ? undefined : PHOTO_ADDRESS.exec(src.trim())?.[1];
}
