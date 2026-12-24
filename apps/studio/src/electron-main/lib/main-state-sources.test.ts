import { describe, expect, it, vi } from "vitest";

/**
 * A source of main's state with nothing in it. The real ones read main's
 * windows and stores, which a node test has none of.
 */
function source(_name: string) {
  return {
    changes: () => () => undefined,
    check: () => undefined,
    full: () => ({}),
  };
}

vi.mock("./main-state/browser", () => ({ browserState: source("browser") }));
vi.mock("./main-state/credentials", () => ({
  credentialsState: source("credentials"),
}));
vi.mock("./main-state/files", () => ({ filesState: source("files") }));
vi.mock("./main-state/hosted", () => ({ hostedState: source("hosted") }));
vi.mock("./main-state/models", () => ({ modelsState: source("models") }));
vi.mock("./main-state/preferences", () => ({
  preferencesState: source("preferences"),
}));
vi.mock("./main-state/tab-host", () => ({ tabHostState: source("tab host") }));
vi.mock("./main-state/time-zone", () => ({
  timeZoneState: source("time zone"),
}));

const { fullMainState, pushMainStateChanges } =
  await import("./main-state-sources");

describe("main's state the host reads", () => {
  it("is whole from every source, and pushes nothing until a source changes", () => {
    const pushed: unknown[] = [];
    const stop = pushMainStateChanges((changed) => pushed.push(changed));
    stop();

    expect(fullMainState()).toEqual({});
    expect(pushed).toEqual([]);
  });
});
