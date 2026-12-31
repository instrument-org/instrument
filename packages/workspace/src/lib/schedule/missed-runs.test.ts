import { Temporal } from "temporal-polyfill";
import { expect, it } from "vitest";

import { missedElsewhere, missedRuns } from "./missed-runs";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const at = (time: string) => Date.parse(`${time}-05:00`);

it("finds the first and the last run of a weekly schedule missed for five weeks", () => {
  expect(
    missedRuns({
      after: at("2026-11-02T08:00:00"),
      launchedAt: at("2026-12-14T07:59:59"),
      rule: {
        recurrenceRules: [{ byDay: [{ day: "mo" }], frequency: "weekly" }],
        start: "2026-11-02T08:00:00",
        timeZone: "America/New_York",
      },
    }),
  ).toEqual({
    first: at("2026-11-09T08:00:00"),
    last: at("2026-12-07T08:00:00"),
  });
});

it("counts a run time at the very moment the app opened, which the scheduler leaves", () => {
  const start = at("2026-12-07T08:00:00");
  const rule = { start: "2026-12-07T08:00:00", timeZone: "America/New_York" };
  expect(missedRuns({ after: 0, launchedAt: start, rule })).toEqual({
    first: start,
    last: start,
  });
  expect(missedRuns({ after: 0, launchedAt: start - 1, rule })).toBeUndefined();
});

it.each([
  ["each run time since the last run", {}, 4],
  [
    "none its computer may still tell of",
    { now: at("2026-12-08T08:10:00") },
    0,
  ],
  [
    "none from while the chat was archived",
    {
      archivedSpans: [
        { from: at("2026-12-08T12:00:00"), to: at("2026-12-10T12:00:00") },
      ],
    },
    2,
  ],
  ["no more than 99", { now: at("2027-12-01T12:00:00") }, 99],
])("counts %s as missed on another computer", (_case, given, missed) => {
  expect(
    missedElsewhere({
      after: at("2026-12-07T08:05:00"),
      now: at("2026-12-11T12:00:00"),
      rule: {
        recurrenceRules: [{ frequency: "daily" }],
        start: "2026-12-01T08:00:00",
        timeZone: "America/New_York",
      },
      ...given,
    })?.missed ?? 0,
  ).toBe(missed);
});
