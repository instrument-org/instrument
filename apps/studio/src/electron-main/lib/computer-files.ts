import { APP_PROTOCOL, isWindowsPath } from "@instrument-org/shared";
import {
  readRefusalOf,
  resolveThroughAliases,
  serveStaticFile,
} from "@instrument-org/workspace/files";
import { type Context, Hono } from "hono";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { COMPUTER_FILE_REFUSAL_HEADER } from "@/shared/computer-file-refusal";
import { CLOUD_SERVICE_HEADER, ICLOUD_FILE_HEADER } from "@/shared/icloud-file";
import { PICTURE_SIZE_HEADER } from "@/shared/picture-size-header";

import { downloadFromCloud, downloadToRead } from "./cloud-download";
import { isDatalessAsync } from "./dataless";
import { iCloudFileState } from "./icloud-file";
import { listedThumbnail } from "./listed-thumbnail";
import { resolveAlias } from "./mac-native";
import { pictureSize } from "./picture-size";
import { remoteImageResponse } from "./remote-images";
import {
  isRecordByName,
  isRefusedByName,
  isRefusedFile,
} from "./refused-files";
import {
  fileThumbnail,
  fileThumbnailDeps,
  type Thumbnail,
  THUMBNAIL_SIZES,
} from "./file-thumbnails";
import { storyboardSheet, videoStoryboardDeps } from "./video-storyboard";

/**
 * The channel the person's own viewers read a file on this computer through:
 * `instrument://computer-<token>/<host path>`, served as the app's user, so
 * whatever the file browser could list, a viewer can show.
 *
 * The path is the file's real path, not a path in an agent's sandbox, and
 * nothing here consults any agent's mounts. What keeps it the person's alone
 * is where it is reachable from and what it demands:
 *
 * - The scheme is registered on the default session, which is the app's own
 *   windows. Every browser guest runs in a partition of its own where the
 *   scheme does not exist, so a page the agent visits cannot name a host path
 *   at all, and no other process on the machine can speak the scheme.
 * - The host carries a token minted once per launch. An allow-list of origins
 *   could not tell the app from content it did not write: a sandboxed frame's
 *   origin is opaque, and an origin says where a frame came from rather than
 *   who wrote it. The token can: the renderer learns it over the RPC bridge,
 *   which only the top frame can open, and it is the renderer's own code
 *   that builds every URL on this host. Nothing the agent wrote is
 *   ever loaded from this channel as a document, since a document can read
 *   its own location: a page's file is shown in a browser guest at its
 *   `file://` address instead. The check is unconditional so development
 *   exercises the same path the packaged build does.
 * - A workspace's records are refused under a `.instrument` segment
 *   anywhere but in the folders there that hold the person's own files (what
 *   they attached to a chat, their drafts), the way every other road to a
 *   file refuses them, and so is the machine folder but the workspaces kept
 *   in it (`refused-files.ts`), since its keys and browser profiles carry no
 *   such segment. Only GET and HEAD are answered. A Finder alias on the path
 *   is followed, as a symbolic link is, and where either leads is held to
 *   the same refusal.
 */
const HOST_PREFIX = "computer-";

const token = randomBytes(16).toString("hex");

/** Blocks `.`/`..` segments and doubled separators where `/` alone separates. */
const UNSAFE_POSIX_PATH_REGEX = /(?:^|\/)\.{1,2}(?:$|\/)|\/{2,}/;

/**
 * Blocks the same where a backslash separates too, and any backslash at all:
 * the renderer spells a Windows path with the URL's own separators.
 */
const UNSAFE_WINDOWS_PATH_REGEX = /(?:^|[/\\])\.{1,2}(?:$|[/\\])|[/\\]{2,}|\\/;

const IMMUTABLE_CACHE_SECONDS = 365 * 24 * 60 * 60;

/** The origin the renderer builds file URLs on; the token is the whole secret. */
export function computerFileBase() {
  return `${APP_PROTOCOL}://${HOST_PREFIX}${token}`;
}

