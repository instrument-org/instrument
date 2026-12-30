import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteConnection, resetConnectionDrops } from "../connection-drops";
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
  resetConnectionDrops();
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

describe("a step after this computer lost its connection", () => {
  const passes = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    others.use = true;
  });

  it("waits a while from its return where the loss was a long one, and only then", async () => {
    noteConnection(false);
    await passes(30 * 60 * 1000);
    noteConnection(true);
    await passes(1000);

    expect(await startsAfter()).toBe(WAKE_HOLD_MS - 1000);
    expect(await startsAfter()).toBe(0);
  });

  it("starts at once after a short one", async () => {
    noteConnection(false);
    await passes(20 * 1000);
    noteConnection(true);

    expect(await startsAfter()).toBe(0);
  });

  it("waits after a short one that began as the computer woke", async () => {
    sleeps();
    await passes(5000);
    noteConnection(false);
    await passes(20 * 1000);
    noteConnection(true);

    expect(await startsAfter()).toBe(WAKE_HOLD_MS);
  });

  it("waits from the connection's return when that comes during the wait after a sleep", async () => {
    noteConnection(false);
    sleeps();
    setTimeout(() => {
      noteConnection(true);
    }, 5000);

    expect(await startsAfter()).toBe(5000 + WAKE_HOLD_MS);
  });
});
