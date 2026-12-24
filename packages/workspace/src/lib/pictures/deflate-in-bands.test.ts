import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

import { adler32, deflateInBands } from "./deflate-in-bands";

/** Bytes like a picture's rows: runs and repeats a match reaches back for, with a count running through them. */
function rowsLike(length: number, seed: number) {
  const bytes = new Uint8Array(length);
  for (let at = 0; at < length; at += 1) {
    bytes[at] =
      at % 1000 < 600 ? (seed + Math.floor(at / 7000)) & 0xff : (at * 31) % 251;
  }
  return bytes;
}

describe("deflateInBands", () => {
  it("opens a stream of several bands as zlib does for the same settings", async () => {
    const parts = [rowsLike(600_000, 3), rowsLike(600_000, 4)];

    for (const options of [
      { level: 6 },
      { level: 1, strategy: zlib.constants.Z_RLE },
    ]) {
      const stream = await deflateInBands(parts, options);
      expect({
        header: [...stream.subarray(0, 2)],
        readsBack: zlib.inflateSync(stream).equals(Buffer.concat(parts)),
      }).toEqual({
        header: [
          ...zlib
            .deflateSync(parts[0] ?? new Uint8Array(), options)
            .subarray(0, 2),
        ],
        readsBack: true,
      });
    }
  });

  it("compresses bytes cut into many bands into one stream that reads back as them, checksum and all", async () => {
    // Parts of uneven sizes, one smaller than deflate's window, so a band
    // is primed from a part before it that is shorter than the window.
    const parts = [
      rowsLike(1_500_000, 1),
      rowsLike(10_000, 2),
      rowsLike(2_300_000, 1),
      rowsLike(700_000, 9),
    ];

    const stream = await deflateInBands(parts, { level: 6 });

    expect(zlib.inflateSync(stream)).toEqual(Buffer.concat(parts));
  });

  it("compresses nothing into a stream of nothing", async () => {
    expect(zlib.inflateSync(await deflateInBands([]))).toEqual(Buffer.alloc(0));
  });
});

describe("adler32", () => {
  it("carries a checksum on from the bytes before", () => {
    const bytes = rowsLike(20_000, 5);
    const whole = zlib.deflateSync(bytes, { level: 0 });

    expect(
      adler32(bytes.subarray(12_345), adler32(bytes.subarray(0, 12_345))),
    ).toBe(whole.readUInt32BE(whole.length - 4));
  });
});
