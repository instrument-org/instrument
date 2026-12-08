import { describe, expect, it } from "vitest";

import { type IconInk, iconFit, iconShapeOf } from "./icon-fit";

/** The side the ink is drawn at, as a share of the box. */
function drawnSides(ink: IconInk) {
  const fit = iconFit(ink);
  return fit && [ink.width * fit.scale, ink.height * fit.scale].map(round);
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

// Inks measured from the shipped icons and a Mac app's.
describe("iconFit", () => {
  it.each([
    [
      "a Mac app's squircle",
      { light: 1, height: 0.82, solidity: 0.94, width: 0.82, x: 0.09, y: 0.09 },
      [0.92, 0.92],
    ],
    [
      "a full-bleed square",
      { light: 1, height: 1, solidity: 1, width: 1, x: 0, y: 0 },
      [0.92, 0.92],
    ],
    [
      "a circle",
      { light: 1, height: 1, solidity: 0.79, width: 1, x: 0, y: 0 },
      [0.96, 0.96],
    ],
    [
      "a glyph padded in its file",
      { light: 1, height: 0.5, solidity: 0.41, width: 0.5, x: 0.25, y: 0.25 },
      [0.84, 0.84],
    ],
    [
      "a wide glyph, held to the box",
      { light: 1, height: 0.535, solidity: 0.56, width: 0.961, x: 0, y: 0.246 },
      [1, 0.56],
    ],
    [
      "a tall glyph",
      { light: 1, height: 1, solidity: 0.72, width: 0.664, x: 0.164, y: 0 },
      [0.66, 1],
    ],
  ] satisfies [string, IconInk, number[]][])("draws %s", (_, ink, sides) => {
    const drawn = drawnSides(ink);
    expect(drawn?.[0]).toBeCloseTo(sides[0] ?? 0, 1);
    expect(drawn?.[1]).toBeCloseTo(sides[1] ?? 0, 1);
  });

  it("centers ink that sits off the middle of its image", () => {
    const fit = iconFit({
      light: 1,
      height: 0.5,
      solidity: 0.5,
      width: 0.5,
      x: 0,
      y: 0,
    });
    expect(fit && { x: round(fit.x), y: round(fit.y) }).toEqual({
      x: 0.42,
      y: 0.42,
    });
  });

  it("leaves an image with no ink alone", () => {
    expect(
      iconFit({ light: 1, height: 0, solidity: 0, width: 0, x: 0, y: 0 }),
    ).toBeUndefined();
  });
});

describe("iconShapeOf", () => {
  it.each([
    [
      "App Store art",
      { light: 1, height: 1, solidity: 1, width: 1, x: 0, y: 0 },
      "square",
    ],
    [
      "a Mac app's squircle",
      { light: 1, height: 0.82, solidity: 0.94, width: 0.82, x: 0.09, y: 0.09 },
      "rounded",
    ],
    [
      "a circle",
      { light: 1, height: 1, solidity: 0.79, width: 1, x: 0, y: 0 },
      "round",
    ],
    [
      "a wide wordmark",
      { light: 1, height: 0.4, solidity: 0.98, width: 1, x: 0, y: 0.3 },
      "glyph",
    ],
    [
      "a sparse square mark",
      { light: 1, height: 0.8, solidity: 0.5, width: 0.8, x: 0.1, y: 0.1 },
      "glyph",
    ],
  ] satisfies [string, IconInk, string][])("%s", (_, ink, shape) => {
    expect(iconShapeOf(ink)).toBe(shape);
  });
});
