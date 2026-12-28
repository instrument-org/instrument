import { act, render, renderHook } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTicking } from "./time";

beforeEach(() => {
  vi.useFakeTimers({ now: 10_300 });
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe("useTicking", () => {
  it("says the same second everywhere, whenever each place began", () => {
    const first = renderHook(() => useTicking(true));
    pass(400);
    const second = renderHook(() => useTicking(true));
    expect([first, second].map(({ result }) => result.current)).toEqual([
      10_000, 10_000,
    ]);

    pass(300);
    expect([first, second].map(({ result }) => result.current)).toEqual([
      11_000, 11_000,
    ]);
    first.unmount();
    second.unmount();
  });

  it("draws once a second for all of them, however far apart they began", () => {
    const drawn = vi.fn();
    const Timer = () => useTicking(true);
    const timers = (count: number) => (
      <Profiler id="timers" onRender={drawn}>
        {Array.from({ length: count }, (_, index) => (
          <Timer key={index} />
        ))}
      </Profiler>
    );
    const { rerender, unmount } = render(timers(1));
    pass(200);
    rerender(timers(2));
    pass(200);
    rerender(timers(3));
    drawn.mockClear();
    // A step at a time, since `act` draws all that happens inside it at once.
    for (let step = 0; step < 10; step += 1) {
      pass(100);
    }
    expect(drawn).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("holds the last second once it is stopped", () => {
    const { rerender, result, unmount } = renderHook(
      (active: boolean) => useTicking(active),
      { initialProps: true },
    );
    pass(2000);
    rerender(false);
    pass(5000);
    rerender(false);
    expect(result.current).toBe(12_000);
    unmount();
  });
});
