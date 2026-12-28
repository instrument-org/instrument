import { describe, expect, it } from "vitest";

import { readRetryAfterMs } from "./retry-after";

describe("readRetryAfterMs", () => {
  const now = Date.parse("2026-11-16T12:00:00Z");

  it.each<[string, Record<string, string>, number | undefined]>([
    ["no header", {}, undefined],
    ["seconds", { "retry-after": "20" }, 20_000],
    [
      "milliseconds ahead of seconds",
      { "retry-after": "20", "retry-after-ms": "1500" },
      1500,
    ],
    ["a date", { "retry-after": "Mon, 16 Nov 2026 12:01:30 GMT" }, 90_000],
    [
      "a date already past",
      { "retry-after": "Mon, 16 Nov 2026 11:00:00 GMT" },
      0,
    ],
    ["neither", { "retry-after": "soon" }, undefined],
  ])("reads %s", (_name, headers, expected) => {
    expect(readRetryAfterMs(new Headers(headers), now)).toBe(expected);
  });
});
