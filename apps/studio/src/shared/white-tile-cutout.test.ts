import { describe, expect, it } from "vitest";

import { type Pixels, whiteTileCutout } from "./white-tile-cutout";

type Color = [number, number, number, number];

const WHITE: Color = [255, 255, 255, 255];
const CLEAR: Color = [0, 0, 0, 0];
const PINK: Color = [255, 0, 132, 255];
const BLACK: Color = [0, 0, 0, 255];
const BLUE: Color = [0, 97, 254, 255];

/** A 32px icon: `ground` everywhere, `logo` in the middle 16px square. */
function icon(ground: Color, logo: Color): Pixels {
  const side = 32;
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const isLogo = x >= 8 && x < 24 && y >= 8 && y < 24;
      data.set(isLogo ? logo : ground, (y * side + x) * 4);
    }
  }
  return { data, height: side, width: side };
}

function alphaAt({ data, width }: Pixels, x: number, y: number) {
  return data[(y * width + x) * 4 + 3];
}

describe("whiteTileCutout", () => {
  it("clears the white tile around a logo seen on a dark plate", () => {
    const logo = whiteTileCutout(icon(WHITE, PINK));
    expect(logo && [alphaAt(logo, 0, 0), alphaAt(logo, 16, 16)]).toEqual([
      0, 255,
    ]);
  });

  it.each([
    ["a dark logo, which the dark plate would hide", icon(WHITE, BLACK)],
    ["a brand's colored tile", icon(BLUE, WHITE)],
    ["a logo on clear", icon(CLEAR, PINK)],
    ["a tile with no logo", icon(WHITE, WHITE)],
  ])("leaves %s as it is", (_, pixels) => {
    expect(whiteTileCutout(pixels)).toBeUndefined();
  });
});

/** A 64px icon painted pixel by pixel. */
function paint(color: (x: number, y: number) => Color): Pixels {
  const side = 64;
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      data.set(color(x, y), (y * side + x) * 4);
    }
  }
  return { data, height: side, width: side };
}

const inside = (
  x: number,
  y: number,
  [left, top, right, bottom]: [number, number, number, number],
) => x >= left && x < right && y >= top && y < bottom;

describe("whiteTileCutout on App Store art", () => {
  it("clears a white tile drawn inside a gray hairline", () => {
    const hairline: Color = [242, 242, 242, 255];
    const logo = whiteTileCutout(
      paint((x, y) =>
        x === 0 || y === 0 || x === 63 || y === 63
          ? hairline
          : inside(x, y, [24, 24, 40, 40])
            ? PINK
            : WHITE,
      ),
    );
    expect(logo && [alphaAt(logo, 0, 32), alphaAt(logo, 8, 8)]).toEqual([0, 0]);
  });

  it("keeps the white figure on a badge", () => {
    const logo = whiteTileCutout(
      paint((x, y) =>
        inside(x, y, [28, 28, 36, 36])
          ? WHITE
          : inside(x, y, [20, 20, 44, 44])
            ? PINK
            : WHITE,
      ),
    );
    expect(logo && alphaAt(logo, 32, 32)).toBe(255);
  });

  it.each([
    [
      "a letter that closes in white, which would show on the dark plate",
      // An "o" with a stem beside it.
      paint((x, y) =>
        inside(x, y, [20, 30, 28, 34])
          ? WHITE
          : inside(x, y, [16, 26, 32, 38]) || inside(x, y, [28, 8, 32, 26])
            ? PINK
            : WHITE,
      ),
    ],
    [
      "round letters closing in white, each too small to be a badge",
      // Four "o"s in a row, each a ring around white.
      paint((x, y) => {
        const letter = Math.floor((x - 4) / 14);
        const left = 4 + letter * 14;
        const isO =
          letter >= 0 &&
          letter < 4 &&
          inside(x, y, [left, 26, left + 12, 38]) &&
          !inside(x, y, [left + 3, 29, left + 9, 35]);
        return isO ? PINK : WHITE;
      }),
    ],
    [
      "a logo with a dark word beside it, which the dark plate would hide",
      paint((x, y) =>
        inside(x, y, [16, 16, 32, 32])
          ? PINK
          : inside(x, y, [36, 20, 48, 24]) || inside(x, y, [36, 26, 48, 30])
            ? BLACK
            : WHITE,
      ),
    ],
    [
      "a Mac app's squircle, with a clear margin around its tile",
      paint((x, y) =>
        !inside(x, y, [4, 4, 60, 60])
          ? CLEAR
          : inside(x, y, [24, 24, 40, 40])
            ? PINK
            : WHITE,
      ),
    ],
  ])("leaves %s as it is", (_, pixels) => {
    expect(whiteTileCutout(pixels)).toBeUndefined();
  });
});
