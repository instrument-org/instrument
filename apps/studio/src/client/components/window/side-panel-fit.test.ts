import { describe, expect, it } from "vitest";

import { dealRows, iconsPerLine, PANEL_ROW_HEIGHT } from "./side-panel-fit";

const rows = (count: number) => count * PANEL_ROW_HEIGHT;

describe("dealRows", () => {
  it("deals rows one section at a time while every section wants more", () => {
    expect(dealRows(rows(6), [10, 10, 10, 10])).toEqual([2, 2, 1, 1]);
  });

  it("passes a full section's share on to the others", () => {
    expect(dealRows(rows(9), [0, 2, 10, 10])).toEqual([0, 2, 4, 3]);
  });

  it("stops when every section has all its rows", () => {
    expect(dealRows(rows(40), [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("deals nothing for less than a row of room", () => {
    expect(dealRows(PANEL_ROW_HEIGHT - 1, [5, 5])).toEqual([0, 0]);
    expect(dealRows(-40, [5, 5])).toEqual([0, 0]);
  });

  it("never takes a row back from a section as the room grows", () => {
    let was = [0, 0, 0];
    for (let room = 0; room < 400; room += 1) {
      const dealt = dealRows(room, [4, 6, 3], [undefined, undefined, 34]);
      expect(dealt.every((count, at) => count >= (was[at] ?? 0))).toBe(true);
      was = dealt;
    }
    expect(was).toEqual([4, 6, 3]);
  });
});

describe("iconsPerLine", () => {
  it("counts an icon once all of it fits", () => {
    // Seven icons, the six gaps between them and the 2px at each side.
    const seven = 7 * 32 + 6 * 2 + 4;
    expect(iconsPerLine(seven)).toBe(7);
    expect(iconsPerLine(seven - 1)).toBe(6);
  });

  it("puts one icon on a line before the width is known", () => {
    expect(iconsPerLine(0)).toBe(1);
  });
});
