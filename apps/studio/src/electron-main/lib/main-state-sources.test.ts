import { describe, expect, it, vi } from "vitest";

// The tab host's source reads main's windows, which a node test has none of.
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
