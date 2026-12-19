import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFailedLoadRetry,
  ONLINE_CHECK_MS,
  retriesFailure,
} from "./failed-load-retry";

const URL_A = "https://example.com/a";
const TIMED_OUT = { errorCode: -7, method: "GET", url: URL_A };

function setup() {
  const state = { online: true, shown: true };
  const reload = vi.fn();
  const retry = createFailedLoadRetry({
    clearTimer: clearTimeout,
    isOnline: () => state.online,
    isShown: () => state.shown,
    reload,
    setTimer: setTimeout,
  });
  // What a reload's navigation does: it starts, then fails the same way.
  const failAgain = () => {
    expect(retry.started()).toBe(true);
    retry.failed(TIMED_OUT);
  };
  return { failAgain, reload, retry, state };
}

describe("createFailedLoadRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reloads on Chrome's schedule while one failure repeats", () => {
    const { failAgain, reload, retry } = setup();
    retry.failed(TIMED_OUT);
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = Date.now();
      vi.advanceTimersToNextTimer();
      waits.push(Date.now() - before);
      failAgain();
    }
    expect(reload).toHaveBeenCalledTimes(8);
    expect(waits).toEqual([
      1000, 5000, 30_000, 60_000, 300_000, 600_000, 1_800_000, 1_800_000,
    ]);
  });

  it("starts the schedule over when the failure changes", () => {
    const { reload, retry } = setup();
    retry.failed(TIMED_OUT);
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(5000);
    expect(retry.started()).toBe(true);
    retry.failed({ ...TIMED_OUT, errorCode: -105 });
    vi.advanceTimersByTime(1000);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("holds while the tab is hidden and goes on when it is shown", () => {
    const { reload, retry, state } = setup();
    state.shown = false;
    retry.failed(TIMED_OUT);
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
    state.shown = true;
    retry.shown();
    vi.advanceTimersByTime(1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for the computer to be online", () => {
    const { reload, retry, state } = setup();
    state.online = false;
    retry.failed(TIMED_OUT);
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
    state.online = true;
    vi.advanceTimersByTime(ONLINE_CHECK_MS + 1000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("ends when someone else navigates or the page commits", () => {
    const { reload, retry } = setup();
    retry.failed(TIMED_OUT);
    expect(retry.started()).toBe(false);
    vi.advanceTimersByTime(60_000);
    retry.failed(TIMED_OUT);
    retry.committed();
    vi.advanceTimersByTime(60_000);
    expect(reload).not.toHaveBeenCalled();
  });

  it("ends when the retry's load is stopped", () => {
    const { reload, retry } = setup();
    retry.failed(TIMED_OUT);
    vi.advanceTimersByTime(1000);
    expect(retry.started()).toBe(true);
    retry.stopped();
    vi.advanceTimersByTime(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("retriesFailure", () => {
  it.each([
    [TIMED_OUT, true],
    [{ ...TIMED_OUT, method: "POST" }, false],
    [{ ...TIMED_OUT, errorCode: -202 }, false], // ERR_CERT_AUTHORITY_INVALID
    [{ ...TIMED_OUT, errorCode: -20 }, false], // ERR_BLOCKED_BY_CLIENT
    [{ ...TIMED_OUT, url: "file:///missing.html" }, false],
  ])("%o → %s", (failure, expected) => {
    expect(retriesFailure(failure)).toBe(expected);
  });
});
