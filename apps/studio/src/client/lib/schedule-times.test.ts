import { nextRunTimes, type Schedule } from "@instrument-org/workspace/client";
import { Temporal } from "temporal-polyfill";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runTimeWords } from "@/shared/run-time-words";

import {
  comingRuns,
  howOftenWords,
  missedAtWords,
  missedElsewhereCaption,
  missedTitle,
  runCaption,
  shortRunTime,
  skipLabel,
  stoppedTitle,
  waitingCaption,
} from "./schedule-times";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

/** Monday, Dec 7, 2026, at a time of day on this computer. */
const dec7 = (hour: number, minute = 0) =>
  new Date(2026, 11, 7, hour, minute).getTime();
const day = (date: number, hour: number) =>
  new Date(2026, 11, date, hour).getTime();
const now = dec7(10);

describe("missedTitle", () => {
  it.each([
    ["one run", dec7(8), dec7(8), "today at 8:00 AM"],
    ["several on one day", dec7(6), dec7(9), "today from 6:00 AM to 9:00 AM"],
    ["several over days", day(3, 8), day(6, 8), "Thursday to yesterday"],
  ])("says %s", (_case, first, last, when) => {
    expect(missedTitle({ first, last }, now)).toBe(`Didn’t run ${when}`);
  });
});

describe("stoppedTitle", () => {
  it.each([
    ["partway", true, "Stopped partway today at 8:00 AM"],
    ["before it did anything", undefined, "Stopped today at 8:00 AM"],
  ])("says when a run stopped %s", (_case, partway, said) => {
    expect(stoppedTitle({ last: dec7(8), partway }, now)).toBe(said);
  });
});

describe("skipLabel", () => {
  it.each([
    ["by its day", day(8, 8), day(9, 8), "Skip Tomorrow"],
    ["the last run by its day", dec7(15), undefined, "Skip Today"],
    [
      "by its time too where another run comes that day",
      dec7(15),
      dec7(16),
      "Skip Today at 3:00 PM",
    ],
  ])("names the next run %s", (_case, next, after, said) => {
    expect(skipLabel({ after, next, now })).toBe(said);
  });
});

describe("howOftenWords", () => {
  type Rule = NonNullable<Schedule["rule"]["recurrenceRules"]>[number];
  const on = (...days: NonNullable<Rule["byDay"]>[number]["day"][]) =>
    days.map((each) => ({ day: each }));
  it.each<[Rule, string]>([
    [{ frequency: "daily" }, "Daily"],
    [
      { byDay: on("mo", "tu", "we", "th", "fr"), frequency: "weekly" },
      "Weekdays",
    ],
    [{ byDay: on("mo"), frequency: "weekly" }, "Weekly"],
    [{ byMonthDay: [1], frequency: "monthly" }, "Monthly"],
    [{ frequency: "daily", interval: 2 }, "Every 2 days at 8:00 AM"],
    [
      { byHour: [8, 17], frequency: "daily" },
      "Every day at 8:00 AM and 5:00 PM",
    ],
    [
      { byDay: on("mo", "th"), frequency: "weekly" },
      "Mondays and Thursdays at 8:00 AM",
    ],
  ])("reads %j as %s", (each, words) => {
    expect(
      howOftenWords({
        recurrenceRules: [each],
        start: "2026-12-07T08:00:00",
        timeZone: "UTC",
      }),
    ).toBe(words);
  });
});

describe("missedElsewhereCaption", () => {
  it.each([
    ["Sam’s iMac", 4, "Sam’s iMac missed the last 4 runs"],
    ["another computer", 1, "Another computer missed the last run"],
  ])("says of %s, %i missed", (computer, missed, said) => {
    expect(missedElsewhereCaption(computer, missed)).toBe(said);
  });
});

describe("missedAtWords", () => {
  it.each([
    ["today", dec7(8), "at 8:00 AM"],
    ["another day", day(6, 8), "yesterday at 8:00 AM"],
  ])("says %s", (_case, at, said) => {
    expect(missedAtWords(at, now)).toBe(said);
  });
});

