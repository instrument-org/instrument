import { describe, expect, it } from "vitest";

import { checkedAfterClick, checkedWithAll } from "./checkbox-range";

const ORDER = ["a", "b", "c", "d", "e"];

const after = (
  checked: string[],
  click: { from?: string; id: string; isRange: boolean; on: boolean },
) =>
  [
    ...checkedAfterClick(new Set(checked), {
      from: click.from,
      id: click.id,
      isRange: click.isRange,
      on: click.on,
      order: ORDER,
    }),
  ].toSorted();

describe("checkedAfterClick", () => {
  it.each([
    [
      "a plain click sets its box alone",
      [],
      { from: "a", id: "d", isRange: false, on: true },
      ["d"],
    ],
    [
      "a Shift-click checks the run down from the box clicked last",
      ["b"],
      { from: "b", id: "d", isRange: true, on: true },
      ["b", "c", "d"],
    ],
    [
      "and up",
      [],
      { from: "d", id: "b", isRange: true, on: true },
      ["b", "c", "d"],
    ],
    [
      "a Shift-click that clears clears the run",
      ["a", "b", "c", "d"],
      { from: "a", id: "c", isRange: true, on: false },
      ["d"],
    ],
    [
      "with nothing clicked before, Shift sets the one box",
      ["e"],
      { id: "b", isRange: true, on: true },
      ["b", "e"],
    ],
    [
      "a box clicked before that has gone from the list sets the one box",
      [],
      { from: "z", id: "b", isRange: true, on: true },
      ["b"],
    ],
  ] as const)("%s", (_name, checked, click, expected) => {
    expect(after([...checked], click)).toEqual(expected);
  });
});

describe("checkedWithAll", () => {
  it("checks every row shown and keeps what was checked", () => {
    expect([...checkedWithAll(new Set(["z"]), ["a", "b"])].toSorted()).toEqual([
      "a",
      "b",
      "z",
    ]);
  });
});
