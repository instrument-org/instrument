import type { AbsolutePath } from "@instrument-org/workspace/schemas";
import type { WebContents } from "electron";

import {
  DRIVEN_SLEEP_AFTER_MS,
  SLEEP_AFTER_MS,
  SLEEP_RECHECK_MS,
} from "@instrument-org/workspace/browser";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCoveredPages } from "./covered-pages";
import { type BrowserEntry, createEntry } from "./entry";
import { mayGuestRest, wakeGuest } from "./guest-sleep";

const HOST = 7;

function setUp() {
  const throttling: boolean[] = [];
  const entry = createEntry({
    hostId: HOST,
    partitionDir: "/tmp/partition" as AbsolutePath,
    targetId: browserTargetOf(StoreId.newTabId()),
  });
  entry.phase = "live";
  entry.shown = true;
  // Only the members a rest reaches; Electron's class cannot be built in a test.
  entry.webContents = {
    executeJavaScript: () => Promise.resolve(true),
    hostWebContents: null,
    isDestroyed: () => false,
    setBackgroundThrottling: (on: boolean) => throttling.push(on),
  } as unknown as WebContents;
  const doing = { busy: false, fullScreen: false };
  const covered = createCoveredPages({
    mayRest: (each: BrowserEntry) => mayGuestRest(each, doing),
    pages: () => [entry],
  });
  return { covered, doing, entry, throttling };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createCoveredPages", () => {
  it("rests the page up in a covered window, and ends the rest as the window comes back", async () => {
    const { covered, entry, throttling } = setUp();
    covered.setInView(HOST, false);
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS - 1);
    expect(entry.resting).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(entry.resting).toBe(true);

    covered.setInView(HOST, true);
    expect(entry.resting).toBe(false);
    expect(throttling).toEqual([true, false]);
  });

  it("leaves a window alone that comes back before its page could rest", async () => {
    const { covered, throttling } = setUp();
    covered.setInView(HOST, false);
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS - 1);
    covered.setInView(HOST, true);
    await vi.advanceTimersByTimeAsync(SLEEP_RECHECK_MS);
    expect(throttling).toEqual([]);
  });

  it("leaves pages in other windows drawing", async () => {
    const { covered, throttling } = setUp();
    covered.setInView(HOST + 1, false);
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS);
    expect(throttling).toEqual([]);
  });

  it("keeps a busy page drawing until it is done", async () => {
    const { covered, doing, entry } = setUp();
    doing.busy = true;
    covered.setInView(HOST, false);
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS);
    expect(entry.resting).toBe(false);
    doing.busy = false;
    await vi.advanceTimersByTimeAsync(SLEEP_RECHECK_MS);
    expect(entry.resting).toBe(true);
  });

  it("keeps a page an agent used drawing for 2 minutes after its last command", async () => {
    const { covered, entry } = setUp();
    entry.lastSentByAgentAt = Date.now();
    covered.setInView(HOST, false);
    await vi.advanceTimersByTimeAsync(DRIVEN_SLEEP_AFTER_MS - SLEEP_RECHECK_MS);
    expect(entry.resting).toBe(false);
    await vi.advanceTimersByTimeAsync(2 * SLEEP_RECHECK_MS);
    expect(entry.resting).toBe(true);
  });

  it("rests a page again once the agent that woke it goes quiet", async () => {
    const { covered, entry, throttling } = setUp();
    covered.setInView(HOST, false);
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS);

    entry.lastSentByAgentAt = Date.now();
    await wakeGuest(entry, () => {});
    expect(entry.resting).toBe(false);
    await vi.advanceTimersByTimeAsync(DRIVEN_SLEEP_AFTER_MS + SLEEP_RECHECK_MS);
    expect(throttling).toEqual([true, false, true]);
  });
});
