import { describe, expect, it, vi } from "vitest";

import { artworkSquare } from "./extension-icon";

vi.mock("electron", () => ({ nativeImage: {} }));

/** A picture of `rows`, one character a pixel: `#` drawn, `.` clear. */
function pixelsOf(rows: string[]) {
  const pixels = new Uint8Array(rows.length * (rows[0]?.length ?? 0) * 4);
  rows
    .join("")
    .split("")
    .forEach((pixel, index) => {
      pixels[index * 4 + 3] = pixel === "#" ? 255 : 0;
    });
  return pixels;
}

describe("artworkSquare", () => {
  it("takes the clear edges off an icon", () => {
    const rows = ["......", "..###.", "..###.", "..###.", "......", "......"];
    expect(artworkSquare(pixelsOf(rows), 6, 6)).toMatchInlineSnapshot(`
      {
        "size": 3,
        "x": 2,
        "y": 1,
      }
    `);
  });

  it("stays square around artwork that is wider than it is tall", () => {
    const rows = ["......", "......", ".####.", ".####.", "......", "......"];
    expect(artworkSquare(pixelsOf(rows), 6, 6)).toMatchInlineSnapshot(`
      {
        "size": 4,
        "x": 1,
        "y": 1,
      }
    `);
  });

  it("keeps the square inside a picture whose artwork is at its edge", () => {
    const rows = ["####..", "......", "......", "......", "......", "......"];
    expect(artworkSquare(pixelsOf(rows), 6, 6)).toMatchInlineSnapshot(`
      {
        "size": 4,
        "x": 0,
        "y": 0,
      }
    `);
  });

  it("leaves an icon drawn to its edges, and an empty one, as they are", () => {
    expect(artworkSquare(pixelsOf(["##", "##"]), 2, 2)).toBeNull();
    expect(artworkSquare(pixelsOf(["..", ".."]), 2, 2)).toBeNull();
  });
});
