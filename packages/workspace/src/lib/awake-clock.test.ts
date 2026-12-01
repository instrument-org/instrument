import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sleptLine } from "../model-text/notes/slept-line";
import {
  awakeMs,
  noteTick,
  resetAwakeClock,
  sleepsBetween,
} from "./awake-clock";

// Local times, so the sentence reads the same in any time zone.
const at = (hours: number, minutes: number, seconds = 0) =>
  new Date(2026, 11, 1, hours, minutes, seconds).getTime();

describe("awake clock", () => {
  beforeEach(() => {
    resetAwakeClock();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("leaves a gap between ticks out of awake time", () => {
    vi.setSystemTime(at(18, 28));
    noteTick(at(18, 10));
    noteTick(at(18, 10, 30));
    noteTick(at(18, 28));
    expect(awakeMs(at(18, 10), at(18, 28))).toBe(ms("30 seconds"));
    expect(sleepsBetween(at(18, 10), at(18, 28))).toEqual([
      { end: at(18, 28), start: at(18, 10, 30) },
    ]);
  });

  it("counts a tick that ran a little late as awake", () => {
    vi.setSystemTime(at(18, 2));
    noteTick(at(18, 0));
    noteTick(at(18, 1, 20));
    expect(awakeMs(at(18, 0), at(18, 2))).toBe(ms("2 minutes"));
  });

  it("clips a sleep to the span asked about", () => {
    vi.setSystemTime(at(18, 30));
    noteTick(at(18, 0));
    noteTick(at(18, 30));
    expect(sleepsBetween(at(18, 20), at(18, 40))).toEqual([
      { end: at(18, 30), start: at(18, 20) },
    ]);
    expect(awakeMs(at(18, 20), at(18, 40))).toBe(ms("10 minutes"));
  });

  it("sees a sleep that just ended before the next tick runs", () => {
    noteTick(at(18, 11));
    vi.setSystemTime(at(18, 28));
    expect(awakeMs(at(18, 10), at(18, 28))).toBe(ms("1 minute"));
  });

  it("names the sleeps in a span and nothing when there were none", () => {
    expect(sleptLine(undefined)).toBe("");
    expect(
      sleptLine([
        { end: at(18, 28), start: at(18, 11) },
        { end: at(7, 15), start: at(23, 2) },
      ]),
    ).toMatchInlineSnapshot(
      `" This computer was asleep from 6:11 PM to 6:28 PM and 11:02 PM to 7:15 AM; that time is not counted."`,
    );
  });
});
