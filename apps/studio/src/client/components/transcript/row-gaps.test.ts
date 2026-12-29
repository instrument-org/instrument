import { describe, expect, it } from "vitest";

import {
  gapBetween,
  openedGapBetween,
  type RowEdges,
  rowGaps,
  type RowKind,
} from "./row-gaps";

const both = (kind: RowKind) => ({ bottom: kind, top: kind });
const row = (kind: RowKind, edges: RowEdges = both(kind)) => ({
  edges,
  expected: both(kind),
});

describe("rowGaps", () => {
  it("spaces a turn by what each row stands next to", () => {
    const { gaps, last } = rowGaps(
      [
        row("words"),
        row("box"),
        row("box"),
        row("words"),
        row("line"),
        row("line"),
        row("words"),
        row("foot"),
      ],
      gapBetween,
    );
    expect(gaps).toEqual([0, 18, 8, 18, 14, 0, 14, 10]);
    expect(last).toBe("foot");
  });

  it("neither keeps nor doubles a gap at a row that draws nothing", () => {
    const { gaps, last } = rowGaps(
      [
        row("line", "nothing"),
        row("line"),
        row("box", "nothing"),
        row("line"),
        row("box", "nothing"),
      ],
      gapBetween,
    );
    // The last has the gap it would take, which it needs the moment it draws.
    expect(gaps).toEqual([0, 0, 18, 0, 18]);
    expect(last).toBe("line");
  });

  it("reads a row's top above it and its bottom below it", () => {
    const { gaps } = rowGaps(
      [
        row("words"),
        row("line", { bottom: "worked", top: "line" }),
        row("words"),
        row("line", { bottom: "box", top: "line" }),
        row("words"),
      ],
      gapBetween,
    );
    expect(gaps).toEqual([0, 14, 14, 14, 18]);
  });
});

it("sets opened work closer than the chat around it", () => {
  const { gaps } = rowGaps(
    [row("words"), row("box"), row("box"), row("line"), row("line")],
    openedGapBetween,
  );
  expect(gaps).toEqual([0, 10, 6, 10, 0]);
});

it("leaves the most room over a message and less under it", () => {
  expect(gapBetween("foot", "message")).toBe(36);
  expect(gapBetween("message", "worked")).toBe(24);
});
