import { describe, expect, it } from "vitest";

import { markShapeOfPixels } from "./mark-shape";

/** A 32px image, each pixel's alpha from `alpha`. */
function image(alpha: (x: number, y: number) => number) {
  const side = 32;
  const data = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      data[(y * side + x) * 4 + 3] = alpha(x, y);
    }
  }
  return { data, height: side, width: side };
}

describe("markShapeOfPixels", () => {
  it.each([
    ["App Store art, opaque to its edges", image(() => 255), "tile"],
    [
      "a Mac app's squircle inside a clear margin",
      image((x, y) => (x >= 3 && x < 29 && y >= 3 && y < 29 ? 255 : 0)),
      "squircle",
    ],
    [
      "a glyph on clear",
      image((x, y) => (Math.abs(x - y) < 3 ? 255 : 0)),
      "glyph",
    ],
  ] as const)("reads %s as a %s", (_, pixels, shape) => {
    expect(markShapeOfPixels(pixels)).toBe(shape);
  });
});
