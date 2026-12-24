import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";

import { type ScheduleRule, type Weekday } from "../../schemas/schedule";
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
      "every other year",
      { recurrenceRules: [{ frequency: "yearly", interval: 2 }] },
      "Every 2 years on Dec 7 at 8:00 AM",
    ],
    [
      "every hour of the working day",
      {
        recurrenceRules: [{ byHour: [9, 10, 11, 12], frequency: "hourly" }],
      },
      "On a custom schedule",
    ],
    [
      "twice an hour",
      { recurrenceRules: [{ byMinute: [0, 30], frequency: "hourly" }] },
      "On a custom schedule",
    ],
    [
      "every other day, weekdays only",
      {
        recurrenceRules: [
          { byDay: [{ day: "mo" }], frequency: "daily", interval: 2 },
        ],
      },
      "On a custom schedule",
    ],
    [
      "each day of a month's first two",
      { recurrenceRules: [{ byMonthDay: [1, 2], frequency: "daily" }] },
      "On a custom schedule",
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
    expect(scheduleWords({ ...at, ...rule }, "en-US")).toBe(said);
  });

  it("writes times and dates as the region does, with the zone after the time", () => {
    const once = { ...at, start: "2026-12-13T15:40:00" };
    expect(
      scheduleWords(once, "en-DE", {
        at: Date.parse("2026-12-07T14:00:00Z"),
        timeZone: "Europe/Berlin",
      }),
    ).toMatchInlineSnapshot(`"Once, 13 Dec at 15:40 New York time"`);
  });
});

describe("scheduleWords on a computer in another zone", () => {
  const weekdays: ScheduleRule = {
    recurrenceRules: [
      {
        byDay: ["mo", "tu", "we", "th", "fr"].map((day) => ({
          day: day as Weekday,
        })),
        frequency: "weekly",
      },
    ],
    start: "2026-12-07T08:00:00",
    timeZone: "America/Chicago",
  };
  const readAt = Date.parse("2026-12-07T14:00:00Z");
  it.each<[string, ScheduleRule, string, string]>([
    ["the same zone", weekdays, "America/Chicago", "Weekdays at 8:00 AM"],
    [
      "another zone with the same clock",
      weekdays,
      "America/Mexico_City",
      "Weekdays at 8:00 AM",
    ],
    [
      "another clock",
      weekdays,
      "America/Los_Angeles",
      "Weekdays at 8:00 AM Chicago time",
    ],
    [
      "a city of two words",
      { ...weekdays, timeZone: "America/New_York" },
      "America/Los_Angeles",
      "Weekdays at 8:00 AM New York time",
    ],
    [
      "a zone with no city",
      { ...weekdays, timeZone: "UTC" },
      "America/Los_Angeles",
      "Weekdays at 8:00 AM UTC",
    ],
    [
      "an Etc zone",
      { ...weekdays, timeZone: "Etc/GMT+5" },
      "America/Los_Angeles",
      "Weekdays at 8:00 AM GMT-5",
    ],
    [
      "a rule that ends",
      {
        ...weekdays,
        recurrenceRules: [
          { frequency: "hourly", interval: 3, until: "2027-01-10T00:00:00" },
        ],
      },
      "America/Los_Angeles",
      "Every 3 hours, Chicago time, until Jan 10",
    ],
  ])("says %s", (_case, rule, timeZone, said) => {
    expect(scheduleWords(rule, "en-US", { at: readAt, timeZone })).toBe(said);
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
