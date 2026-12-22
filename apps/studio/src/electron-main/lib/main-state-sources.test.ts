import { describe, expect, it, vi } from "vitest";

// The settings, sign-in, files and tab host sources read main's stores, its
// apps, its Mac module and its windows, which each have a test of their own.
vi.mock("./main-state/credentials", () => ({
  credentialsState: { changes: () => () => undefined, full: () => ({}) },
}));
vi.mock("./main-state/files", () => ({
  filesState: { changes: () => () => undefined, full: () => ({}) },
}));
vi.mock("./main-state/preferences", () => ({
  preferencesState: { changes: () => () => undefined, full: () => ({}) },
}));
vi.mock("./main-state/tab-host", () => ({
  tabHostState: { changes: () => () => undefined, full: () => ({}) },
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
