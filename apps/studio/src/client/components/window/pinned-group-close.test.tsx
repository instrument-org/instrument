import { describe, expect, it } from "vitest";

import { PINNED_GROUP_CLOSE_MS, pinnedGroupCloses } from "./pinned-group-close";

describe("pinnedGroupCloses", () => {
  it("closes on the second press for the same group in time", () => {
    const closes = pinnedGroupCloses();
    expect(closes("a", 0)).toBe(false);
    expect(closes("a", PINNED_GROUP_CLOSE_MS)).toBe(true);
    // The close used the second press up, so the next one asks again.
    expect(closes("a", PINNED_GROUP_CLOSE_MS + 1)).toBe(false);
  });

  it("asks again after the time runs out", () => {
    const closes = pinnedGroupCloses();
    expect(closes("a", 0)).toBe(false);
    expect(closes("a", PINNED_GROUP_CLOSE_MS + 1)).toBe(false);
    expect(closes("a", PINNED_GROUP_CLOSE_MS + 2)).toBe(true);
  });

  it("asks again for another group", () => {
    const closes = pinnedGroupCloses();
    expect(closes("a", 0)).toBe(false);
    expect(closes("b", 1)).toBe(false);
    expect(closes("b", 2)).toBe(true);
  });
});
