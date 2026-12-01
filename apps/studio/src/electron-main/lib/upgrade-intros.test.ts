import { describe, expect, it, vi } from "vitest";

vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: vi.fn(),
}));

const { introsAfterLaunch } = await import("./upgrade-intros");

const intros = [{ before: "2.1.0-0", id: "tab-groups" }];

describe("introsAfterLaunch", () => {
  it.each([
    ["2.0.11", { "tab-groups": "due" }],
    ["2.0.0-beta.39", { "tab-groups": "due" }],
    ["1.9.4", { "tab-groups": "due" }],
    ["2.1.0-beta.17", {}],
    ["2.1.0", {}],
    ["3.0.0", {}],
    [undefined, {}],
    ["not a version", {}],
  ])("from %s", (previous, expected) => {
    expect(introsAfterLaunch({ intros, previous, states: {} })).toEqual(
      expected,
    );
  });

  it("never makes one due again once it was seen", () => {
    const states = { "tab-groups": "seen" } as const;
    expect(introsAfterLaunch({ intros, previous: "2.0.11", states })).toBe(
      states,
    );
  });
});