describe("runTimeWords", () => {
  it.each([
    ["today", dec7(17), "Today at 5:00 PM"],
    ["tomorrow", day(8, 8), "Tomorrow at 8:00 AM"],
    ["this week", day(10, 9), "Thursday at 9:00 AM"],
    ["a week out", day(14, 9), "Mon, Dec 14 at 9:00 AM"],
    [
      "next year",
      new Date(2027, 0, 3, 9).getTime(),
      "Sun, Jan 3, 2027 at 9:00 AM",
    ],
  ])("says %s", (_case, at, said) => {
    expect(runTimeWords(at, now, "en-US")).toBe(said);
  });

  it("writes the time and date as the region does", () => {
    expect(runTimeWords(day(14, 15), now, "en-DE")).toMatchInlineSnapshot(
      `"Mon, 14 Dec at 15:00"`,
    );
  });
});

it("moves on to the run after as each passes, and back with the clock", () => {
  const rule = {
    recurrenceRules: [{ count: 3, frequency: "daily" as const }],
    start: "2026-12-08T08:00:00",
    timeZone: "UTC",
  };
  const at = (date: number, hour: number) => Date.UTC(2026, 11, date, hour);
  // The first again last: the clock set back from after the last run.
  for (const [clock, count] of [
    [at(7, 10), 1],
    [at(7, 11), 2],
    [at(8, 8), 2],
    [at(9, 9), 2],
    [at(11, 9), 2],
    [at(7, 10), 2],
  ] as const) {
    expect(comingRuns(rule, clock, count)).toEqual(
      nextRunTimes(rule, clock, count),
    );
  }
});

describe("shortRunTime", () => {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  // By name, since on Windows a process keeps the last zone `TZ` named once
  // the variable is gone.
  afterEach(() => {
    vi.stubEnv("TZ", timeZone);
  });

  it("says Tomorrow the day London's clocks go forward", () => {
    vi.stubEnv("TZ", "Europe/London");
    const sunday = new Date(2027, 2, 28, 10).getTime();
    const monday = new Date(2027, 2, 29, 8).getTime();
    expect(shortRunTime(monday, sunday)).toBe("Tomorrow");
  });
});

describe("waitingCaption", () => {
  const next = day(8, 8);
  it.each([
    [
      "the next run",
      { isLast: false, next, paused: false },
      "Tomorrow at 8:00 AM",
    ],
    [
      "the last one",
      { isLast: true, next, paused: false },
      "Last one tomorrow at 8:00 AM",
    ],
    [
      "another computer",
      { computer: "Sam’s Mac mini", isLast: false, next, paused: false },
      "Tomorrow at 8:00 AM on Sam’s Mac mini",
    ],
    ["paused", { isLast: false, next, paused: true }, "Paused"],
    [
      "paused on another computer",
      { computer: "Sam’s Mac mini", isLast: false, next, paused: true },
      "Paused on Sam’s Mac mini",
    ],
  ])("says %s", (_case, state, said) => {
    expect(waitingCaption({ ...state, now })).toBe(said);
  });
});

describe("runCaption", () => {
  const run = {
    by: "schedule",
    name: "Weekday pricing check",
    timeZone: "America/New_York",
  } as const;
  it.each([
    ["Run Now", { ...run, by: "person" as const }, dec7(9), "Started by you"],
    ["a run on time", { ...run, due: dec7(8) }, dec7(8, 2), undefined],
    ["a late run", { ...run, due: dec7(8) }, dec7(9, 42), "Due at 8:00 AM."],
    [
      "a run late from the day before",
      { ...run, due: day(6, 8) },
      dec7(9),
      "Due yesterday at 8:00 AM.",
    ],
    [
      "a late run that skipped days",
      { ...run, due: dec7(8), skipped: [day(4, 8), day(3, 8)] },
      dec7(9, 42),
      "Due at 8:00 AM. Skipped Friday and Thursday.",
    ],
    [
      "a run that skipped an earlier one today",
      { ...run, due: dec7(9), skipped: [dec7(8)] },
      dec7(9),
      "Skipped 8:00 AM.",
    ],
    [
      "a run that skipped many",
      { ...run, due: dec7(9), skipped: [1, 2, 3, 4].map((hour) => dec7(hour)) },
      dec7(9),
      "Skipped 4 runs.",
    ],
  ])("says %s", (_case, data, ranAt, said) => {
    expect(runCaption(data, ranAt, now)).toBe(said);
  });
});
