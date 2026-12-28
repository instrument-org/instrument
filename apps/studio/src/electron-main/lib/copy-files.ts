import { getFileType } from "@/shared/get-file-type";
import { clipboard, ClipboardItem } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { isDatalessAsync } from "./dataless";
import { createScopedLogger } from "./electron-logger";

const log = createScopedLogger("CopyFiles");

/**
 * A clipboard format by the name the system itself gives it, which Electron
 * reaches through a type of its own.
 */
const osClipboardFormat = (name: string) =>
  `electron application/osclipboard;format="${name}"`;

/** The Mac's list of paths: every file manager pastes one file for each. */
const MAC_FILENAMES = osClipboardFormat("NSFilenamesPboardType");

/** What GNOME's Files and the file managers following it paste from. */
const GNOME_COPIED_FILES = osClipboardFormat("x-special/gnome-copied-files");

/**
 * Names one copy, for the app alone: `copy:<id>` or `cut:<id>`. Whatever is
 * copied next, here or in any other app, replaces it with the rest of the
 * clipboard, so finding it is knowing nothing was.
 */
const COPY_MARK = osClipboardFormat("work.instrument.copy");

/**
 * A PNG's own bytes. On Windows Electron makes the bitmap other apps paste
 * from the decoded picture; on a Mac they are written as they are, which
 * keeps their color profile and spares main the decoding.
 */
const PNG_FORMAT =
  process.platform === "darwin" ? osClipboardFormat("public.png") : "image/png";

/** Past a phone's 48-megapixel photo, a picture is copied as its file alone. */
const MAX_COPIED_PIXELS = 50_000_000;

/** The reading of a picture's pixels under way, which the next copy ends. */
let reading: AbortController | undefined;

/**
 * Puts files and folders on the clipboard as themselves, the way the file
 * manager's Copy does, with their names as text for a text field to paste.
 * A picture that does not move goes with its pixels too, for an app that
 * takes a picture and no file; they take a moment to read, so the file is
 * there first and the pixels join it, unless something else has been copied.
 * Not on Linux, where GNOME's Files pastes the pixels as a new PNG over the
 * file whenever both are there.
 * Resolves once the file is there; `pixels` settles once theirs have joined it
 * or will not.
 */
export async function copyFilesToClipboard(
  paths: string[],
  { isCut = false }: { isCut?: boolean } = {},
) {
  reading?.abort();
  const mark = `${isCut ? "cut" : "copy"}:${randomUUID()}`;
  const formats = { ...fileFormats(paths), [COPY_MARK]: mark };
  await clipboard.write([new ClipboardItem(formats)]);
  const [only] = paths;
  if (
    isCut ||
    only === undefined ||
    paths.length > 1 ||
    process.platform === "linux"
  ) {
    return { pixels: Promise.resolve() };
  }
  const { signal } = (reading = new AbortController());
  const pixels = addPixels({ file: only, formats, mark, signal }).catch(
    (error: unknown) => {
      log.warn("Could not add a copied picture's pixels", error);
    },
  );
  return { pixels };
}

/** Whether what a Cut put on the clipboard is still what is there. */
export async function isCutOnClipboard() {
  return (await clipboardMark())?.startsWith("cut:") === true;
}

async function addPixels({
  file,
  formats,
  mark,
  signal,
}: {
  file: string;
  formats: Record<string, string>;
  mark: string;
  signal: AbortSignal;
}) {
  // Pixels are not worth downloading a file for: one a cloud service keeps
  // by name only downloads when it is pasted. Asked before the file is opened,
  // since reading any of it downloads it all.
  if ((await isDatalessAsync(file)) || !(await isStillPicture(file))) {
    return;
  }
  const { pictureAsPng } = await import("@instrument-org/workspace/pictures");
  const picture = await pictureAsPng(file, {
    maxPixels: MAX_COPIED_PIXELS,
    signal,
  });
  if (picture.state !== "read") {
    return;
  }
  const item = new ClipboardItem({
    ...formats,
    [PNG_FORMAT]: new Blob([new Uint8Array(picture.png)]),
  });
  if ((await clipboardMark()) === mark && !signal.aborted) {
    await clipboard.write([item]);
  }
}

async function clipboardMark() {
  const [item] = await clipboard.read();
  if (!item?.types.includes(COPY_MARK)) {
    return undefined;
  }
  const mark = await item.getType(COPY_MARK);
  return mark instanceof Blob ? mark.text() : undefined;
}

/**
 * Whether a file is a picture whose pixels are all of it: not a GIF or
 * another that moves, which an app taking the pixels would paste as its first
 * frame, and not an SVG.
 */
async function isStillPicture(file: string) {
  if (
    getFileType({ filename: path.basename(file) }) !== "image" ||
    /\.(?:gif|svg)$/i.test(file)
  ) {
    return false;
  }
  const handle = await fs.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(
      Buffer.alloc(4096),
      0,
      4096,
      0,
    );
    const head = buffer.toString("latin1", 0, bytesRead);
    const moves =
      head.startsWith("GIF8") ||
      // An extended WebP's flags, one of which says it is animated.
      (head.startsWith("RIFF") &&
        head.startsWith("WEBPVP8X", 8) &&
        ((buffer[20] ?? 0) & 0x02) !== 0) ||
      // The chunk that says how many frames a PNG has, before its pixels.
      (head.startsWith("\x89PNG") &&
        head.includes("acTL") &&
        !/IDAT[^]*acTL/.test(head)) ||
      head.startsWith("ftypavis", 4);
    return !moves;
  } finally {
    await handle.close();
  }
}

function fileFormats(paths: string[]): Record<string, string> {
  const uris = paths.map((at) => pathToFileURL(at).href);
  // Their names, one to a line, as the Finder's Copy leaves them.
  const names = paths.map((at) => path.basename(at)).join("\n");
  if (process.platform === "darwin") {
    // The list of paths alone: the system turns it into a file URL apiece,
    // which is what the Finder and every other app read, and a URI list
    // beside it would be turned into a second set.
    const list = paths.map((at) => `<string>${escapeXml(at)}</string>`);
    return {
      [MAC_FILENAMES]: `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><array>${list.join("")}</array></plist>`,
      "text/plain": names,
    };
  }
  return {
    "text/plain": names,
    "text/uri-list": uris.join("\r\n"),
    ...(process.platform === "linux"
      ? { [GNOME_COPIED_FILES]: ["copy", ...uris].join("\n") }
      : {}),
  };
}

function escapeXml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
