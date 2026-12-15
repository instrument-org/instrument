import { FFMPEG_PATH } from "@instrument-org/workspace/electron";
import { app, nativeImage, type NativeImage } from "electron";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { getFileType } from "@/shared/get-file-type";
import { createScopedLogger } from "./electron-logger";
import { isDataless } from "./dataless";
import { fileIcon } from "./mac-native";
import { pictureSize } from "./picture-size";
import { isInMacosAppContainer } from "@/shared/macos-guarded-folders";
import { renderedKindOf } from "@/shared/rendered-kinds";

const log = createScopedLogger("FileThumbnails");

/**
 * A file on this computer drawn small, the way the Finder draws it: the
 * system's own thumbnail (Quick Look on a Mac, the shell on Windows), which
 * reads a picture, a PDF's first page, a page's file as a page and a text
 * file as its text, each in its own shape and off the app's own processes.
 *
 * Kept on disk by the file's path, its mtime and the size asked for, so a
 * folder of pictures costs the system's work once and a read from disk on
 * every launch after it; a file written since is a new name and drawn again.
 * A file the system has no picture of is remembered as such the same way, so
 * a folder of them is not asked about on every visit. What is on disk is held
 * inside a count, a size and an age ({@link pruneThumbnails}), so the store
 * does not come to hold a picture of every version of every file the person
 * has ever looked at.
 *
 * Pages, Markdown, code, SVGs and spreadsheets are the exception: the app
 * draws those itself (`rendered-pictures.ts`), since the system runs no
 * page's scripts, has no picture of Markdown or code off a Mac, draws an SVG
 * sized in points cut short, and sets a sheet in Times cut mid-column. So is
 * a file of a type a viewer the person turned on opens (`viewers.ts`), which
 * that viewer draws, kept under the viewer's version as well. One drawing at
 * the largest size is kept, and the smaller sizes are scaled from it. A
 * file that viewer fails to draw has no picture where the viewer names an
 * icon, so it wears that icon as its type does, rather than the system's
 * picture of a file it can't read.
 *
 * Where the system draws nothing (Linux, or a picture it would not read), a
 * PNG or JPEG is scaled down here instead, which still spares the renderer
 * decoding a camera's full-size photo for a tile an inch across.
 *
 * A folder on a Mac is drawn as the Finder's icon for it, which is how an app
 * or another package the browser lists as one item shows as itself.
 *
 * Quick Look answers some videos with the stock icon for their type rather
 * than a frame, and says nothing of it. A frame is opaque and the icon is
 * not, so a video whose picture shows through gets a frame from the bundled
 * ffmpeg instead. It does the same with some large JPEGs, which are scaled
 * here instead, and with a broken picture, which has none.
 */

/** The sizes asked for, in px along the longer side: a row's, a tile's and a preview pane's. */
export const THUMBNAIL_SIZES = [64, 512, 1024] as const;
export type ThumbnailSize = (typeof THUMBNAIL_SIZES)[number];
/** The app's theme, which a page, Markdown or code file is drawn in; the system's pictures have none. */
export type ThumbnailTheme = "dark" | "light";

/**
 * Kinds that are pages, drawn in a page's shape so they sit in a grid as the
 * pages they are. A page's file is laid out by the system at the shape it is
 * asked for; text always comes back square, a white sheet with the text at
 * its top, and is carried on down in white to a page's length rather than
 * cut, which would lose the ends of its lines.
 */
const PAGE_SHAPED = /\.(?:csv|htm|html|json|markdown|md|rtf|txt)$/i;
/** A page's width over its height, as the renderer draws a page. */
const PAGE_ASPECT = 0.78;
/** Part of the key, so pictures drawn before a change to how they are drawn are drawn again. */
const DRAWING = "17";

