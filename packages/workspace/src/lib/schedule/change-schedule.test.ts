import { describe, expect, it } from "vitest";

import { DeviceIdSchema } from "../../schemas/device-id";
import { type Schedule } from "../../schemas/schedule";
import { changedSchedule } from "./change-schedule";
import { nextRunTimes } from "./run-times";

const schedule: Schedule = {
  name: "Every day at 8:00 AM",
  paused: false,
  rule: {
    recurrenceRules: [{ frequency: "daily" }],
    start: "2026-12-07T08:00:00",
    timeZone: "America/New_York",
  },
  runsOn: DeviceIdSchema.parse("dev_00000001"),
};

const runs = (rule: Schedule["rule"]) =>
  nextRunTimes(rule, Date.parse("2026-12-07T14:00:00Z"), 2).map((ms) =>
    new Date(ms).toISOString(),
  );

describe("changedSchedule", () => {
  it("skips one run time, leaving the ones after it", () => {
    const [first] = nextRunTimes(
      schedule.rule,
      Date.parse("2026-12-07T14:00:00Z"),
      1,
    );
    const skipped = changedSchedule(schedule, { at: first ?? 0, kind: "skip" });
    expect(skipped?.rule.recurrenceOverrides).toEqual({
      "2026-12-08T08:00:00": { excluded: true },
    });
    expect(runs(schedule.rule)).toEqual([
      "2026-12-08T13:00:00.000Z",
      "2026-12-09T13:00:00.000Z",
    ]);
    expect(skipped && runs(skipped.rule)).toEqual([
      "2026-12-09T13:00:00.000Z",
      "2026-12-10T13:00:00.000Z",
    ]);
  });

  it("puts back a stopped schedule only while the chat has none", () => {
    const restore = { kind: "restore", schedule } as const;
    const setSince = { ...schedule, name: "Every Monday" };
    expect(changedSchedule(null, restore)).toBe(schedule);
    expect(changedSchedule(setSince, restore)).toBe(setSince);
  });
});
