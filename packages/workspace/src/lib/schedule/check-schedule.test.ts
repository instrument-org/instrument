import { describe, expect, it } from "vitest";

import { checkScheduleRule } from "./check-schedule";

const NOW = Date.UTC(2026, 11, 12, 19, 0);

function check(rule: object) {
  const result = checkScheduleRule(JSON.stringify(rule), NOW);
  return "error" in result ? result.error : "ok";
}

const zone = { timeZone: "America/New_York" };

describe("checkScheduleRule", () => {
  it.each([
    [
      "a field no schedule has",
      {
        ...zone,
        recurrenceRules: [{ bySecond: [0], frequency: "daily" }],
        start: "2026-12-13T08:00:00",
      },
      "a schedule has no recurrenceRules.0.bySecond",
    ],
    [
      "a zone that is not one",
      { start: "2026-12-13T08:00:00", timeZone: "Mars/Olympus" },
      "is not a time zone",
    ],
    [
      "a date the calendar doesn't have",
      { ...zone, start: "2027-02-30T08:00:00" },
      "start: a date and time that exists",
    ],
    [
      "a rule no year has a date for",
      {
        ...zone,
        recurrenceRules: [
          { byMonth: ["2"], byMonthDay: [30], frequency: "yearly" },
        ],
        start: "2026-01-01T08:00:00",
      },
      "no run after now",
    ],
    [
      "no run left",
      { ...zone, start: "2026-12-01T08:00:00" },
      "no run after now",
    ],
    [
      "runs under 5 minutes apart",
      {
        ...zone,
        recurrenceRules: [{ count: 20, frequency: "minutely", interval: 2 }],
        start: "2026-12-12T14:30:00",
      },
      "no closer than 5 minutes",
    ],
    [
      "runs more than hourly with no end",
      {
        ...zone,
        recurrenceRules: [{ frequency: "minutely", interval: 30 }],
        start: "2026-12-12T14:30:00",
      },
      "needs an end",
    ],
    [
      "a rule that runs every minute only from February, past the first runs read",
      {
        recurrenceRules: [
          { frequency: "hourly" },
          { byMonth: ["2"], frequency: "minutely" },
        ],
        start: "2026-12-13T00:00:00",
        timeZone: "UTC",
      },
      "no closer than 5 minutes",
    ],
  ])("refuses %s", (_case, rule, said) => {
    expect(check(rule)).toContain(said);
  });

  it("takes a frequent schedule that ends, and an hourly one that doesn't", () => {
    expect(
      check({
        ...zone,
        recurrenceRules: [
          { frequency: "minutely", interval: 5, until: "2026-12-12T18:00:00" },
        ],
        start: "2026-12-12T14:45:00",
      }),
    ).toBe("ok");
    expect(
      check({
        ...zone,
        recurrenceRules: [{ frequency: "hourly" }],
        start: "2026-12-12T14:00:00",
      }),
    ).toBe("ok");
  });

  it("refuses words that are not JSON", () => {
    expect(checkScheduleRule("every day at 8", NOW)).toEqual({
      error: "the rule is not JSON.",
    });
  });
});