/** How many are kept on disk; past it the least recently drawn go. */
const KEPT = 4000;
/** How much disk they are kept on; past it the least recently drawn go. */
const KEPT_BYTES = 256 * 1024 * 1024;
/** How long one is kept since it was drawn. */
const KEPT_MS = 60 * 24 * 60 * 60 * 1000;
/** How many are drawn at once: the system's generator runs out of process. */
const CONCURRENCY = 4;
/** Sharp enough that a page's small type reads as it does in a PNG. */
const JPEG_QUALITY = 90;

export interface Deps {
  dir: string;
  /** The ffmpeg a video's frame is taken with where the system has none. */
  ffmpeg?: string;
  /** How long ffmpeg has, where a test cannot wait for it. */
  frameTimeoutMs?: number;
  /** The viewer turned on for the file's type, if one is. */
  viewerFor?: (hostPath: string) => Promise<undefined | ViewerDrawing>;
}

/** A viewer as a thumbnail is drawn through it: its HTML, what names its version, and its icon, if any. */
interface ViewerDrawing {
  entry: string;
  icon?: string;
  id: string;
  version: number;
}

/** A picture encoded, and the format it is in, which is also its file's extension. */
interface Encoded {
  bytes: Buffer;
  format: "jpg" | "png";
}

/**
 * A thumbnail encoded. An incomplete one is a page photographed before it
 * finished loading, or a video's stock icon where taking its frame ran out of
 * time: shown, but kept nowhere, so the next ask draws it again.
 */
export interface Thumbnail extends Encoded {
  complete: boolean;
  /** Drawn by a viewer, which can be turned off or rewritten while the file stays as it is. */
  byViewer: boolean;
}

/** Where thumbnails are kept: beside the app's other caches of the person's files. */
export function fileThumbnailDeps(): Deps {
  return {
    dir: path.join(app.getPath("userData"), "file-thumbnails"),
    ffmpeg: FFMPEG_PATH,
    // Loaded with the first thumbnail, so the store behind it is not read
    // with this module.
    viewerFor: async (hostPath) =>
      (await import("./viewers")).enabledViewerFor(hostPath),
  };
}

const inFlight = new Map<string, Promise<null | Thumbnail>>();
let running = 0;
const waiting: (() => void)[] = [];
let written = 0;

/**
 * The file's thumbnail, or null where there is no picture of it. With
 * `keptOnly`, only one already kept (at this size or scaled from a larger
 * one) or being drawn: the file itself is `stat`-ed and never read.
 */
