import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";

import { type ScheduleRule } from "../../schemas/schedule";
import {
  hasEnd,
  lastRunTimeBetween,
  nextRunTimes,
  shortestGapMs,
} from "./run-times";

const ZONE = "America/New_York";

/** Epoch ms of a wall-clock time in New York. */
function at(local: string): number {
  return Temporal.PlainDateTime.from(local).toZonedDateTime(ZONE)
    .epochMilliseconds;
}

/** Run times as New York wall-clock times, for reading. */
function next(rule: Omit<ScheduleRule, "timeZone">, after: string, count = 6) {
  return nextRunTimes({ ...rule, timeZone: ZONE }, at(after), count).map((ms) =>
    Temporal.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(ZONE)
      .toString({ timeZoneName: "never" }),
  );
}

describe("nextRunTimes", () => {
  it("runs at the start and at each time an override adds", () => {
    expect(
      next(
        {
          recurrenceOverrides: {
            "2026-12-17T08:00:00": {},
            "2026-12-27T10:00:00": {},
          },
          start: "2026-12-13T10:00:00",
        },
        "2026-12-12T00:00",
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-13T10:00:00-05:00",
        "2026-12-17T08:00:00-05:00",
        "2026-12-27T10:00:00-05:00",
      ]
    `);
  });

  it("runs on the weekdays and hours a daily rule names", () => {
    expect(
      next(
        {
          recurrenceRules: [
            {
              byDay: ["mo", "tu", "we", "th", "fr"].map((day) => ({
                day: day as "mo",
              })),
              byHour: [9, 13, 17],
              frequency: "daily",
            },
          ],
          start: "2026-12-07T09:00:00",
        },
        "2026-12-11T12:00",
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-11T13:00:00-05:00",
        "2026-12-11T17:00:00-05:00",
        "2026-12-14T09:00:00-05:00",
        "2026-12-14T13:00:00-05:00",
        "2026-12-14T17:00:00-05:00",
        "2026-12-15T09:00:00-05:00",
      ]
    `);
  });

  it("finds the last Friday of each month", () => {
    expect(
      next(
        {
          recurrenceRules: [
            { byDay: [{ day: "fr", nthOfPeriod: -1 }], frequency: "monthly" },
          ],
          start: "2026-12-25T17:00:00",
        },
        "2026-12-01T00:00",
        4,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-25T17:00:00-05:00",
        "2027-01-29T17:00:00-05:00",
        "2027-02-26T17:00:00-05:00",
        "2027-03-26T17:00:00-04:00",
      ]
    `);
  });

  it("picks one of each period's times by its position", () => {
    // The last weekday of the month.
    expect(
      next(
        {
          recurrenceRules: [
            {
              byDay: ["mo", "tu", "we", "th", "fr"].map((day) => ({
                day: day as "mo",
              })),
              bySetPosition: [-1],
              frequency: "monthly",
            },
          ],
          start: "2027-01-29T09:00:00",
        },
        "2027-01-01T00:00",
        3,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2027-01-29T09:00:00-05:00",
        "2027-02-26T09:00:00-05:00",
        "2027-03-31T09:00:00-04:00",
      ]
    `);
  });

  it("stops at the rule's last date", () => {
    expect(
      next(
        {
          recurrenceRules: [
            {
              frequency: "minutely",
              interval: 5,
              until: "2026-12-12T15:00:00",
            },
          ],
          start: "2026-12-12T14:45:00",
        },
        "2026-12-12T14:46",
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-12T14:50:00-05:00",
        "2026-12-12T14:55:00-05:00",
        "2026-12-12T15:00:00-05:00",
      ]
    `);
  });

  it("stops after the rule's count, the start among them", () => {
    expect(
      next(
        {
          recurrenceRules: [{ count: 3, frequency: "weekly" }],
          start: "2026-12-07T08:00:00",
        },
        "2026-12-01T00:00",
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-07T08:00:00-05:00",
        "2026-12-14T08:00:00-05:00",
        "2026-12-21T08:00:00-05:00",
      ]
    `);
  });

  it("keeps the wall-clock time across a change to daylight saving", () => {
    expect(
      next(
        {
          recurrenceRules: [{ frequency: "daily" }],
          start: "2027-03-01T08:00:00",
        },
        "2027-03-13T09:00",
        2,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2027-03-14T08:00:00-04:00",
        "2027-03-15T08:00:00-04:00",
      ]
    `);
  });

  it("runs a time the clock skips at the time after the gap", () => {
    expect(
      next(
        {
          recurrenceRules: [{ frequency: "daily" }],
          start: "2027-03-12T02:30:00",
        },
        "2027-03-13T03:00",
        2,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2027-03-14T03:30:00-04:00",
        "2027-03-15T02:30:00-04:00",
      ]
    `);
  });

  it("leaves out a time an override drops and times an excluded rule makes", () => {
    expect(
      next(
        {
          excludedRecurrenceRules: [
            { byDay: [{ day: "we" }], frequency: "weekly" },
          ],
          recurrenceOverrides: { "2026-12-08T08:00": { excluded: true } },
          recurrenceRules: [{ frequency: "daily" }],
          start: "2026-12-07T08:00:00",
        },
        "2026-12-07T09:00",
        3,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-10T08:00:00-05:00",
        "2026-12-11T08:00:00-05:00",
        "2026-12-12T08:00:00-05:00",
      ]
    `);
  });

  it("finds the next run of a rule that began years before", () => {
    expect(
      next(
        {
          recurrenceRules: [
            { byDay: [{ day: "mo" }], frequency: "weekly", interval: 2 },
          ],
          start: "2020-01-06T08:00:00",
        },
        "2026-12-07T09:00",
        2,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-12-14T08:00:00-05:00",
        "2026-12-28T08:00:00-05:00",
      ]
    `);
  });

  it("finds the yearly day in each year that has it", () => {
    expect(
      next(
        {
          recurrenceRules: [{ frequency: "yearly" }],
          start: "2024-02-29T08:00:00",
        },
        "2024-03-01T00:00",
        2,
      ),
    ).toMatchInlineSnapshot(`
      [
        "2028-02-29T08:00:00-05:00",
        "2032-02-29T08:00:00-05:00",
      ]
    `);
  });

  it("keeps run times in order, each once, over a time the clock skips", () => {
    const rule = {
      recurrenceOverrides: {
        "2027-03-14T03:00:00": {},
        "2027-03-14T03:30:00": {},
        "2027-03-14T05:00:00": {},
      },
      start: "2027-03-14T02:30:00",
      timeZone: ZONE,
    };
    const from = at("2027-03-14T00:00");
    expect(nextRunTimes(rule, from, 6)).toEqual([
      at("2027-03-14T03:00"),
      at("2027-03-14T03:30"),
      at("2027-03-14T05:00"),
    ]);
  });
});

describe("lastRunTimeBetween", () => {
  it("is the latest run in the span, for a catch-up", () => {
    const rule: ScheduleRule = {
      recurrenceRules: [{ frequency: "daily" }],
      start: "2026-12-01T08:00:00",
      timeZone: ZONE,
    };
    expect(
      lastRunTimeBetween(rule, at("2026-12-03T00:00"), at("2026-12-05T12:00")),
    ).toBe(at("2026-12-05T08:00"));
    expect(
      lastRunTimeBetween(rule, at("2026-12-05T09:00"), at("2026-12-05T12:00")),
    ).toBeUndefined();
  });
});

describe("hasEnd and shortestGapMs", () => {
  it("say whether a schedule ends and how close its runs come", () => {
    const every5: ScheduleRule = {
      recurrenceRules: [{ frequency: "minutely", interval: 5 }],
      start: "2026-12-12T14:45:00",
      timeZone: ZONE,
    };
    expect(hasEnd(every5)).toBe(false);
    expect(shortestGapMs(every5, at("2026-12-12T14:00"), 50)).toBe(300_000);
    expect(
      hasEnd({
        ...every5,
        recurrenceRules: [{ count: 10, frequency: "minutely", interval: 5 }],
      }),
    ).toBe(true);
  });
});
