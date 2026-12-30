import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { noteLeft, takeLeft } from "./carry";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

const CARD = { left: 10, top: 400 };

it("hands on where a thing stood once, and lets what is still up go", () => {
  const onTaken = vi.fn();
  noteLeft("card", { card: CARD, words: undefined }, onTaken);
  expect(onTaken).not.toHaveBeenCalled();
  expect(takeLeft("card")).toEqual({ card: CARD });
  expect(onTaken).toHaveBeenCalledOnce();
  expect(takeLeft("card")).toBeUndefined();
});

it("forgets where a thing stood once it has been gone a while", () => {
  const onTaken = vi.fn();
  noteLeft("card", { card: CARD }, onTaken);
  vi.advanceTimersByTime(2000);
  expect(takeLeft("card")).toBeUndefined();
  expect(onTaken).not.toHaveBeenCalled();
});
