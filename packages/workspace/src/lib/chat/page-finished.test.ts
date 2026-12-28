import { describe, expect, it } from "vitest";

import { saysFinished } from "./page-finished";

describe("saysFinished", () => {
  it.each([
    ["The orders are up.\nfinished", true],
    ["The orders are up.\n**Finished.**", true],
    ["A code is still asked for.\nwaiting", false],
    ["They have not finished", false],
    ["", false],
  ])("reads %j as %s", (answer, says) => {
    expect(saysFinished(answer)).toBe(says);
  });
});
