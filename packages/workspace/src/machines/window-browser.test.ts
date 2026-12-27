import path from "node:path";

import { noop } from "radashi";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createActor } from "xstate";

import { noteBrowserAgentActivity } from "../lib/browser-agent-activity";
import { SLEEP_AFTER_MS, UNSEEN_TAB_DISCARD_MS } from "../lib/page-lifetime";
import { AbsolutePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { eventsOf, whenDestroyedOf } from "../test/helpers/browser-events";
import {
  type BrowserConfig,
  type BrowserTargetId,
  browserTargetOf,
} from "../types";
import { pageReading, tabLifetime, windowBrowserLogic } from "./window-browser";

const PROFILE = AbsolutePathSchema.parse(path.resolve("/tmp/profile"));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(noop);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("has main carry out what the clocks decide, and hears an agent's commands", async () => {
  const slept: BrowserTargetId[] = [];
  const closed: BrowserTargetId[] = [];
  const browser: BrowserConfig = {
    closeTarget: () => Promise.resolve(),
    contentBlocking: () => Promise.resolve({ task: true, workspace: true }),
    createTarget: () => Promise.resolve(),
    discardTarget: (targetId) => {
      closed.push(targetId);
      return Promise.resolve();
    },
    events: eventsOf(() => noop),
    getLoadedDocumentUrl: () => Promise.resolve(undefined),
    getTargetAddress: () => undefined,
    // A guest with none is taken as gone.
    getTargetMeta: () => ({ partitionDir: PROFILE }),
    guestCost: () => null,
    hasNoWindow: false,
    isGuestAsleep: () => false,
    isGuestBusy: () => false,
    isGuestEdited: () => false,
    listTargets: () => Promise.resolve([]),
    personInputAt: () => undefined,
    sendCommand: () => Promise.resolve({}),
    setAgentFileRoots: () => Promise.resolve(),
    sleepGuest: (targetId) => {
      slept.push(targetId);
    },
    tabSound: () => Promise.resolve({ state: "silent" }),
    tabsWithSoundNews: () => [],
    takeTabSoundNews: () => Promise.resolve([]),
    whenTargetDestroyed: whenDestroyedOf(() => noop),
  };
  const actor = createActor(windowBrowserLogic, {
    input: { browser, isDrivenByWorkingAgent: () => false },
  }).start();
  const targetId = browserTargetOf(StoreId.newTabId());
  const send = (
    type: "acquireVisible" | "registerTarget" | "releaseVisible",
  ) => {
    actor.send({ type, value: { targetId } });
  };

  send("registerTarget");
  send("acquireVisible");
  expect(tabLifetime(targetId)?.drawn).toBe(true);
  send("releaseVisible");
  await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS - 1);
  noteBrowserAgentActivity(targetId);
  await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS - 1);
  expect(slept).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(slept).toEqual([targetId]);
  expect(pageReading()?.pages).toMatchObject([
    { facts: { hiddenForMs: SLEEP_AFTER_MS * 2 - 1, seen: true }, targetId },
  ]);

  await vi.advanceTimersByTimeAsync(UNSEEN_TAB_DISCARD_MS * 2);
  expect(closed).toEqual([targetId]);

  actor.stop();
  expect(tabLifetime(targetId)).toBeUndefined();
});
