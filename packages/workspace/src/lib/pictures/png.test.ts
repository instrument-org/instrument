import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

import { rgbPng } from "../../test/helpers/rgb-png";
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
