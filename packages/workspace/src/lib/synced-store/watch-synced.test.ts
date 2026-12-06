import { afterEach, expect, it, vi } from "vitest";

import * as devices from "./watch-devices";
import { watchSynced } from "./watch-synced";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function watchWithChanges() {
  let change: () => void = () => undefined;
  vi.spyOn(devices, "watchDevices").mockImplementation(({ onChange }) => {
    change = onChange;
    return () => undefined;
  });
  const look = vi.fn();
  const stop = watchSynced({
    devicesDir: "/devices",
    domain: "bookmarks",
    look,
    platform: "darwin",
  });
  return { change: () => change(), look, stop };
}

it("looks once a burst of changes settles", () => {
  vi.useFakeTimers();
  const { change, look, stop } = watchWithChanges();
  change();
  vi.advanceTimersByTime(100);
  change();
  vi.advanceTimersByTime(249);
  expect(look).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(look).toHaveBeenCalledTimes(1);
  stop();
});

it("looks within a second while changes keep coming faster than they settle", () => {
  vi.useFakeTimers();
  const { change, look, stop } = watchWithChanges();
  for (let at = 0; at < 3000; at += 100) {
    change();
    vi.advanceTimersByTime(100);
  }
  expect(look).toHaveBeenCalledTimes(3);
  stop();
});
