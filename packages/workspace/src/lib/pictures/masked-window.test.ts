import { describe, expect, it } from "vitest";

import { maskedWindow } from "./masked-window";
import { decodePng } from "./png";

/** A frame `width` by `height` of one dark blue, two pixels to a point. */
function frame(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    data.set([0x40, 0x10, 0x10, 0xff], at);
  }
  return { data, height, scale: 2, width };
}

/** Each pixel's first byte, a row per line. */
function grid(png: Uint8Array) {
  const { data, height, width } = decodePng(png);
  return Array.from({ length: height }, (_row, y) =>
    Array.from({ length: width }, (_pixel, x) =>
      (data[(y * width + x) * 4] ?? 0).toString(16),
    ).join(" "),
  );
}

describe("maskedWindow", () => {
  it("paints every part the mask names gray, out to whole pixels, and leaves the rest", () => {
    const png = maskedWindow({
      blanked: [{ height: 0.3, width: 0.3, x: 0.1, y: 0.4 }],
      frame: frame(4, 4),
    });

    expect(grid(png)).toEqual([
      "40 40 40 40",
      "80 80 40 40",
      "80 80 40 40",
      "40 40 40 40",
    ]);
  });

  it("draws the pointer where it is", () => {
    const png = maskedWindow({
      blanked: [],
      frame: frame(100, 100),
      pointer: { x: 0.5, y: 0.5 },
    });
    const { data } = decodePng(png);
    const at = (x: number, y: number) => [
      ...data.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 4),
    ];

    expect(at(52, 60)).toEqual([0, 0, 0, 0xff]);
    expect(at(48, 60)).toEqual([0xff, 0xff, 0xff, 0xff]);
    expect(at(90, 90)).toEqual([0x40, 0x10, 0x10, 0xff]);
  });
});
