import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";

import { type ScheduleRule } from "../../schemas/schedule";
import { nextRunTimes } from "./run-times";
import { runTitle, scheduleWords } from "./schedule-words";

if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const at = { start: "2026-12-07T08:00:00", timeZone: "America/New_York" };

describe("scheduleWords", () => {
  it.each<[string, Partial<ScheduleRule>, string]>([
    [
      "weekdays",
      {
        recurrenceRules: [
          {
            byDay: [
              { day: "fr" },
              { day: "mo" },
              { day: "th" },
              { day: "tu" },
              { day: "we" },
            ],
            frequency: "weekly",
          },
        ],
      },
      "Weekdays at 8:00 AM",
    ],
    [
      "the start's weekday",
      { recurrenceRules: [{ frequency: "weekly" }] },
      "Every Monday at 8:00 AM",
    ],
    [
      "every other week on two days",
      {
        recurrenceRules: [
          {
            byDay: [{ day: "th" }, { day: "mo" }],
            frequency: "weekly",
            interval: 2,
          },
        ],
      },
      "Every other week on Mondays and Thursdays at 8:00 AM",
    ],
    [
      "twice a day, ending after a count",
      { recurrenceRules: [{ byHour: [17, 8], count: 10, frequency: "daily" }] },
      "Every day at 8:00 AM and 5:00 PM, 10 times",
    ],
    [
      "every few hours until a date",
      {
        recurrenceRules: [
          { frequency: "hourly", interval: 3, until: "2027-01-10T00:00:00" },
        ],
      },
      "Every 3 hours, until Jan 10",
    ],
    [
      "the first Monday of each month",
      {
        recurrenceRules: [
          { byDay: [{ day: "mo", nthOfPeriod: 1 }], frequency: "monthly" },
        ],
      },
      "Monthly on the first Monday at 8:00 AM",
    ],
    [
      "days of the month",
      {
        recurrenceRules: [
          { byMonthDay: [15, 1, 22, 3, 12], frequency: "monthly" },
        ],
      },
      "Monthly on the 1st, 3rd, 12th, 15th and 22nd at 8:00 AM",
    ],
    ["once", {}, "Once, Dec 7 at 8:00 AM"],
    [
      "once, with the start named",
      { recurrenceOverrides: { "2026-12-07T08:00": { title: "vs. Atlanta" } } },
      "Once, Dec 7 at 8:00 AM",
    ],
    [
      "a list of dates whose start was skipped",
      {
        recurrenceOverrides: {
          "2026-12-07T08:00:00": { excluded: true },
          "2026-12-17T08:00:00": { title: "Panthers vs. Tampa Bay" },
        },
      },
      "Once, Dec 17 at 8:00 AM",
    ],
    [
      "a list of dates",
      {
        recurrenceOverrides: {
          "2026-12-17T08:00:00": { title: "Panthers vs. Tampa Bay" },
          "2027-01-03T08:00:00": {},
        },
      },
      "On 3 days at 8:00 AM",
    ],
    [
      "two rules",
      { recurrenceRules: [{ frequency: "daily" }, { frequency: "weekly" }] },
      "On a custom schedule",
    ],
  ])("says %s", (_case, rule, said) => {
    expect(scheduleWords({ ...at, ...rule })).toBe(said);
  });
});

describe("runTitle", () => {
  it("names a date its override names, however the key writes its seconds", () => {
    const rule: ScheduleRule = {
      ...at,
      recurrenceOverrides: {
        "2026-12-09T08:00": { title: "Panthers vs. Tampa Bay" },
      },
      recurrenceRules: [{ frequency: "daily" }],
    };
    const [today, tomorrow, named] = nextRunTimes(
      rule,
      Date.parse("2026-12-07T12:00:00Z"),
      3,
    );
    expect(
      [today, tomorrow, named].map((ms) => ms && runTitle(rule, ms)),
    ).toEqual([undefined, undefined, "Panthers vs. Tampa Bay"]);
  });
});
