import { execa } from "execa";

import { FFMPEG_PATH } from "../ffmpeg";
import { type Bitmap } from "./png";

/**
 * ffmpeg's JPEG scale for a quality of 0 to 100 as the debugger takes one:
 * 2 is its best and 31 its worst.
 */
function jpegScaleOf(quality: number): number {
  return Math.min(31, Math.max(2, Math.round((100 - quality) / 3.5)));
}

/** The most of an ICC profile one JPEG segment has room for, past its length, its tag and its place in the profile. */
const ICC_BYTES_PER_SEGMENT = 0xffff - 2 - 14;

/**
 * A JPEG ffmpeg wrote with an ICC profile in it, in the `APP2` segments the
 * ICC defines for one, right after the start of the image: ffmpeg writes no
 * JFIF segment, which would have to come first.
 */
function jpegWithIccProfile(jpeg: Uint8Array, profile: Uint8Array): Buffer {
  const bytes = Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  const count = Math.ceil(profile.byteLength / ICC_BYTES_PER_SEGMENT);
  const segments = Array.from({ length: count }, (_segment, index) => {
    const part = profile.subarray(
      index * ICC_BYTES_PER_SEGMENT,
      (index + 1) * ICC_BYTES_PER_SEGMENT,
    );
    const head = Buffer.alloc(18);
    head[0] = 0xff;
    head[1] = 0xe2;
    head.writeUInt16BE(2 + 14 + part.byteLength, 2);
    head.write("ICC_PROFILE\0", 4, "latin1");
    head[16] = index + 1;
    head[17] = count;
    return Buffer.concat([head, part]);
  });
  return Buffer.concat([bytes.subarray(0, 2), ...segments, bytes.subarray(2)]);
}

/**
 * `bitmap` as a JPEG of `quality` (0 to 100), encoded by the bundled ffmpeg,
 * with `iccProfile` in it where the bitmap's colors are in a profile's space.
 */
export async function encodeJpeg(
  { data, height, width }: Bitmap,
  quality: number,
  { iccProfile }: { iccProfile?: Uint8Array | undefined } = {},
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
  return iccProfile ? jpegWithIccProfile(stdout, iccProfile) : stdout;
}
