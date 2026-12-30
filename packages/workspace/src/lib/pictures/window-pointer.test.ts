import { describe, expect, it } from "vitest";

import { drawPointer } from "./window-pointer";

const GRAY = 0x80808080;

function drawn(pointer: { x: number; y: number }) {
  const width = 100;
  const height = 100;
  const bitmap = Buffer.alloc(width * height * 4);
  const pixels = new Uint32Array(
    bitmap.buffer,
    bitmap.byteOffset,
    width * height,
  );
  pixels.fill(GRAY);
  drawPointer({ bitmap, height, pointer, scale: 2, width });
  return (x: number, y: number) => pixels[y * width + x];
}

describe("drawPointer", () => {
  it("draws a black arrow edged in white with its tip at the pointer", () => {
    const at = drawn({ x: 0.5, y: 0.5 });
    // Inside the arrow, just below and right of the tip.
    expect(at(52, 60)).toBe(0xff000000);
    // Just outside its left edge.
    expect(at(48, 60)).toBe(0xffffffff);
    // Above the tip, and well past the arrow.
    expect(at(50, 40)).toBe(GRAY);
    expect(at(90, 90)).toBe(GRAY);
  });

  it("draws only the part inside the frame near its edge", () => {
    const at = drawn({ x: 0.95, y: 0.95 });
    expect(at(96, 98)).toBe(0xff000000);
  });
});