export async function fileThumbnail(
  hostPath: string,
  size: ThumbnailSize,
  deps: Deps,
  theme: ThumbnailTheme = "light",
  { keptOnly = false }: { keptOnly?: boolean } = {},
): Promise<null | Thumbnail> {
  // A picture is not worth macOS's dialog about other apps' data, which the
  // system's thumbnailer raises there and any other read of the file may.
  if (process.platform === "darwin" && isInMacosAppContainer(hostPath)) {
    return null;
  }
  const stats = await fs.stat(hostPath);
  const isFolder = stats.isDirectory();
  if (!stats.isFile() && !isFolder) {
    return null;
  }
  // A file a cloud service keeps by name only would be downloaded to draw it
  // (the whole of a video, for its frame), and a picture read on this
  // thread would hold it until then. None is drawn and nothing is kept, so
  // it is drawn once it is here.
  if (isDataless(hostPath)) {
    return null;
  }
  const viewer = isFolder ? undefined : await deps.viewerFor?.(hostPath);
  const byViewer = viewer !== undefined;
  const isRendered =
    !isFolder && (byViewer || renderedKindOf(hostPath) !== undefined);
  const keyAt = (at: ThumbnailSize) =>
    createHash("sha256")
      .update(
        `${hostPath}\0${stats.mtimeMs}\0${at}\0${DRAWING}${isRendered ? `\0${theme}` : ""}${viewerKey(viewer)}`,
      )
      .digest("hex");
  if (keptOnly) {
    return keptThumbnail(size, keyAt, deps, byViewer);
  }
  const key = keyAt(size);
  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }
  const request = (async () => {
    const none = path.join(deps.dir, `${key}.none`);
    const kept = await readKept(deps.dir, key);
    if (kept) {
      return { byViewer, complete: true, ...kept };
    }
    if (
      await fs.stat(none).then(
        () => true,
        () => false,
      )
    ) {
      return null;
    }
    const rendered = isRendered
      ? await renderedAt(hostPath, stats.mtimeMs, size, theme, deps, viewer)
      : null;
    if (rendered === null && viewer?.icon !== undefined) {
      return null;
    }
    const drawn =
      isFolder || rendered
        ? null
        : await withTurn(() =>
            draw(
              hostPath,
              PAGE_SHAPED.test(hostPath)
                ? { height: size, width: Math.round(size * PAGE_ASPECT) }
                : { height: size, width: size },
              deps,
            ),
          );
    const complete = (rendered ?? drawn)?.complete ?? true;
    const image = isFolder
      ? await withTurn(() => iconOf(hostPath, size))
      : (rendered?.image ?? pageShaped(hostPath, drawn?.image ?? null));
    await fs.mkdir(deps.dir, { recursive: true });
    if (!image || image.isEmpty()) {
      // A file macOS refuses the app has a picture once the person lets the
      // app in, which the marker would hide until the file next changed.
      if (!isFolder && (await isRefusedByMacos(hostPath))) {
        return null;
      }
      // A file the app draws itself that drew nothing this once (a load that
      // ran out of time on a busy machine, a file caught half written) is
      // asked again next time rather than marked as having no picture.
      if (isRendered) {
        return null;
      }
      await fs.writeFile(none, "");
      return null;
    }
    const encoded = encode(image);
    const drawnByViewer = byViewer && rendered !== null;
    if (!complete) {
      return { byViewer: drawnByViewer, complete, ...encoded };
    }
    await fs.writeFile(
      path.join(deps.dir, `${key}.${encoded.format}`),
      encoded.bytes,
    );
    written += 1;
    if (written % 200 === 1) {
      void pruneThumbnails(deps.dir);
    }
    return { byViewer: drawnByViewer, complete, ...encoded };
  })().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, request);
  return request;
}

/** A picture kept, or being drawn, at `size` or larger, at `size`; one scaled down is kept in turn. */
async function keptThumbnail(
  size: ThumbnailSize,
  keyAt: (size: ThumbnailSize) => string,
  deps: Deps,
  byViewer: boolean,
): Promise<null | Thumbnail> {
  for (const at of THUMBNAIL_SIZES) {
    if (at < size) {
      continue;
    }
    const key = keyAt(at);
    const kept =
      (await inFlight.get(key)?.catch(() => null)) ??
      (await readKept(deps.dir, key));
    if (!kept) {
      continue;
    }
    if (at === size) {
      return { byViewer, complete: true, ...kept };
    }
    const scaled = encode(
      scaledTo(size, nativeImage.createFromBuffer(kept.bytes)),
    );
    await fs.writeFile(
      path.join(deps.dir, `${keyAt(size)}.${scaled.format}`),
      scaled.bytes,
    );
    return { byViewer, complete: true, ...scaled };
  }
  return null;
}

/**
 * The picture as a JPEG where every pixel is opaque, and as a PNG where any
 * of it shows through. Both encode on the main thread, and a JPEG takes a
 * tenth to a fiftieth of a PNG's time there and comes out far smaller, which
 * is most of what a folder of thumbnails costs the app's own thread.
 */
function encode(image: NativeImage): Encoded {
  return isOpaque(image)
    ? { bytes: image.toJPEG(JPEG_QUALITY), format: "jpg" }
    : { bytes: image.toPNG(), format: "png" };
}

function isOpaque(image: NativeImage) {
  const bitmap = image.toBitmap();
  // Four bytes a pixel, alpha last whichever order the other three are in.
  for (let at = 3; at < bitmap.length; at += 4) {
    if (bitmap[at] !== 0xff) {
      return false;
    }
  }
  return true;
}

