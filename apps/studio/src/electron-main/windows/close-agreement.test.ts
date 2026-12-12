import { describe, expect, it } from "vitest";

import { closesWithoutAsking } from "./close-agreement";

describe("closesWithoutAsking", () => {
  // Windows and Linux: A answers to close while B's close made A the last
  // window, so the quit's prompt takes A's close, and the person cancels it.
  it("asks again on a later close after another reason took the answered one", () => {
    const agreed = new Set(["a"]);

    expect(closesWithoutAsking("a", agreed, true)).toBe(true);
    expect(closesWithoutAsking("a", agreed, false)).toBe(false);
  });

  it("lets the close that follows an answer through once", () => {
    const agreed = new Set(["a"]);

    expect(closesWithoutAsking("a", agreed, false)).toBe(true);
    expect(closesWithoutAsking("a", agreed, false)).toBe(false);
  });
});
