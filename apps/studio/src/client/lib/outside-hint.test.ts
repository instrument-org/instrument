import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createOutsideHint } from "./outside-hint";

describe("createOutsideHint", () => {
  let seen: string[];
  const hint = () =>
    createOutsideHint({
      onChange: (isShown, { hasRested }) => {
        seen.push(isShown ? "shown" : hasRested ? "gone, rested" : "gone");
      },
      timers: {
        clear: (handle) => {
          clearTimeout(handle);
        },
        now: () => Date.now(),
        set: (run, ms) => setTimeout(run, ms),
      },
    });
  beforeEach(() => {
    seen = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows at once for Option pressed on the item, and goes when it is let go", () => {
    const item = hint();
    item.enter(false);
    vi.advanceTimersByTime(300);
    item.held(true);
    expect(seen).toEqual(["shown"]);
    item.held(false);
    expect(seen).toEqual(["shown", "gone"]);
  });

  it("waits for a pointer arriving with Option held, and shows nothing for one passing by", () => {
    const item = hint();
    item.enter(true);
    vi.advanceTimersByTime(100);
    item.leave();
    vi.advanceTimersByTime(500);
    expect(seen).toEqual([]);
    item.enter(true);
    vi.advanceTimersByTime(149);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["shown"]);
  });

  // The tooltip the item has anyway stays once the pointer has rested as
  // long as it takes to open.
  it("says whether the pointer rested when Option is let go", () => {
    const item = hint();
    item.enter(true);
    vi.advanceTimersByTime(800);
    item.held(false);
    expect(seen).toEqual(["shown", "gone, rested"]);
  });

  it("goes on a press and stays down until the pointer leaves", () => {
    const item = hint();
    item.enter(false);
    item.held(true);
    item.press();
    item.held(false);
    item.held(true);
    expect(seen).toEqual(["shown", "gone"]);
    item.leave();
    item.enter(true);
    vi.advanceTimersByTime(150);
    expect(seen).toEqual(["shown", "gone", "shown"]);
  });

  it("shows nothing for Option held while the pointer is elsewhere", () => {
    const item = hint();
    item.held(true);
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([]);
  });
});
