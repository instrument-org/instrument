import { segmentsOf } from "@/shared/window/host-path";
import { safe } from "@orpc/client";

import { mainClient } from "../rpc/main-client";
import { captureException } from "./capture-exception";

// The channel the person's viewers read a file on this computer through, by
// its real path. Its origin carries a per-launch token, resolved once at boot
// (see app.tsx) into this module so a URL derives synchronously from a host
// path anywhere: render, plain functions, event handlers.
let base: string | undefined;

/**
 * The channel's address for a file on this computer, naming no version of it:
 * for asking whether the file is there, or reading it once. A picture shown
 * from it would keep its first bytes after the file is written over
 * ({@link getComputerFileUrl}), unless something watches the file and loads
 * each version, as the Markdown editor does (`followPictureFile`).
 *
 * "" only in the window before {@link resolveComputerFileBase} completes, or
 * if it failed, which is already reported.
 */
export function getComputerFileAddress(hostPath: string): string {
  if (base === undefined) {
    return "";
  }
  // Per segment, so the separators survive and a `?` or `#` in a name does not
  // start the query or the fragment. A Windows path's separators are turned
  // into the URL's, and its drive letter becomes the first segment.
  return `${base}/${segmentsOf(hostPath).map(encodeURIComponent).join("/")}`;
}

/** The version of a file nothing writes over: a copy the app kept of one. */
export const KEPT_COPY = "kept";

/**
 * The channel URL to show a file on this computer from.
 *
 * `version` is the caller's claim about which bytes the reference is for: the
 * file's mtime, when the caller listed or watched the file, earns an immutable
 * response, and any other value is answered `no-store`. It is required, since
 * the query string is the only thing separating two references to one path, and
 * the renderer reuses a decoded image across elements by URL alone whatever
 * the response said, so a picture with none keeps its first bytes after the
 * file is written over. A caller that never learned an mtime names what its
 * reference is as of (the turn, the minute), or {@link KEPT_COPY}.
 *
 * "" where {@link getComputerFileAddress} is.
 */
export function getComputerFileUrl({
  hostPath,
  version,
}: {
  hostPath: string;
  version: number | string;
}): string {
  const url = getComputerFileAddress(hostPath);
  return url && `${url}?version=${encodeURIComponent(version)}`;
}

/** The version a channel URL names, or "" for one that names none. */
export function versionOfComputerFileUrl(url: string): string {
  return URL.parse(url)?.searchParams.get("version") ?? "";
}

/**
 * The file drawn small by the system, on the same channel: a picture, a PDF's
 * first page, a page's file as a page, a text file as its text. `size` is the
 * longer side in px; a 404 means there is no picture of it.
 *
 * `isListed` is for a file only named somewhere (a tab, a recent file), whose
 * folder the person has not opened: main then draws nothing macOS might ask
 * about, and answers with a picture it already kept or with none.
 */
export function getComputerThumbnailUrl({
  hostPath,
  isListed = false,
  size,
  theme,
  version,
}: {
  hostPath: string;
  isListed?: boolean;
  size: 64 | 512 | 1024;
  /** The app's theme, which a page, Markdown or code file is drawn in. */
  theme: "dark" | "light";
  /** Which bytes it is a picture of, as {@link getComputerFileUrl} has it. */
  version: number | string;
}): string {
  const url = getComputerFileUrl({ hostPath, version });
  if (!url) {
    return "";
  }
  return `${url}&thumbnail=${size}&theme=${theme}${isListed ? "&listed" : ""}`;
}

/**
 * A picture's channel URL as a PNG of its own size, for a format the window
 * can't draw (a HEIC photo, a TIFF); "" for a URL that is not the channel's.
 */
export function pngUrlOf(url: string): string {
  return hostPathOfComputerFileUrl(url) === undefined
    ? ""
    : `${url}${url.includes("?") ? "&" : "?"}as=png`;
}

/** The names of pictures the window never draws itself, whose own bytes are not worth trying. */
const NEVER_DRAWN = /\.(?:hei[cf]|tiff?)$/i;

/**
 * Whether to show a picture from {@link pngUrlOf} from the start. Any other
 * may still turn out to need it: an iPhone photo named `.jpg` can be a HEIC.
 */
export function isShownAsPng(filename: string) {
  return NEVER_DRAWN.test(filename);
}

/**
 * A web image a file names, fetched by main on the file's own channel URL
 * (`electron-main/lib/remote-images.ts`), which draws it only while the file
 * carries no download mark. `src` is the image's https URL as the file wrote
 * it.
 */
export function getRemoteImageUrl({
  hostPath,
  src,
}: {
  /** The file that names the image. */
  hostPath: string;
  src: string;
}): string {
  const url = getComputerFileAddress(hostPath);
  return url ? `${url}?remote-image=${encodeURIComponent(src)}` : "";
}

/**
 * A thumbnail URL from {@link getComputerThumbnailUrl} at another size, for
 * a place that draws the same picture smaller than it was asked for; any
 * other URL as it is.
 */
export function thumbnailUrlAtSize(url: string, size: 64 | 512 | 1024) {
  const parsed = URL.parse(url);
  if (!parsed?.searchParams.has("thumbnail")) {
    return url;
  }
  parsed.searchParams.set("thumbnail", String(size));
  return parsed.href;
}

/**
 * The host path a channel URL names, or nothing for a URL of any other
 * origin: the inverse of {@link getComputerFileUrl}, for a link a document
 * wrote relative to itself and resolved against the document's own URL. The
 * query is the version and not part of the path.
 */
export function hostPathOfComputerFileUrl(url: string): string | undefined {
  if (base === undefined || !url.startsWith(`${base}/`)) {
    return;
  }
  const rest = url.slice(base.length);
  const end = rest.search(/[?#]/);
  const encodedPath = end === -1 ? rest : rest.slice(0, end);
  try {
    const segments = encodedPath.split("/").map(decodeURIComponent);
    // A Windows path went in with its drive letter as the first segment and
    // no leading separator; a POSIX one with its root.
    return /^[a-z]:$/i.test(segments[1] ?? "")
      ? segments.slice(1).join("\\")
      : segments.join("/");
  } catch {
    return;
  }
}

export async function resolveComputerFileBase() {
  const [error, data] = await safe(mainClient.utils.computerFileBase.call());
  if (error) {
    captureException(
      new Error("Failed to resolve the computer file channel at boot", {
        cause: error,
      }),
    );
    return;
  }
  base = data;
}
