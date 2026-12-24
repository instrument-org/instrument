import zlib from "node:zlib";
import { describe, expect, it } from "vitest";

import { displayP3Profile } from "../../test/helpers/display-p3-profile";
import { rgbPng, withIccProfile } from "../../test/helpers/rgb-png";
import { joinedPng, type PiecesToJoin } from "./join-pieces";
import { decodePng, encodePng, pngColorChunks, pngIccProfile } from "./png";

/** A page three pixels wide whose every pixel is its own: [red, green, blue] by row. */
const PAGE = Array.from({ length: 12 }, (_row, y) =>
  Array.from({ length: 3 }, (_pixel, x) => [
    (y * 40 + x * 7) & 0xff,
    (y * 13 + x * 50) & 0xff,
    (200 - y * 9 - x) & 0xff,
  ]),
);

/** Rows `from` to `to` of the page as a PNG, each row with the next filter of `filters`. */
function pieceOf(from: number, to: number, filters: number[]) {
  return rgbPng(
    PAGE.slice(from, to).map((pixels, at) => ({
      filter: filters[at % filters.length] ?? 0,
      pixels,
    })),
  );
}

/** The image's pixels as the page's: [red, green, blue] by row. */
function pageOf(png: Uint8Array) {
  const { data, height, width } = decodePng(png);
  return Array.from({ length: height }, (_row, y) =>
    Array.from({ length: width }, (_pixel, x) => {
      const at = (y * width + x) * 4;
      return [data[at + 2], data[at + 1], data[at]];
    }),
  );
}

/** Each row's filter in a PNG of one IDAT. */
function filtersOf(png: Uint8Array) {
  const bytes = Buffer.from(png);
  const { height, width } = decodePng(png);
  const rows = zlib.inflateSync(
    bytes.subarray(41, 41 + bytes.readUInt32BE(33)),
  );
  return Array.from({ length: height }, (_row, y) => rows[y * (width * 3 + 1)]);
}

describe("joinedPng", () => {
  it("stacks pieces a column high without decoding them, each first row made to read the same under another piece", async () => {
    // Viewport-tall pieces of five rows, the last reaching back over the one
    // before and skipping three. Its first row placed reads the rows above
    // it ("average"), back to one that reads none ("sub").
    const pieces: PiecesToJoin = {
      height: 12,
      pieces: [
        {
          left: 0,
          png: pieceOf(0, 5, [2, 4, 3, 1, 2]),
          skip: { x: 0, y: 0 },
          top: 0,
        },
        {
          left: 0,
          png: pieceOf(5, 10, [2, 4, 3, 1, 2]),
          skip: { x: 0, y: 0 },
          top: 5,
        },
        {
          left: 0,
          png: pieceOf(7, 12, [1, 2, 4, 3, 2]),
          skip: { x: 0, y: 3 },
          top: 10,
        },
      ],
      width: 3,
    };

    const png = await joinedPng(pieces);

    expect(pageOf(png)).toEqual(PAGE);
    // The pieces' own filters, but for the two first rows that read another
    // piece's row above them, written unfiltered.
    expect(filtersOf(png)).toEqual([2, 4, 3, 1, 2, 0, 4, 3, 1, 2, 0, 2]);
  });

  it("cuts the last piece at the image's height", async () => {
    const png = await joinedPng({
      height: 7,
      pieces: [
        { left: 0, png: pieceOf(0, 5, [2]), skip: { x: 0, y: 0 }, top: 0 },
        { left: 0, png: pieceOf(5, 10, [2]), skip: { x: 0, y: 0 }, top: 5 },
      ],
      width: 3,
    });

    expect(pageOf(png)).toEqual(PAGE.slice(0, 7));
  });

  // Two layouts, as `joinedPng` reads the rows of one and draws the other.
  const LAYOUTS = [
    {
      height: 4,
      layout: "stacked",
      pieces: [
        { left: 0, rows: [0, 2], skip: { x: 0, y: 0 }, top: 0, x: [0, 3] },
        { left: 0, rows: [2, 4], skip: { x: 0, y: 0 }, top: 2, x: [0, 3] },
      ],
    },
    {
      height: 2,
      layout: "side by side",
      pieces: [
        { left: 0, rows: [0, 2], skip: { x: 0, y: 0 }, top: 0, x: [0, 2] },
        { left: 2, rows: [0, 2], skip: { x: 1, y: 0 }, top: 0, x: [1, 3] },
      ],
    },
  ];

  // A model reads an image's pixels as sRGB's whatever profile it carries,
  // so display-space pixels would read duller than the page drew them.
  it.each(LAYOUTS)(
    "converts Display P3 pieces to untagged sRGB when they are $layout",
    async ({ height, pieces }) => {
      // Rows of P3's teal and red, as the guest captures a page's
      // rgb(0, 128, 128) and red.
      const p3 = [
        [55, 126, 127],
        [234, 51, 35],
        [55, 126, 127],
        [234, 51, 35],
      ];
      const png = await joinedPng({
        height,
        pieces: pieces.map(({ left, rows, skip, top, x }) => ({
          left,
          png: withIccProfile(
            rgbPng(
              p3.slice(rows[0], rows[1]).map((color) => ({
                filter: 2,
                pixels: Array.from(
                  { length: (x[1] ?? 0) - (x[0] ?? 0) },
                  () => color,
                ),
              })),
            ),
            displayP3Profile(),
          ),
          skip,
          top,
        })),
        width: 3,
      });

      expect({
        chunks: pngColorChunks(png).length,
        page: pageOf(png),
      }).toEqual({
        chunks: 0,
        page: [
          [0, 128, 128],
          [255, 0, 0],
          [0, 128, 128],
          [255, 0, 0],
        ]
          .slice(0, height)
          .map((color) => [color, color, color]),
      });
    },
  );

  // Display-space pixels written untagged read as sRGB: a wide-gamut
  // display's colors come out duller.
  it.each(LAYOUTS)(
    "keeps a color profile it can't convert when the pieces are $layout",
    async ({ height, pieces }) => {
      const profile = Buffer.from("a display's ICC profile");

      const png = await joinedPng({
        height,
        pieces: pieces.map(({ left, rows, skip, top, x }) => ({
          left,
          png: withIccProfile(
            rgbPng(
              PAGE.slice(rows[0], rows[1]).map((row) => ({
                filter: 2,
                pixels: row.slice(x[0], x[1]),
              })),
            ),
            profile,
          ),
          skip,
          top,
        })),
        width: 3,
      });

      expect({
        chunks: pngColorChunks(png).length,
        page: pageOf(png),
        profile: pngIccProfile(png)?.toString(),
      }).toEqual({
        chunks: 1,
        page: PAGE.slice(0, height),
        profile: profile.toString(),
      });
    },
  );

  it("draws pieces side by side into one image", async () => {
    const half = (from: number, to: number) => ({
      data: Uint8Array.from(
        PAGE.slice(0, 2).flatMap((row) =>
          row
            .slice(from, to)
            .flatMap(([red, green, blue]) => [
              blue ?? 0,
              green ?? 0,
              red ?? 0,
              255,
            ]),
        ),
      ),
      height: 2,
      width: to - from,
    });

    const png = await joinedPng({
      height: 2,
      pieces: [
        { left: 0, png: encodePng(half(0, 2)), skip: { x: 0, y: 0 }, top: 0 },
        { left: 2, png: encodePng(half(1, 3)), skip: { x: 1, y: 0 }, top: 0 },
      ],
      width: 3,
    });

    expect(pageOf(png)).toEqual(PAGE.slice(0, 2));
  });
});
