import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { awakeTimeout } from "./awake-timeout";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("awakeTimeout", () => {
  it("waits again where the computer slept through the wait, and ends once it was awake through one", () => {
    let sleeps = 0;
    const expired = vi.fn();
    awakeTimeout(expired, 1000, () => sleeps);

    sleeps += 1;
    vi.advanceTimersByTime(1000);
    expect(expired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(999);
    expect(expired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expired).toHaveBeenCalledOnce();
  });

  it("calls nothing once cleared, a wait begun again included", () => {
    let sleeps = 0;
    const expired = vi.fn();
    const wait = awakeTimeout(expired, 1000, () => sleeps);
    sleeps += 1;
    vi.advanceTimersByTime(1000);

    wait.clear();
    vi.advanceTimersByTime(5000);
    expect(expired).not.toHaveBeenCalled();
  });
});
