import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useNow } from "./use-now";

const MINUTE_MS = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ now: 10 * MINUTE_MS + 5000 });
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

it("moves every place on as the minute turns, whenever each one began", () => {
  const first = renderHook(() => useNow(MINUTE_MS));
  pass(30_000);
  const second = renderHook(() => useNow(MINUTE_MS));
  pass(25_000);
  expect([first, second].map(({ result }) => result.current)).toEqual([
    11 * MINUTE_MS,
    11 * MINUTE_MS,
  ]);
  first.unmount();
  second.unmount();
});
