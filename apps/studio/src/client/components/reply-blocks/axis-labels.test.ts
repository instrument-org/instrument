import { describe, expect, it } from "vitest";

import { axisLabelLayout } from "./axis-labels";

const shownOf = (widths: number[], plotWidth: number) =>
  axisLabelLayout(widths, plotWidth).shown.flatMap((on, index) =>
    on ? [index] : [],
  );

describe("axisLabelLayout", () => {
  it("shows every label where all fit", () => {
    expect(shownOf([30, 30, 30, 30], 400)).toEqual([0, 1, 2, 3]);
  });

  it("skips labels evenly, counting back from the last, where wide ones would touch", () => {
    // Six points 75px apart, labels as wide as "Dec 9 afternoon".
    expect(shownOf([60, 45, 90, 100, 115, 30], 450)).toEqual([1, 3, 5]);
  });

  it("keeps the end labels inside the plot", () => {
    const { left } = axisLabelLayout([60, 60, 60], 120);
    expect(left).toEqual([0, 30, 60]);
  });

  it("shows the last alone where no two fit", () => {
    expect(shownOf([200, 200, 200], 300)).toEqual([2]);
  });
});
