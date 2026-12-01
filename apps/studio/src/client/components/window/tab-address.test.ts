import { describe, expect, it } from "vitest";

import { sameAddress } from "./tab-address";

describe("sameAddress", () => {
  it.each([
    [
      "file:///Users/mac-user/Q&A,%20notes.html",
      "file:///Users/mac-user/Q%26A%2C%20notes.html",
      true,
    ],
    [
      "file:///Users/mac-user/The%20page.html",
      "file:///Users/mac-user/The%20page.html#top",
      true,
    ],
    [
      "file:///Users/mac-user/w.html?frame=2",
      "file:///Users/mac-user/w.html?frame=3",
      false,
    ],
    ["file:///Users/mac-user/a.html", "file:///Users/mac-user/b.html", false],
    ["https://example.com/a/", "https://example.com/a", true],
    ["https://example.com/a?x=1", "https://example.com/a?x=2", false],
  ])("%s and %s: %s", (a, b, same) => {
    expect(sameAddress(a, b)).toBe(same);
  });

  it("matches nothing for a tab with no address", () => {
    expect(sameAddress(undefined, "file:///Users/mac-user/a.html")).toBe(false);
  });
});
