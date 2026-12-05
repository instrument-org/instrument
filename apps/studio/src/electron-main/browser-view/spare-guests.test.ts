import type { MemoryLevel } from "@instrument-org/workspace/electron";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  createSpareGuests,
  keepsSparePage,
  SPARE_DELAY_MS,
  SPARE_MEMORY_CHECK_MS,
} from "./spare-guests";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  [undefined, true],
  ["true", false],
  ["1", true],
])("keeps spares with DISABLE_SPARE_PAGE_GUEST=%s: %s", (value, kept) => {
  vi.stubEnv("DISABLE_SPARE_PAGE_GUEST", value);

  expect(keepsSparePage()).toBe(kept);
});

/** Spares kept for windows named by a word, each spare named for its window and its turn. */
function keeping() {
  const state = {
    closed: [] as string[],
    memory: "normal" as MemoryLevel | "unread",
    on: true,
    started: [] as string[],
    windows: new Set(["front"]),
  };
  const spares = createSpareGuests<string, string, string>({
    close: (spare) => {
      state.closed.push(spare);
      spares.left(spare);
    },
    isOn: () => state.on,
    mayHost: (host) => state.windows.has(host),
    memoryLevel: () =>
      state.memory === "unread"
        ? Promise.reject(new Error("unread"))
        : Promise.resolve(state.memory),
    start: (host, profile) => {
      const spare = `${host}-${state.started.length + 1} on ${profile}`;
      state.started.push(spare);
      return spare;
    },
  });
  return { spares, state };
}

it("starts a window's spare a while after its last page came up, and one only", async () => {
  const { spares, state } = keeping();
  spares.keepReady("front", "profile");
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS - 1);
  spares.keepReady("front", "profile");
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS - 1);
  expect(state.started).toEqual([]);

  await vi.advanceTimersByTimeAsync(1);
  spares.keepReady("front", "profile");
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS * 3);

  expect(state.started).toMatchInlineSnapshot(`
    [
      "front-1 on profile",
    ]
  `);
});

it("starts the next a while after a tab took the last", async () => {
  const { spares, state } = keeping();
  spares.keepReady("front", "profile");
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

  spares.left("front-1 on profile");
  expect(state.started).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

  expect(state.started).toMatchInlineSnapshot(`
    [
      "front-1 on profile",
      "front-2 on profile",
    ]
  `);
});

it.each([
  ["while the feature is off", { on: false }],
  ["for a window that keeps none", { windows: new Set<string>() }],
])("starts none %s, and sets no timer", async (_name, changed) => {
  const { spares, state } = keeping();
  Object.assign(state, changed);

  spares.keepReady("front", "profile");

  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
  expect(state.started).toEqual([]);
});

it("starts none for a window that has closed", async () => {
  const { spares, state } = keeping();
  spares.keepReady("front", "profile");
  spares.hostGone("front");

  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

  expect(state.started).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["low", "critical", "unread"] as const)(
  "waits for memory to be normal while it is %s",
  async (level) => {
    const { spares, state } = keeping();
    state.memory = level;
    spares.keepReady("front", "profile");
    await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS + SPARE_MEMORY_CHECK_MS);
    expect(state.started).toEqual([]);

    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(SPARE_MEMORY_CHECK_MS);

    expect(state.started).toHaveLength(1);
  },
);

it("closes a spare standing when memory runs short, and starts another once it is normal", async () => {
  const { spares, state } = keeping();
  spares.keepReady("front", "profile");
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);

  state.memory = "low";
  await vi.advanceTimersByTimeAsync(SPARE_MEMORY_CHECK_MS);
  expect(state.closed).toMatchInlineSnapshot(`
    [
      "front-1 on profile",
    ]
  `);
  await vi.advanceTimersByTimeAsync(SPARE_MEMORY_CHECK_MS * 3);
  expect(state.started).toHaveLength(1);

  state.memory = "normal";
  await vi.advanceTimersByTimeAsync(SPARE_MEMORY_CHECK_MS);

  expect(state.started).toMatchInlineSnapshot(`
    [
      "front-1 on profile",
      "front-2 on profile",
    ]
  `);
  expect(state.closed).toHaveLength(1);
});

it("stops reading the memory level once no spare stands", async () => {
  const { spares, state } = keeping();
  spares.keepReady("front", "profile");
  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS);
  state.windows.clear();
  spares.left("front-1 on profile");

  await vi.advanceTimersByTimeAsync(SPARE_DELAY_MS + SPARE_MEMORY_CHECK_MS);

  expect(vi.getTimerCount()).toBe(0);
});
