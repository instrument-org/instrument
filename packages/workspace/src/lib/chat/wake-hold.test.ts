import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { heldAfterWake, WAKE_HOLD_MS, watchForSleep } from "./wake-hold";

const others = vi.hoisted(() => ({ use: false }));
vi.mock(import("../computers"), async (importOriginal) => ({
  ...(await importOriginal()),
  otherDeviceUsesWorkspace: () => Promise.resolve(others.use),
}));

let stopWatching: () => void;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
  });
  stopWatching = watchForSleep();
});

afterEach(() => {
  stopWatching();
  vi.useRealTimers();
});

/** When a step started, in ms from now, with the clock run on by `by`. */
async function startsAfter(signal = new AbortController().signal) {
  const from = Date.now();
  let at: number | undefined;
  const held = heldAfterWake(signal).then(() => {
    at = Date.now() - from;
  });
  while (at === undefined && Date.now() - from <= 2 * WAKE_HOLD_MS) {
    await new Promise((resolve) => setImmediate(resolve));
    if (at === undefined && vi.getTimerCount() > 1) {
      await vi.advanceTimersByTimeAsync(1000);
    }
  }
  await held;
  return at;
}

/** The computer sleeps: its clock moves on and its timers do not. */
const sleeps = () => vi.setSystemTime(Date.now() + 30 * 60 * 1000);

describe("a step after this computer slept", () => {
  it("waits a while where another device uses the workspace, and only then", async () => {
    others.use = true;
    expect(await startsAfter()).toBe(0);

    sleeps();

    expect(await startsAfter()).toBe(WAKE_HOLD_MS);
    expect(await startsAfter()).toBe(0);
  });

  it("starts at once where this computer is the only one", async () => {
    others.use = false;

    sleeps();

    expect(await startsAfter()).toBe(0);
  });

  it("ends as the turn is stopped", async () => {
    others.use = true;
    const turn = new AbortController();
    sleeps();
    setTimeout(() => turn.abort(), 3000);

    expect(await startsAfter(turn.signal)).toBe(3000);
  });
});
