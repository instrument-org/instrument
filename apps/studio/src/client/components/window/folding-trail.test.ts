import { describe, expect, it } from "vitest";

import { fitTrail } from "./folding-trail";

// Five folders, each a 16px mark, a 4px gap and a 100px name, 10px between
// parts: 640px whole.
const sizes = Array.from({ length: 5 }, () => ({
  gap: 4,
  markOnly: 16,
  name: 100,
}));
const fitAt = (width: number) =>
  fitTrail(sizes, {
    floor: 40,
    hasMark: sizes.map(() => true),
    parentFloor: 60,
    reserve: 0,
    separator: 10,
    width,
  })
    .map((fit) =>
      fit.kind === "cut" ? `cut ${Math.round(fit.width)}` : fit.kind,
    )
    .join(", ");

describe("fitTrail", () => {
  it.each([
    [700, "whole, whole, whole, whole, whole"],
    // Whole folders fold one at a time from the first's side, none cut.
    [600, "whole, folded, whole, whole, whole"],
    [500, "whole, folded, folded, whole, whole"],
    // Then the first.
    [420, "folded, folded, folded, whole, whole"],
    // Then the parent is cut, down to its floor.
    [300, "folded, folded, folded, cut 72, whole"],
    // Then it folds, and last of all the last name is cut.
    [250, "folded, folded, folded, folded, whole"],
    // At its floor, the head goes off the start.
    [150, "folded, folded, folded, folded, cut 40"],
    // With less room than its mark and floor take, it fits what there is.
    [50, "folded, folded, folded, folded, cut 30"],
  ])("at %ipx: %s", (width, expected) => {
    expect(fitAt(width)).toBe(expected);
  });

  it("never folds a part with no mark", () => {
    const fits = fitTrail(sizes, {
      floor: 40,
      hasMark: [false, true, true, true, true],
      parentFloor: 60,
      reserve: 0,
      separator: 10,
      width: 150,
    });
    expect(fits[0]?.kind).not.toBe("folded");
  });

  // The same folders with no marks: each an 8px pad and its name, folding
  // into one 20px ··· between two separators.
  const unmarked = sizes.map(() => ({ gap: 0, markOnly: 8, name: 100 }));
  it.each([
    [600, "whole, whole, whole, whole, whole"],
    // Each fold joins the one ···, which costs a separator less per fold.
    [500, "whole, folded, whole, whole, whole"],
    [400, "whole, folded, folded, whole, whole"],
    [300, "folded, folded, folded, whole, whole"],
    [230, "folded, folded, folded, cut 74, whole"],
    [180, "folded, folded, folded, folded, whole"],
    [100, "folded, folded, folded, folded, cut 62"],
  ])("with no marks, at %ipx: %s", (width, expected) => {
    expect(
      fitTrail(unmarked, {
        ellipsis: 20,
        floor: 40,
        hasMark: unmarked.map(() => false),
        parentFloor: 60,
        reserve: 0,
        separator: 10,
        width,
      })
        .map((fit) =>
          fit.kind === "cut" ? `cut ${Math.round(fit.width)}` : fit.kind,
        )
        .join(", "),
    ).toBe(expected);
  });
});
