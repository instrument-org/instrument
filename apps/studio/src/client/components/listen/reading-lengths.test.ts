import { describe, expect, it } from "vitest";

import { ReadingLengths } from "./reading-lengths";

const pieces = [
  { pause: 0.5, text: "x".repeat(100) },
  { pause: 0.5, text: "x".repeat(50) },
  { pause: 0.5, text: "x".repeat(200) },
];

describe("ReadingLengths", () => {
  it("guesses the pieces not made yet at the pace of the ones that are", () => {
    const lengths = new ReadingLengths(pieces);
    // 0.1 s a character: 10 s of words and the pause.
    lengths.made(0, 10.5);
    expect(lengths.total).toBeCloseTo(10.5 + 5.5 + 20.5);
    lengths.made(1, 4);
    expect(lengths.before(2)).toBeCloseTo(14.5);
  });

  it("finds the piece at a place, and the last one past the end", () => {
    const lengths = new ReadingLengths(pieces);
    lengths.made(0, 10);
    lengths.made(1, 5);
    lengths.made(2, 20);
    expect(lengths.at(12)).toEqual({ offset: 2, piece: 1 });
    expect(lengths.at(15)).toEqual({ offset: 0, piece: 2 });
    expect(lengths.at(99)).toEqual({ offset: 20, piece: 2 });
  });

  it("says which stretches are made, which a voice change empties", () => {
    const lengths = new ReadingLengths(pieces);
    lengths.made(1, 5);
    lengths.made(2, 20);
    expect(lengths.isAllMadeFrom(1)).toBe(true);
    expect(lengths.isAllMadeFrom(0)).toBe(false);
    expect(lengths.isMadeBetween(1, 1)).toBe(true);
    lengths.clear();
    expect(lengths.isAllMadeFrom(1)).toBe(false);
  });
});
