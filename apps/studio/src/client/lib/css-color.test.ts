import { describe, expect, it } from "vitest";

import {
  contrastGrade,
  contrastRatio,
  hexOf,
  hslOf,
  isColorNotation,
  oklchOf,
  ratioText,
  rgbaOfSerialized,
  rgbOf,
} from "./css-color";

const BLUE = { alpha: 1, b: 235, g: 99, r: 37 };
const WHITE = { alpha: 1, b: 255, g: 255, r: 255 };

describe("isColorNotation", () => {
  it.each([
    ["#2563EB", true],
    ["#fff8", true],
    ["oklch(0.62 0.19 259)", true],
    ["color(display-p3 1 0.4 0)", true],
    ["red", false],
    ["#12345", false],
    ["#GG0000", false],
    ["rgb(", false],
  ])("%s is %s", (text, expected) => {
    expect(isColorNotation(text)).toBe(expected);
  });
});

describe("rgbaOfSerialized", () => {
  it("reads the canvas's hex and rgba and nothing else", () => {
    expect(rgbaOfSerialized("#2563eb")).toEqual(BLUE);
    expect(rgbaOfSerialized("rgba(37, 99, 235, 0.5)")).toEqual({
      ...BLUE,
      alpha: 0.5,
    });
    expect(rgbaOfSerialized("oklch(0.62 0.19 259)")).toBeUndefined();
  });
});

describe("notations", () => {
  it("writes a color in each notation the card offers", () => {
    expect([hexOf(BLUE), rgbOf(BLUE), hslOf(BLUE), oklchOf(BLUE)])
      .toMatchInlineSnapshot(`
      [
        "#2563EB",
        "rgb(37 99 235)",
        "hsl(221 83% 53%)",
        "oklch(0.546 0.215 262.9)",
      ]
    `);
    const half = { ...BLUE, alpha: 0.5 };
    expect([hexOf(half), rgbOf(half), oklchOf(WHITE)]).toMatchInlineSnapshot(`
      [
        "#2563EB80",
        "rgb(37 99 235 / 0.5)",
        "oklch(1 0 0)",
      ]
    `);
  });
});

describe("contrast", () => {
  it("rates pairs as contrast checkers do", () => {
    const rows = [
      [WHITE, BLUE],
      [
        { alpha: 1, b: 42, g: 23, r: 15 },
        { alpha: 1, b: 252, g: 250, r: 248 },
      ],
      [{ alpha: 1, b: 184, g: 163, r: 148 }, WHITE],
      [{ alpha: 1, b: 139, g: 116, r: 100 }, WHITE],
      [WHITE, WHITE],
    ].map(([text, background]) => {
      const ratio = contrastRatio(text!, background!);
      return `${ratioText(ratio)} ${contrastGrade(ratio)}`;
    });
    expect(rows).toMatchInlineSnapshot(`
      [
        "5.16:1 AA",
        "17.06:1 AAA",
        "2.56:1 Fails",
        "4.75:1 AA",
        "1:1 Fails",
      ]
    `);
  });

  it("lays a see-through text color over its background", () => {
    const black = { alpha: 1, b: 0, g: 0, r: 0 };
    expect(contrastRatio({ ...black, alpha: 0.5 }, WHITE)).toBeLessThan(
      contrastRatio(black, WHITE) / 2,
    );
  });

  it("never rounds a ratio up past a threshold", () => {
    expect(ratioText(4.499)).toBe("4.49:1");
  });
});
