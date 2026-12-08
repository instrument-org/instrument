/**
 * What the stand-in for an image that is not drawn says, shared by the
 * static renderer (`BlockedImage` in `components/markdown.tsx`) and the
 * Markdown editor's vanilla DOM (`markdown-editor/images.ts`), so the two
 * read the same.
 */

export const BLOCKED_IMAGE_CHIP_CLASS =
  "inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 align-middle text-xs text-muted-foreground";

/** The tooltip for a web image in a chat, which draws only allow-listed hosts. */
export const WEB_IMAGE_NOT_LOADED =
  "Images from the web don’t load automatically, to keep your files private.";

const DOWNLOADED_FILE_IMAGE_NOT_LOADED =
  "Images from the web don’t load in downloaded files.";

const INSECURE_IMAGE_NOT_LOADED =
  "Images from sites that aren’t secure don’t load.";

export const OPEN_IMAGE_IN_BROWSER = "Click to view the image in your browser.";

export const IMAGE_NOT_SHOWN = "This image can’t be shown here.";

export const IMAGE_NOT_LOADED = "This image couldn’t be loaded.";

/**
 * Why a web image in a file on this computer is not drawn: plain http never
 * is, and https is only in a file without the download mark
 * (`fileImageKinds`), so a refused https image is a downloaded file's.
 */
export function fileImageNotLoadedReason(src: string): string {
  return /^http:/i.test(src.trim())
    ? INSECURE_IMAGE_NOT_LOADED
    : DOWNLOADED_FILE_IMAGE_NOT_LOADED;
}

/** Whether a source is a web address, which a chip opens in the browser. */
export function isWebImageSource(src: string | undefined): src is string {
  return src !== undefined && /^https?:\/\//i.test(src.trim());
}

/**
 * What a chip prints beside its label: the host for a URL, the path itself
 * for a path. A source too long to read inline (a rejected `data:` URI,
 * mostly) prints nothing, and the label stands alone.
 */
export function imageSourceHint(src: string): string | undefined {
  try {
    return new URL(src).hostname || undefined;
  } catch {
    return src.length <= 96 ? src : undefined;
  }
}
