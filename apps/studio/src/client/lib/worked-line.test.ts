import { describe, expect, it } from "vitest";

import { workedLine } from "./worked-line";

describe("workedLine", () => {
  it.each([
    [0, "Worked for 1s"],
    [430, "Worked for 1s"],
    [12_000, "Worked for 12s"],
    [95_000, "Worked for 1m 35s"],
  ])("reads %i ms as %s", (workedMs, line) => {
    expect(workedLine({ workedMs })).toBe(line);
  });

  it("prefers the summary", () => {
    expect(workedLine({ summary: "Read the lease", workedMs: 0 })).toBe(
      "Read the lease",
    );
  });
});
