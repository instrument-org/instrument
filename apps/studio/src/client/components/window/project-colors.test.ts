import { isProjectIconName } from "@instrument-org/shared/project-marks";
import { describe, expect, it } from "vitest";

import { starterColor, starterIcon } from "./project-colors";

describe("starterColor", () => {
  it.each([
    { expected: "#99ce9a", taken: [] },
    { expected: "#78d1c0", taken: ["feather"] },
    { expected: "#f2a7a6", taken: Array.from({ length: 13 }, () => "feather") },
  ])("gives $expected after $taken.length", ({ expected, taken }) => {
    expect(starterColor(taken)).toBe(expected);
  });
});

describe("starterIcon", () => {
  it.each([
    { expected: "feather", taken: [] },
    { expected: "microscope", taken: ["feather"] },
    { expected: "feather", taken: ["microscope", "books"] },
    { expected: "needle", taken: ["feather", "microscope", "books"] },
  ])("gives $expected when $taken are worn", ({ expected, taken }) => {
    expect(starterIcon(taken)).toBe(expected);
  });

  it("gives only icons the app draws", () => {
    const given: string[] = [];
    for (let each = 0; each < 30; each += 1) {
      given.push(starterIcon(given));
    }
    expect(given.every((icon) => isProjectIconName(icon))).toBe(true);
    expect(new Set(given.slice(0, 23)).size).toBe(23);
    expect(given[23]).toBe("feather");
  });
});
