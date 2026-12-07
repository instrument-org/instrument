import { describe, expect, it } from "vitest";

import { readRunVerdict } from "./run-verdict";

describe("readRunVerdict", () => {
  it("reads the reason, then the word on its own line", () => {
    expect(
      readRunVerdict(
        "The reply says it will retry after the rate limit, but nothing is running.\n\nStalled.",
      ),
    ).toEqual({
      reason:
        "The reply says it will retry after the rate limit, but nothing is running.",
      verdict: "stalled",
    });
  });

  it("reads nothing from an answer whose last line is not a verdict", () => {
    expect(
      readRunVerdict("Waiting on the person.\nThe run looks waiting to me."),
    ).toBeUndefined();
  });
});
