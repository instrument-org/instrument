import { describe, expect, it } from "vitest";

import { isUsageLimitText, usageLimitTextResetsAt } from "./usage-limit-text";

const NOW = new Date("2026-12-17T19:00:00Z");

describe("usageLimitTextResetsAt", () => {
  it.each([
    {
      expected: "2026-12-18T11:00:00.000Z",
      name: "a time already past today, tomorrow",
      text: "You've hit your weekly limit · resets 11am (UTC)",
    },
    {
      expected: "2026-12-17T20:30:00.000Z",
      name: "a time later today, in its own zone",
      text: "You’ve hit your session limit · resets 3:30pm (America/New_York)",
    },
    {
      expected: "2026-12-20T17:00:00.000Z",
      name: "a date",
      text: "You've hit your Opus limit · resets Dec 20, 5pm (UTC)",
    },
    {
      expected: "2027-01-02T09:00:00.000Z",
      name: "a date early next year",
      text: "You've hit your weekly limit · resets Jan 2, 9am (UTC)",
    },
  ])("reads $name", ({ expected, text }) => {
    expect(isUsageLimitText(text)).toBe(true);
    const resetsAt = usageLimitTextResetsAt(text, NOW);
    expect(resetsAt && new Date(resetsAt * 1000).toISOString()).toBe(expected);
  });

  it.each([
    "You've hit your monthly spend limit · /usage-credits to raise it",
    "API Error: 429 rate_limit_error",
  ])("reads no usage limit in %s", (text) => {
    expect(isUsageLimitText(text)).toBe(false);
    expect(usageLimitTextResetsAt(text, NOW)).toBeUndefined();
  });

  it("names no reset in a zone this computer does not know", () => {
    expect(
      usageLimitTextResetsAt(
        "You've hit your weekly limit · resets 11am (Nowhere/Atlantis)",
        NOW,
      ),
    ).toBeUndefined();
  });
});
