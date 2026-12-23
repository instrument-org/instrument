import os from "node:os";
import { promisify } from "node:util";
import zlib from "node:zlib";

const deflateRaw = promisify(zlib.deflateRaw);

/**
 * How many bands zlib compresses at once, each on a thread of the process's
 * pool (`UV_THREADPOOL_SIZE`), leaving the rest of the pool to file work and
 * a core to the thread that asks.
 */
const BANDS_AT_ONCE = Math.max(1, Math.min(4, os.availableParallelism() - 1));

/** The smallest band worth a thread of its own. */
const SMALLEST_BAND = 512 * 1024;

/** How far back deflate looks for a match: the most of a band's input the next one is primed with. */
const WINDOW = 32 * 1024;

const ADLER_BASE = 65_521;

/** The most bytes Adler-32's sums take before they must be reduced, so they stay exact. */
const ADLER_RUN = 5552;

/** Adler-32 of `bytes`, carried on from `adler`, the checksum of what came before them. */
export function adler32(bytes: Uint8Array, adler = 1): number {
  let a = adler & 0xffff;
  let b = adler >>> 16;
  const length = bytes.length;
  for (let at = 0; at < length;) {
    const end = Math.min(at + ADLER_RUN, length);
    for (; at < end; at += 1) {
      a += bytes[at] ?? 0;
      b += a;
    }
    a %= ADLER_BASE;
    b %= ADLER_BASE;
  }
  return ((b << 16) | a) >>> 0;
}

/** The two bytes that open a zlib stream, saying what `level` and `strategy` it was made with, as zlib writes them. */
function zlibHeader({ level = 6, strategy = 0 }: zlib.ZlibOptions): Buffer {
  const flagLevel =
    strategy >= zlib.constants.Z_HUFFMAN_ONLY || level < 2
      ? 0
      : level < 6
        ? 1
        : level === 6
          ? 2
          : 3;
  const header = (0x78 << 8) | (flagLevel << 6);
  return Buffer.from([0x78, (header + ((31 - (header % 31)) % 31)) & 0xff]);
}

/**
 * The bytes of `parts`, one after another, as one zlib stream, what
 * `zlib.deflateSync` of them joined would answer but compressed a band at a
 * time, `BANDS_AT_ONCE` of them at once on the process's thread pool. Each
 * band but the last ends on a flush, so the next one starts on a whole
 * byte, and is primed with the end of the one before, so a match can reach
 * back across the cut as it would in one stream. The checksum is taken here
 * while the pool compresses. Bytes that fit in one band are compressed on
 * the calling thread.
 */
export async function deflateInBands(
  parts: readonly Uint8Array[],
  options: Pick<zlib.ZlibOptions, "level" | "strategy"> = {},
): Promise<Buffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const bandSize = Math.max(SMALLEST_BAND, Math.ceil(total / BANDS_AT_ONCE));
  // Bytes one band holds gain nothing from the pool, so they are compressed
  // here, without the wait for a pool thread.
  if (total <= bandSize) {
    return zlib.deflateSync(
      parts.length === 1 && parts[0] ? parts[0] : Buffer.concat(parts),
      options,
    );
  }
  const bands: Uint8Array[] = [];
  for (const part of parts) {
    const count = Math.ceil(part.byteLength / bandSize);
    const size = Math.ceil(part.byteLength / count);
    for (let at = 0; at < part.byteLength; at += size) {
      bands.push(part.subarray(at, Math.min(part.byteLength, at + size)));
    }
  }
  const compressed: Promise<Buffer>[] = [];
  const running = new Set<Promise<Buffer>>();
  let adler = 1;
  for (const [index, band] of bands.entries()) {
    if (running.size >= BANDS_AT_ONCE) {
      await Promise.race(running);
    }
    const before = bands[index - 1];
    const last = index === bands.length - 1;
    const done = deflateRaw(band, {
      ...options,
      ...(before
        ? {
            dictionary: before.subarray(
              Math.max(0, before.byteLength - WINDOW),
            ),
          }
        : {}),
      ...(last ? {} : { finishFlush: zlib.constants.Z_SYNC_FLUSH }),
    });
    compressed.push(done);
    running.add(done);
    void done.finally(() => running.delete(done)).catch(() => undefined);
    adler = adler32(band, adler);
  }
  const trailer = Buffer.alloc(4);
  trailer.writeUInt32BE(adler, 0);
  return Buffer.concat([
    zlibHeader(options),
    ...(await Promise.all(compressed)),
    trailer,
  ]);
}
