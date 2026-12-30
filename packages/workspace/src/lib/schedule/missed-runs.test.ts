import { Temporal } from "temporal-polyfill";
import { expect, it } from "vitest";

import { missedRuns } from "./missed-runs";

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
