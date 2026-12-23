import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

import { decodePng, encodePng, pngSize } from "./png";

/** A bitmap of `pixels`, each [blue, green, red, alpha], `width` to a row. */
function bitmapOf(width: number, pixels: number[][]) {
  return {
    data: Uint8Array.from(pixels.flat()),
    height: pixels.length / width,
    width,
  };
}

/** Each pixel of a bitmap as [blue, green, red, alpha]. */
function pixelsOf({ data }: { data: Uint8Array }) {
  return Array.from({ length: data.length / 4 }, (_pixel, at) => [
    ...data.subarray(at * 4, at * 4 + 4),
  ]);
}

/** The chunk types of a PNG, and its color type. */
function shapeOf(png: Uint8Array) {
  const bytes = Buffer.from(png);
  const types: string[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    types.push(bytes.toString("latin1", at + 4, at + 8));
    at += 12 + length;
  }
  return { colorType: bytes[25], types };
}

/** A PNG chunk with its CRC. */
function chunk(type: string, body: Uint8Array) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.byteLength, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body, zlib.crc32(head.subarray(4))), 0);
  return Buffer.concat([head, body, crc]);
}

/**
 * An RGB PNG of `rows` (each [red, green, blue] pixels), each row written
 * with the filter given beside it, as another encoder would choose them.
 */
function rgbPng(rows: { filter: number; pixels: number[][] }[]) {
  const width = rows[0]?.pixels.length ?? 0;
  const stride = width * 3;
  let above = new Uint8Array(stride);
  const lines = rows.map(({ filter, pixels }) => {
    const line = Uint8Array.from(pixels.flat());
    const out = new Uint8Array(stride + 1);
    out[0] = filter;
    for (let at = 0; at < stride; at += 1) {
      const left = at >= 3 ? (line[at - 3] ?? 0) : 0;
      const up = above[at] ?? 0;
      const upLeft = at >= 3 ? (above[at - 3] ?? 0) : 0;
      const estimate = left + up - upLeft;
      const paeth =
        Math.abs(estimate - left) <= Math.abs(estimate - up) &&
        Math.abs(estimate - left) <= Math.abs(estimate - upLeft)
          ? left
          : Math.abs(estimate - up) <= Math.abs(estimate - upLeft)
            ? up
            : upLeft;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter] ?? 0;
      out[at + 1] = ((line[at] ?? 0) - predicted) & 0xff;
    }
    above = line;
    return out;
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows.length, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(lines))),
    chunk("IEND", new Uint8Array()),
  ]);
}

describe("encodePng", () => {
  it("writes an opaque bitmap as RGB, which reads back as it was", () => {
    const bitmap = bitmapOf(2, [
      [1, 2, 3, 255],
      [40, 50, 60, 255],
      [200, 100, 0, 255],
      [9, 9, 9, 255],
    ]);
    const png = encodePng(bitmap);
    expect(shapeOf(png)).toEqual({
      colorType: 2,
      types: ["IHDR", "IDAT", "IEND"],
    });
    expect(pngSize(png)).toEqual({ height: 2, width: 2 });
    expect(pixelsOf(decodePng(png))).toEqual(pixelsOf(bitmap));
  });

  it("writes a fast PNG, as a screencast frame is, which reads back as it was", () => {
    // Rows of a flat page with a run of text-like marks, and a row of noise.
    const width = 64;
    const pixels = Array.from({ length: width * 6 }, (_pixel, at) =>
      at >= width * 5
        ? [(at * 97) % 256, (at * 31) % 256, (at * 7) % 256, 255]
        : at % 9 < 2
          ? [30, 30, 30, 255]
          : [255, 255, 255, 255],
    );
    const bitmap = bitmapOf(width, pixels);
    const png = encodePng(bitmap, { fast: true });
    expect(shapeOf(png).types).toEqual(["IHDR", "IDAT", "IEND"]);
    expect(pixelsOf(decodePng(png))).toEqual(pixelsOf(bitmap));
  });

  it("writes a bitmap with see-through pixels as RGBA, its colors no longer premultiplied", () => {
    // Half see-through red, premultiplied: red 200 at alpha 128 is 100.
    const png = encodePng(bitmapOf(1, [[0, 0, 100, 128]]));
    expect(shapeOf(png).colorType).toBe(6);
    const rows = zlib.inflateSync(
      Buffer.from(png).subarray(41, 41 + Buffer.from(png).readUInt32BE(33)),
    );
    expect([...rows]).toEqual([2, 199, 0, 0, 128]);
    expect(pixelsOf(decodePng(png))).toEqual([[0, 0, 100, 128]]);
  });
});

describe("decodePng", () => {
  it("reads every filter a row can be written with", () => {
    const pixels = [
      [10, 20, 30],
      [200, 150, 100],
      [5, 250, 128],
    ];
    const rows = [0, 1, 2, 3, 4].map((filter, index) => ({
      filter,
      pixels: pixels.map((pixel) =>
        pixel.map((value) => (value + index * 37) & 0xff),
      ),
    }));

    expect(pixelsOf(decodePng(rgbPng(rows)))).toEqual(
      rows.flatMap(({ pixels: line }) =>
        line.map(([red, green, blue]) => [blue, green, red, 255]),
      ),
    );
  });

  it("refuses what it can't read rather than reading it wrong", () => {
    const png = encodePng(bitmapOf(1, [[1, 2, 3, 255]]));
    const sixteenBit = Buffer.from(png);
    sixteenBit[24] = 16;
    expect(() => decodePng(sixteenBit)).toThrow(/bit depth 16/);
    expect(() => decodePng(Buffer.from("not a png at all, no"))).toThrow(
      "Not a PNG",
    );
  });
});
