import { execa } from "execa";

import { FFMPEG_PATH } from "../ffmpeg";
import { type Bitmap } from "./png";

/**
 * ffmpeg's JPEG scale for a quality of 0 to 100 as the debugger takes one:
 * 2 is its best and 31 its worst.
 */
export function jpegScaleOf(quality: number): number {
  return Math.min(31, Math.max(2, Math.round((100 - quality) / 3.5)));
}

/** `bitmap` as a JPEG of `quality` (0 to 100), encoded by the bundled ffmpeg. */
export async function encodeJpeg(
  { data, height, width }: Bitmap,
  quality: number,
): Promise<Uint8Array> {
  const { stdout } = await execa(
    FFMPEG_PATH,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "bgra",
      "-s",
      `${String(width)}x${String(height)}`,
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      "-q:v",
      String(jpegScaleOf(quality)),
      "-pix_fmt",
      "yuvj420p",
      "-f",
      "mjpeg",
      "pipe:1",
    ],
    { encoding: "buffer", input: data },
  );
  return stdout;
}