/** The picture kept on disk under `key`, in whichever format it was kept in. */
async function readKept(dir: string, key: string): Promise<Encoded | null> {
  for (const format of ["jpg", "png"] as const) {
    const bytes = await fs
      .readFile(path.join(dir, `${key}.${format}`))
      .catch(() => null);
    if (bytes) {
      return { bytes, format };
    }
  }
  return null;
}

/** Whether macOS's privacy controls keep the app from opening the file. */
async function isRefusedByMacos(hostPath: string): Promise<boolean> {
  if (process.platform !== "darwin") {
    return false;
  }
  return fs.open(hostPath, "r").then(
    async (handle) => {
      await handle.close();
      return false;
    },
    (error: unknown) =>
      error instanceof Error && "code" in error && error.code === "EPERM",
  );
}

const renderedInFlight = new Map<
  string,
  Promise<null | { complete: boolean; image: NativeImage }>
>();

async function draw(
  hostPath: string,
  box: { height: number; width: number },
  deps: Deps,
): Promise<null | { complete: boolean; image: NativeImage }> {
  const size = Math.max(box.height, box.width);
  if (process.platform === "darwin" || process.platform === "win32") {
    try {
      const drawn = await nativeImage.createThumbnailFromPath(hostPath, box);
      const isVideo =
        getFileType({ filename: path.basename(hostPath) }) === "video";
      if (isOpaque(drawn) || (isVideo && !deps.ffmpeg)) {
        return { complete: true, image: drawn };
      }
      if (isVideo && deps.ffmpeg) {
        // The system's stock icon for a video it drew no frame of. The frame
        // is taken at the screen's scale, as the system draws.
        const scale = Math.max(1, ...drawn.getScaleFactors());
        const frame = await videoFrame(
          hostPath,
          {
            height: Math.round(box.height * scale),
            width: Math.round(box.width * scale),
          },
          deps.ffmpeg,
          deps.frameTimeoutMs,
        );
        return frame === "timed-out"
          ? { complete: false, image: drawn }
          : { complete: true, image: frame ?? drawn };
      }
      // These can show through, so the stock icon is told by a file with no
      // picture's size in its head: broken, or no picture at all. Its type's
      // icon is drawn by the window instead.
      if (
        /\.(?:gif|png|webp)$/i.test(hostPath) &&
        (await pictureSize(hostPath)) === null
      ) {
        return null;
      }
      // A JPEG shows nothing through, so this is the system's stock icon for
      // one it drew no picture of (a large one, at the largest size); it is
      // scaled here instead.
      if (!/\.jpe?g$/i.test(hostPath)) {
        return { complete: true, image: drawn };
      }
    } catch {
      // No system picture of it; a PNG or JPEG can still be scaled here.
    }
  }
  if (!/\.(?:jpe?g|png)$/i.test(hostPath)) {
    return null;
  }
  // oxlint-disable-next-line studio/no-sync-content-read -- a picture fileThumbnail found here, contents and all (`isDataless`)
  const image = nativeImage.createFromPath(hostPath);
  if (image.isEmpty()) {
    return null;
  }
  const { height, width } = image.getSize();
  const scale = Math.min(1, size / Math.max(width, height));
  return {
    complete: true,
    image: image.resize({
      height: Math.max(1, Math.round(height * scale)),
      quality: "good",
      width: Math.max(1, Math.round(width * scale)),
    }),
  };
}

/** How long ffmpeg has to take a video's frame. */
const FRAME_TIMEOUT_MS = 20_000;

/**
 * A frame of the video inside `box` px, never larger than the video: a
 * second in, past a recording's first blank frame, or the first frame of a
 * video shorter than that. Null where ffmpeg takes none, and `timed-out`
 * where it was stopped before it could say, which tells nothing of the video.
 */
