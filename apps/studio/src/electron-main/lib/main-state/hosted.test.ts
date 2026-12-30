import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  events: new Map<string, Set<() => void>>(),
  signInChange: undefined as
    | { at: number; to: "signed-in" | "signed-out" }
    | undefined,
  token: "token-a" as null | string,
}));

vi.mock("@/electron-main/platform-api/utils", () => ({
  getToken: () => state.token,
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    subscribe: (event: string, listener: () => void) => {
      const listeners = state.events.get(event) ?? new Set();
      listeners.add(listener);
      state.events.set(event, listeners);
      return () => listeners.delete(listener);
    },
  },
}));

vi.mock("@/electron-main/stores/workspace/session", () => ({
  lastSignInChange: () => state.signInChange,
}));

const { recordHostedFeatures } = await import("../hosted-features");
const { hostedState } = await import("./hosted");

const NOW = Date.parse("2026-10-20T12:00:00Z");
const RESET = "2026-10-20T13:00:00.000Z";

function publish(event: string) {
  for (const listener of state.events.get(event) ?? []) {
    listener();
  }
}

function subscribed() {
  const pushed: unknown[] = [];
  const stop = hostedState.changes((changed) => {
    pushed.push(changed);
  });
  return { pushed, stop };
}

describe("main's state of the hosted features", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    state.token = "token-a";
    state.signInChange = undefined;
    recordHostedFeatures(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pushes what a billing status read records", async () => {
    const { pushed, stop } = subscribed();

    recordHostedFeatures({
      decisions: { available: true },
      search: { available: true, forEveryModel: true },
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(pushed).toEqual([
      {
        hosted: { available: { decisions: true }, searchForEveryModel: true },
      },
    ]);
    stop();
  });

  it("pushes the account and the features as unknown once the person signs out, and when they did", async () => {
    recordHostedFeatures(
      { decisions: { available: true } },
      { state: "active", tier: "paid" },
    );
    expect(hostedState.full().hosted.account).toEqual({
      state: "active",
      tier: "paid",
    });
    const { pushed, stop } = subscribed();

    state.token = null;
    publish("session.apiBearerToken.updated");
    // The session names the change once the file has it, after its event.
    state.signInChange = { at: NOW, to: "signed-out" };
    await vi.advanceTimersByTimeAsync(0);

    expect(pushed).toEqual([
      {
        hosted: {
          available: {},
          searchForEveryModel: false,
          signInChange: { at: NOW, to: "signed-out" },
        },
      },
    ]);
    stop();
  });

  it("pushes a spent feature as available once its usage window comes back", async () => {
    recordHostedFeatures({
      decisions: {
        available: false,
        code: "usage-limit-exceeded",
        resetsAt: RESET,
      },
    });
    const { pushed, stop } = subscribed();

    await vi.advanceTimersByTimeAsync(Date.parse(RESET) - NOW - 1);
    expect(pushed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(pushed).toEqual([
      {
        hosted: { available: { decisions: true }, searchForEveryModel: false },
      },
    ]);
    stop();
  });

  it("waits for a usage window further away than one timer can wait", async () => {
    const reset = new Date(NOW + 40 * 24 * 60 * 60 * 1000).toISOString();
    recordHostedFeatures({
      decisions: {
        available: false,
        code: "usage-limit-exceeded",
        resetsAt: reset,
      },
    });
    const { pushed, stop } = subscribed();

    await vi.advanceTimersByTimeAsync(Date.parse(reset) - NOW - 1);
    expect(pushed).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(pushed).toEqual([
      {
        hosted: { available: { decisions: true }, searchForEveryModel: false },
      },
    ]);
    stop();
  });

  it("pushes a change no event told of when checked, at once", () => {
    recordHostedFeatures({ decisions: { available: true } });
    const { pushed, stop } = subscribed();

    state.token = "token-b";
    hostedState.check();

    expect(pushed).toEqual([
      { hosted: { available: {}, searchForEveryModel: false } },
    ]);
    stop();
  });
});
