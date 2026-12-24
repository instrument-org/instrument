import { execa } from "execa";
import { z } from "zod";

import { FFPROBE_PATH } from "./ffmpeg";

// A PDF's header is allowed to sit behind a little leading junk, so readers
// scan the start of the file rather than insisting on offset zero.
const PDF_HEADER_SEARCH_BYTES = 1024;
// The cross-reference table is found by reading backwards from the end, which
// makes the end marker the first thing an interrupted download loses.
const PDF_TRAILER_SEARCH_BYTES = 4096;
// Where the end marker is looked for in a file whose parts cannot be walked:
// enough to clear a little padding, and far too short for a marker in the middle
// of a truncated file to be mistaken for the one at the end.
const IMAGE_TRAILER_SEARCH_BYTES = 64;

const probeOutputSchema = z.object({
  format: z.object({ format_name: z.string() }).optional(),
});

/**
 * Whether ffprobe can make sense of an audio or video file.
 *
 * Same trade as `measureImage` makes for images. A provider asked to decode a
 * truncated video rejects the whole request, the tool result holding those
 * bytes is already on disk, and every later turn replays it -- so the read is
 * refused here, where it costs one tool call instead of the conversation.
 *
 * Probes the path rather than the bytes on stdin: a container that keeps its
 * index at the end of the file needs to seek, and a pipe cannot.
 */
export async function canDecodeMedia({
  absolutePath,
  signal,
}: {
  absolutePath: string;
  signal?: AbortSignal;
}) {
  const result = await execa(
    FFPROBE_PATH,
    [
      "-v",
      "error",
      "-show_entries",
      "format=format_name",
      "-of",
      "json",
      absolutePath,
    ],
    { cancelSignal: signal, reject: false },
  );

  // No exit code means the probe never reached one, so it holds no opinion:
  // ffprobe failed to spawn, or the caller's signal cut it short. Refusing
  // every audio and video read on that basis would trade a rare bad file for a
  // tool that never works, so the file gets the benefit of the doubt and the
  // provider decides.
  if (result.exitCode === undefined) {
    return true;
  }
  if (result.exitCode !== 0) {
    return false;
  }

  const parsed = probeOutputSchema.safeParse(parseJson(result.stdout));
  return parsed.success && (parsed.data.format?.format_name ?? "") !== "";
}

/**
 * Whether an image carries the marker that says its data is all there.
 *
 * Dimensions come out of the header, so a file cut in half still measures fine
 * and still reads as an ordinary image right up until something decodes it. An
 * image inside the preview budget is passed through byte for byte and nothing
 * ever does, so without this the damaged bytes reach the provider -- which is
 * the rejection this whole path exists to avoid, arriving through the one case
 * that skips every other check.
 *
 * A trailer check rather than a decode, for the same reason the PDF check is
 * one: truncation is the failure that actually happens, the marker settles it
 * for free, and paying an ffmpeg decode on every image read to catch corruption
 * in the middle of a file would cost far more than it caught. `true` for a
 * format not listed here, which only means this check has no opinion.
 *
 * The marker is found by walking the image from its start, since what follows
 * it can be any length: phones store a motion photo's clip after its JPEG.
 */
export function isCompleteImage(bytes: Buffer, mediaType: string | undefined) {
  const tail = bytes.subarray(
    Math.max(0, bytes.byteLength - IMAGE_TRAILER_SEARCH_BYTES),
  );
  switch (mediaType) {
    case "image/jpeg": {
      return jpegEnds(bytes) || tail.includes(JPEG_END);
    }
    case "image/png": {
      return pngEnds(bytes) || tail.includes("IEND");
    }
    case "image/webp": {
      // RIFF declares its own payload length in bytes 4-7, so a short file
      // contradicts its own header without needing a marker at the end.
      if (bytes.byteLength < 12) {
        return false;
      }
      return bytes.readUInt32LE(4) + 8 <= bytes.byteLength;
    }
    default: {
      return true;
    }
  }
}

/**
 * Whether a PDF is whole enough for a provider to parse.
 *
 * Both ends have to be there. The header is what says the bytes are a PDF at
 * all, and the end marker is what a truncated transfer takes with it.
 */
export function isReadablePdf(bytes: Buffer) {
  if (!bytes.subarray(0, PDF_HEADER_SEARCH_BYTES).includes("%PDF-")) {
    return false;
  }
  const trailerStart = Math.max(0, bytes.byteLength - PDF_TRAILER_SEARCH_BYTES);
  return bytes.subarray(trailerStart).includes("%%EOF");
}

const JPEG_END = Buffer.from([0xff, 0xd9]);

/**
 * Whether a JPEG's own end marker follows its pixels. The segments before them
 * are stepped over by length, since an EXIF one can hold a thumbnail with an
 * end marker of its own. Compressed pixels never contain the marker.
 */
function jpegEnds(bytes: Buffer) {
  let at = 2;
  while (at + 4 <= bytes.byteLength && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda) {
      return bytes.includes(JPEG_END, at);
    }
    // A marker may be padded with any number of 0xFF before it.
    at += marker === 0xff ? 1 : 2 + bytes.readUInt16BE(at + 2);
  }
  return false;
}

/** Whether a PNG's chunks, each stepped over by its length, reach its end chunk. */
function pngEnds(bytes: Buffer) {
  let at = 8;
  while (at + 12 <= bytes.byteLength) {
    if (bytes.toString("latin1", at + 4, at + 8) === "IEND") {
      return true;
    }
    at += 12 + bytes.readUInt32BE(at);
  }
  return false;
}

function parseJson(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return;
  }
}
