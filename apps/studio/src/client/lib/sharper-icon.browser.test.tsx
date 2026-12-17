import { describe, expect, it } from "vitest";

import { sharperOf } from "./sharper-icon";

/** An icon as a blob address: a colored disc on a transparent square, inset by `pad` of its side. */
async function disc(side: number, color: string, pad = 0) {
  const canvas = new OffscreenCanvas(side, side);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("No canvas");
  }
  context.fillStyle = color;
  context.beginPath();
  context.arc(side / 2, side / 2, side / 2 - side * pad, 0, Math.PI * 2);
  context.fill();
  return URL.createObjectURL(await canvas.convertToBlob());
}

describe("sharperOf", () => {
  it("takes the largest copy of the same picture, padding and all", async () => {
    const small = await disc(16, "red");
    const medium = await disc(64, "red", 0.1);
    const large = await disc(144, "red", 0.15);
    expect(await sharperOf(small, [medium, large], 56)).toBe(large);
  });

  it("keeps a page's own icon over a larger one that is another picture", async () => {
    const small = await disc(16, "red");
    const other = await disc(144, "blue");
    expect(await sharperOf(small, [other], 56)).toBe(small);
  });

  it("keeps an icon already as large as it is drawn", async () => {
    const enough = await disc(64, "red");
    const larger = await disc(144, "red");
    expect(await sharperOf(enough, [larger], 56)).toBe(enough);
  });
});
