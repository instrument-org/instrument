import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useFirstDrawHold } from "./use-first-draw-hold";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const held = { applies: true, isAnswered: false, isReady: true };

function hold(initialProps: typeof held) {
  return renderHook((props: typeof held) => useFirstDrawHold(props), {
    initialProps,
  });
}

it("holds ready content until the answer is in", () => {
  const { rerender, result } = hold(held);
  expect(result.current).toBe(true);
  rerender({ ...held, isAnswered: true });
  expect(result.current).toBe(false);
});

it("lets go of ready content when the answer is slow", () => {
  const { result } = hold(held);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(result.current).toBe(false);
});

it("never holds again once it did not apply", () => {
  const { rerender, result } = hold({ ...held, applies: false });
  expect(result.current).toBe(false);
  rerender(held);
  expect(result.current).toBe(false);
});
