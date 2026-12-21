import { describe, expect, it } from "vitest";

import { shouldTellPhone } from "./phone-notices";

describe("shouldTellPhone", () => {
  it.each([
    ["the person is at this computer", false, "active", false],
    ["they sent the turn from another device", true, "active", true],
    ["they stepped away", false, "idle", true],
    ["the screen is locked", false, "locked", true],
  ] as const)("when %s", (_label, askedElsewhere, idleState, told) => {
    expect(shouldTellPhone({ askedElsewhere, idleState })).toBe(told);
  });
});
