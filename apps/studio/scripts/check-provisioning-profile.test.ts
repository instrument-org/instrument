import { describe, expect, it } from "vitest";

import { profileMismatch } from "./check-provisioning-profile";

const entitlements = (appId: string) => ({
  "com.apple.application-identifier": appId,
  "com.apple.developer.team-identifier": "TEAM123456",
  "keychain-access-groups": ["TEAM123456.*"],
});

describe("profileMismatch", () => {
  it("passes a profile made for the bundle id", () => {
    expect(
      profileMismatch(
        entitlements("TEAM123456.com.oldhabit.instrument"),
        "com.oldhabit.instrument",
      ),
    ).toBeUndefined();
  });

  it.each([
    [
      entitlements("TEAM123456.com.finalpoint.instrument"),
      "it is made for TEAM123456.com.finalpoint.instrument, and this build signs as TEAM123456.com.oldhabit.instrument",
    ],
    [{}, "it names no App ID and team"],
    [null, "it names no App ID and team"],
  ])("refuses %j", (profile, reason) => {
    expect(profileMismatch(profile, "com.oldhabit.instrument")).toBe(reason);
  });
});
