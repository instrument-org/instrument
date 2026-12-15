import { describe, expect, it } from "vitest";

import { dealRows, PANEL_ROW_HEIGHT } from "./side-panel-fit";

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
});
