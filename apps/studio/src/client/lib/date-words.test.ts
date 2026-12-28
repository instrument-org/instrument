import { beforeEach, describe, expect, it, vi } from "vitest";

const AT = new Date("2025-12-04T15:40:00");
const LATER = new Date("2026-12-24T09:00:00");

describe.each([
  ["US", ["3:40 PM", "Thu", "Dec 4", "Thu, Dec 4, 2025"]],
  ["DE", ["15:40", "Thu", "4 Dec", "Thu, 4 Dec 2025"]],
])("in region %s", (region, expected) => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("./display-locale", () => ({ displayLocale: `en-${region}` }));
  });

  it("writes times and days as the region does", async () => {
    const { dayOfYear, timeOfDay, weekday } = await import("./date-words");
    expect([
      timeOfDay(AT),
      weekday(AT, "short"),
      dayOfYear(AT, AT),
      dayOfYear(AT, LATER, { weekday: "short" }),
    ]).toEqual(expected);
  });
});