async function videoFrame(
  hostPath: string,
  box: { height: number; width: number },
  ffmpeg: string,
  timeoutMs = FRAME_TIMEOUT_MS,
): Promise<"timed-out" | NativeImage | null> {
  for (const seconds of ["1", "0"]) {
    const png = await new Promise<"timed-out" | Buffer | null>((resolve) => {
      execFile(
        ffmpeg,
        [
          "-nostdin",
          "-v",
          "error",
          "-ss",
          seconds,
          "-i",
          hostPath,
          "-frames:v",
          "1",
          "-vf",
          `scale='min(iw,${box.width})':'min(ih,${box.height})':force_original_aspect_ratio=decrease`,
          "-f",
          "image2pipe",
          "-c:v",
          "png",
          "-",
        ],
        {
          encoding: "buffer",
          killSignal: "SIGKILL",
          maxBuffer: 64 * 1024 * 1024,
          timeout: timeoutMs,
          windowsHide: true,
        },
        (error, stdout) => {
          // `killed` is also set on output past `maxBuffer`, which has a code.
          if (error?.killed && typeof error.code !== "string") {
            resolve("timed-out");
            return;
          }
          resolve(error || stdout.length === 0 ? null : stdout);
        },
      );
    });
    if (png === "timed-out") {
      log.warn(`No frame of a video within ${timeoutMs} ms`);
      return png;
    }
    const image = png && nativeImage.createFromBuffer(png);
    if (image && !image.isEmpty()) {
      return image;
    }
  }
  log.warn("No frame of a video the system drew no picture of");
  return null;
}

/** The Finder's icon for a folder, `size` px square; nothing off a Mac. */
async function iconOf(
  hostPath: string,
  size: number,
): Promise<NativeImage | null> {
  if (process.platform !== "darwin") {
    return null;
  }
  const png = await fileIcon(hostPath, size).catch(() => null);
  return png ? nativeImage.createFromBuffer(png) : null;
}

/**
 * A page's picture that came back in some other shape, brought to a page's.
 * The size an image reports is the box it was asked for, not what the system
 * drew in it, so the picture is read back from its own pixels first. Text is
 * carried on down in white; a page's file drawn wider than a page (one with
 * too little in it to fill one) is cut to a page from the left.
 */
function pageShaped(hostPath: string, image: NativeImage | null) {
  if (!image || image.isEmpty() || !PAGE_SHAPED.test(hostPath)) {
    return image;
  }
  const drawn = nativeImage.createFromBuffer(image.toPNG());
  const { height, width } = drawn.getSize();
  const pageHeight = Math.round(width / PAGE_ASPECT);
  if (height >= pageHeight - 1) {
    return drawn;
  }
  if (/\.html?$/i.test(hostPath)) {
    return drawn.crop({
      height,
      width: Math.round(height * PAGE_ASPECT),
      x: 0,
      y: 0,
    });
  }
  // BGRA rows, so white is every byte full; the picture is laid over the top.
  const page = Buffer.alloc(width * pageHeight * 4, 0xff);
  drawn.toBitmap().copy(page);
  return nativeImage.createFromBitmap(page, { height: pageHeight, width });
}

/** What a thumbnail has to be inside to be kept. */
export interface Keep {
  bytes: number;
  count: number;
  ms: number;
}

const KEEP: Keep = { bytes: KEPT_BYTES, count: KEPT, ms: KEPT_MS };

/**
 * Lets go of the ones drawn longest ago: any drawn more than `ms` ago, and
 * then the oldest left while there are more than `count` of them or they
 * come to more than `bytes` on disk.
 *
 * A count on its own is the wrong measure for a store whose entries run from
 * an empty marker to a megabyte of drawn page, so a thousand photographs
 * costs what a thousand markers does. And a file written since is a new name
 * rather than a new picture, so without an age the pictures of every version
 * of a file anyone has ever looked at stay until the count lets them go. One
 * is a few hundred milliseconds of the system's work to draw again, which is
 * worth less than two months of disk.
 */
