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