/**
 * The host path a channel URL names, or nothing when the URL is not one this
 * launch answers: a wrong token, a path that is not absolute, a traversal, or
 * a workspace's records.
 *
 * The path travels percent-encoded per segment and is decoded once here. A
 * Windows path keeps its drive letter as the first segment (`/C:/Users/...`),
 * so the leading slash the URL form needs is dropped in front of one.
 */
export function hostPathOfComputerFileUrl(
  url: URL,
  expectedToken = token,
  hostPaths: typeof path = path,
): string | undefined {
  if (url.hostname !== `${HOST_PREFIX}${expectedToken}`) {
    return;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return;
  }
  return hostPathOfUrlPath(decoded, hostPaths);
}

/**
 * The host path a URL's decoded path names, by the same rules as the
 * channel's: absolute, with no traversal, no doubled separator (which is how
 * a network share is spelled) and, wherever a backslash separates, no
 * backslash, and none of a workspace's records. `/C:/Users/...` is a Windows
 * path, its leading slash the URL form's.
 */
export function hostPathOfUrlPath(
  decoded: string,
  hostPaths: typeof path = path,
): string | undefined {
  const hostPath = /^\/[A-Z]:\//i.test(decoded) ? decoded.slice(1) : decoded;
  // A backslash separates names in a Windows path, and in every path on
  // Windows. Anywhere else it is a character a name can hold, and the system
  // reads `..\` as a name of three characters rather than a step up.
  const unsafe =
    hostPaths.sep === "\\" || isWindowsPath(hostPath)
      ? UNSAFE_WINDOWS_PATH_REGEX
      : UNSAFE_POSIX_PATH_REGEX;
  if (unsafe.test(decoded)) {
    return;
  }
  if (isRecordByName(hostPath)) {
    return;
  }
  if (!hostPaths.isAbsolute(hostPath)) {
    return;
  }
  return hostPaths.resolve(hostPath);
}

/** Whether a request on the app scheme is for this channel, whatever its token. */
export function isComputerFileHost(hostname: string) {
  return hostname.startsWith(HOST_PREFIX);
}

function thumbnailSizeOf(asked: string | undefined) {
  return THUMBNAIL_SIZES.find((entry) => String(entry) === asked);
}

/** `&theme=dark`: the app's theme, which a page or a document is drawn in. */
function themeOf(asked: string | undefined) {
  return asked === "dark" ? "dark" : "light";
}

/**
 * A thumbnail, drawn from the file as it is now, so only a caller naming the
 * mtime it listed is told to keep it. A page photographed before it finished
 * loading is kept by nobody, so the next ask draws it again.
 */
function thumbnailResponse(
  c: Context,
  drawn: Thumbnail,
  modifiedAt: number | undefined,
) {
  const versionMatches =
    modifiedAt !== undefined && c.req.query("version") === String(modifiedAt);
  c.header(
    "Cache-Control",
    !drawn.complete
      ? "no-store"
      : versionMatches
        ? `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`
        : "no-cache",
  );
  c.header("Content-Type", drawn.format === "jpg" ? "image/jpeg" : "image/png");
  return c.body(new Uint8Array(drawn.bytes));
}

/**
 * How long a HEAD keeps a file in line to download. Whoever still shows the
 * file asks again sooner (`ICLOUD_RECHECK_MS`, every 3 seconds), so one
 * scrolled past or closed gives up its place.
 */
const WANTED_AFTER_HEAD_MS = 7000;

const app = new Hono();

