import { expect, it } from "vitest";

import { usageWindows } from "./fetch-usage";

const RESETS_AT = "2026-12-20T17:00:00Z";
const used = (utilization: null | number) => ({
  resets_at: RESETS_AT,
  utilization,
});
const labels = (limits: Parameters<typeof usageWindows>[0]) =>
  usageWindows(limits).map((window) => `${window.label} ${window.used}`);

it("reads a model's own week beside the account's, and leaves out a limit with no use known", () => {
  expect(
    labels({
      five_hour: used(12),
      model_scoped: [{ display_name: "Fable", ...used(30) }],
      seven_day: used(40),
      seven_day_opus: used(100),
      seven_day_sonnet: used(null),
    }),
  ).toEqual(["5-hour 12", "Weekly 40", "Opus weekly 100", "Fable weekly 30"]);
});

it("reads a week the list names too only once", () => {
  expect(
    labels({
      model_scoped: [{ display_name: "Opus", ...used(100) }],
      seven_day_opus: used(99),
    }),
  ).toEqual(["Opus weekly 100"]);
});