export async function pruneThumbnails(dir: string, keep: Keep = KEEP) {
  try {
    const now = Date.now();
    const aged = await Promise.all(
      (await fs.readdir(dir)).map(async (name) => {
        const stats = await fs.stat(path.join(dir, name)).catch(() => null);
        return { at: stats?.mtimeMs ?? 0, bytes: stats?.size ?? 0, name };
      }),
    );
    aged.sort((left, right) => left.at - right.at);
    let count = aged.length;
    let bytes = aged.reduce((total, each) => total + each.bytes, 0);
    const gone: string[] = [];
    for (const each of aged) {
      if (
        now - each.at <= keep.ms &&
        count <= keep.count &&
        bytes <= keep.bytes
      ) {
        break;
      }
      gone.push(each.name);
      count -= 1;
      bytes -= each.bytes;
    }
    await Promise.all(
      gone.map((name) => fs.rm(path.join(dir, name), { force: true })),
    );
  } catch (error) {
    // A folder nothing has drawn into yet has nothing to prune.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      log.warn(`Could not prune ${dir}: ${String(error)}`);
    }
  }
}

/**
 * The file as the app draws it, scaled to `size` along its longer side from
 * the one drawing kept at the largest size; null when it could not be drawn,
 * which leaves it to the system. A page photographed before it finished
 * loading comes back marked incomplete and is not kept, so the next ask draws
 * it again.
 */
async function renderedAt(
  hostPath: string,
  modifiedAt: number,
  size: ThumbnailSize,
  theme: ThumbnailTheme,
  deps: Deps,
  viewer: undefined | ViewerDrawing,
): Promise<null | { complete: boolean; image: NativeImage }> {
  const key = createHash("sha256")
    .update(
      `${hostPath}\0${modifiedAt}\0rendered\0${theme}\0${DRAWING}${viewerKey(viewer)}`,
    )
    .digest("hex");
  let pending = renderedInFlight.get(key);
  if (!pending) {
    pending = (async () => {
      const kept = await readKept(deps.dir, key);
      if (kept) {
        return {
          complete: true,
          image: nativeImage.createFromBuffer(kept.bytes),
        };
      }
      try {
        // Loaded with the first picture: it carries the syntax highlighter.
        const { renderPicture, renderViewerPicture } =
          await import("./rendered-pictures");
        const { complete, image } = viewer
          ? await renderViewerPicture(hostPath, viewer.entry, theme)
          : await renderPicture(hostPath, theme);
        if (complete) {
          const encoded = encode(image);
          await fs.mkdir(deps.dir, { recursive: true });
          await fs.writeFile(
            path.join(deps.dir, `${key}.${encoded.format}`),
            encoded.bytes,
          );
        }
        return { complete, image };
      } catch {
        return null;
      }
    })().finally(() => {
      renderedInFlight.delete(key);
    });
    renderedInFlight.set(key, pending);
  }
  const drawn = await pending;
  if (!drawn || drawn.image.isEmpty()) {
    return null;
  }
  return { complete: drawn.complete, image: scaledTo(size, drawn.image) };
}

/** The picture no longer than `size` along its longer side. */
function scaledTo(size: ThumbnailSize, image: NativeImage): NativeImage {
  const { height, width } = image.getSize();
  const longer = Math.max(height, width);
  return longer <= size
    ? image
    : image.resize({
        height: Math.max(1, Math.round((height * size) / longer)),
        quality: "good",
        width: Math.max(1, Math.round((width * size) / longer)),
      });
}

/** Part of a key, so a picture a viewer drew is drawn again when the viewer is rewritten. */
function viewerKey(viewer: undefined | ViewerDrawing) {
  return viewer ? `\0viewer\0${viewer.id}\0${viewer.version}` : "";
}

async function withTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= CONCURRENCY) {
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
  }
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    // Newest first: a folder scrolled through asks for every row it settles
    // on, and the rows it stops on, asked for last, are the ones on screen.
    waiting.pop()?.();
  }
}