app.all("/*", async (c) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    return c.notFound();
  }
  const asked = hostPathOfComputerFileUrl(new URL(c.req.url));
  if (asked === undefined) {
    return c.notFound();
  }
  // `?thumbnail=64&listed`: a picture for a file a tab or a list names, whose
  // folder nobody has opened. Answered before anything below touches the
  // file, since following an alias or reading it may put macOS's folder
  // prompt up (`listed-thumbnail.ts`).
  if (c.req.query("listed") !== undefined) {
    const size = thumbnailSizeOf(c.req.query("thumbnail"));
    const listed =
      size === undefined
        ? null
        : await listedThumbnail(asked, size, themeOf(c.req.query("theme")));
    return listed
      ? thumbnailResponse(c, listed.drawn, listed.modifiedAt)
      : c.notFound();
  }
  const hostPath = await resolveThroughAliases(asked, resolveAlias);
  // The renderer's own origin is never this scheme, so every read is
  // cross-origin and `fetch()` needs the grant; the token is what gates the
  // channel, not the origin. The two range headers are what a partial reader
  // needs to see to know slices are answered and how long the whole is.
  c.header("Access-Control-Allow-Origin", "*");
  c.header(
    "Access-Control-Expose-Headers",
    `Accept-Ranges, Content-Range, ${COMPUTER_FILE_REFUSAL_HEADER}, ${ICLOUD_FILE_HEADER}, ${CLOUD_SERVICE_HEADER}, ${PICTURE_SIZE_HEADER}`,
  );
  // Forbidden rather than not found, and readable by the renderer, so the
  // file tab that asked can say the file is kept closed rather than gone.
  if (isRefusedByName(asked) || (await isRefusedFile(hostPath))) {
    return c.body(null, 403);
  }
  // `?remote-image=<url>`: a web image the file names, fetched here for a
  // file without the download mark and refused for one with it
  // (`remote-images.ts`).
  const remoteImage = c.req.query("remote-image");
  if (remoteImage !== undefined) {
    if (c.req.method !== "GET") {
      return c.notFound();
    }
    return remoteImageResponse(hostPath, remoteImage);
  }
  // `?storyboard`: a video's storyboard sheet, once the player has had one
  // made (`video-storyboard.ts`); a 404 where none has been. Kept for good
  // only by a caller naming the mtime it was made from.
  if (c.req.query("storyboard") !== undefined) {
    const sheet = await storyboardSheet(hostPath, videoStoryboardDeps()).catch(
      () => null,
    );
    if (!sheet) {
      return c.notFound();
    }
    c.header(
      "Cache-Control",
      c.req.query("version") === String(sheet.modifiedAt)
        ? `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`
        : "no-cache",
    );
    c.header("Content-Type", "image/jpeg");
    return c.body(new Uint8Array(sheet.bytes));
  }
  // `?thumbnail=<px>`: the file drawn small rather than the file itself (see
  // `file-thumbnails.ts`), for a grid or a row that would otherwise decode
  // the whole file to show an inch of it. A 404 is the system having no
  // picture of it, which the renderer answers with the file's type icon.
  const thumbnail = c.req.query("thumbnail");
  if (thumbnail !== undefined) {
    const size = thumbnailSizeOf(thumbnail);
    if (size === undefined) {
      return c.notFound();
    }
    const drawn = await fileThumbnail(
      hostPath,
      size,
      fileThumbnailDeps(),
      themeOf(c.req.query("theme")),
    ).catch(() => null);
    if (!drawn) {
      return c.notFound();
    }
    const stats = await fs.stat(hostPath).catch(() => null);
    return thumbnailResponse(c, drawn, stats?.mtimeMs);
  }
  // A folder is there but is not a file this serves. A 404 would tell a file
  // card or a path chip it is gone, so it gets a 409 of its own.
  const found = await fs.stat(hostPath).catch(() => null);
  if (found?.isDirectory() === true) {
    return c.body(null, 409);
  }
  // A file's stat answers where opening it is refused (macOS in a folder it
  // refuses the app, any system for a file the account can't read), so the
  // refusal only shows when the file is opened, which would be partway
  // through a 200. Opened first, it is a 403 that says whose refusal it is.
  const refused = await fs.open(hostPath, "r").then(
    async (handle) => {
      await handle.close();
      return undefined;
    },
    (error: unknown) => readRefusalOf(error),
  );
  if (refused !== undefined) {
    c.header(COMPUTER_FILE_REFUSAL_HEADER, refused);
    return c.body(null, 403);
  }
  // A HEAD asks whether the file is there before its card draws it, which
  // is when a picture's size lets the card take its shape at once. A file
  // a cloud service keeps by name only is said to be downloading, and its
  // download started, rather than its head read, which would wait on it.
  const cloud =
    c.req.method === "HEAD" ? await iCloudFileState(hostPath) : undefined;
  if (cloud !== undefined) {
    c.header(ICLOUD_FILE_HEADER, cloud.state);
    c.header(CLOUD_SERVICE_HEADER, cloud.service);
    if (cloud.state === "downloading") {
      void downloadFromCloud(
        hostPath,
        AbortSignal.timeout(WANTED_AFTER_HEAD_MS),
      );
    }
  } else if (c.req.method === "HEAD" && !(await isDatalessAsync(hostPath))) {
    // A file kept by name only too large to download before it is opened
    // (`CLOUD_DOWNLOAD_MAX_BYTES`) has its head left unread, which would
    // wait on the download.
    const size = await pictureSize(hostPath);
    if (size) {
      c.header(PICTURE_SIZE_HEADER, `${size.width}x${size.height}`);
    }
  }
  // A GET of a file kept by name only is answered once the file has had its
  // turn to download, so whoever asked for it needs no asking again, and a
  // page of them leaves the threads other files are read on free. One that
  // can't be downloaded now is a 503 that says where it stands.
  if (c.req.method === "GET") {
    try {
      await downloadToRead(hostPath, c.req.raw.signal);
    } catch {
      const state = await iCloudFileState(hostPath);
      if (state !== undefined) {
        c.header(ICLOUD_FILE_HEADER, state.state);
        c.header(CLOUD_SERVICE_HEADER, state.service);
      }
      c.header("Cache-Control", "no-store");
      return c.body(null, 503);
    }
  }
  // `?as=png`: a picture in a format Chromium does not draw (a HEIC photo, a
  // TIFF), as a PNG of its own size.
  if (c.req.query("as") === "png") {
    const { pictureAsPng } = await import("@instrument-org/workspace/pictures");
    const picture = await pictureAsPng(hostPath, { signal: c.req.raw.signal });
    if (picture.state !== "read") {
      c.header("Cache-Control", "no-store");
      return c.body(null, picture.state === "unreadable" ? 415 : 503);
    }
    c.header(
      "Cache-Control",
      c.req.query("version") === String(found?.mtimeMs)
        ? `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`
        : "no-store",
    );
    c.header("Content-Type", "image/png");
    return c.body(new Uint8Array(picture.png));
  }
  const result = await serveStaticFile(c, {
    filePath: hostPath,
    onFound: ({ stats }) => {
      // A caller that learned the file's mtime and names it earns an immutable
      // answer; any other claim is unrecognized and not kept. Nor is an
      // answer saying the file is still downloading.
      const versionMatches =
        cloud === undefined && c.req.query("version") === String(stats.mtimeMs);
      c.header(
        "Cache-Control",
        versionMatches
          ? `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`
          : "no-store",
      );
    },
  });
  if (result) {
    return result;
  }
  // A file a cloud service syncs that isn't here yet may still be on its
  // way, which the 404 says so the card asking keeps looking.
  const waiting = cloud ?? (await iCloudFileState(hostPath));
  if (waiting !== undefined) {
    c.header(ICLOUD_FILE_HEADER, waiting.state);
    c.header(CLOUD_SERVICE_HEADER, waiting.service);
  }
  return c.body(null, 404);
});

/** Answers one request, whose signal says whoever asked has gone. */
export function handleComputerFileRequest(request: Request) {
  return app.fetch(request);
}
