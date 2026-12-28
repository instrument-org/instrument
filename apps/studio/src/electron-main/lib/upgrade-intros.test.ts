import { describe, expect, it, vi } from "vitest";

vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
const { state } = vi.hoisted(() => ({
  state: new Map<string, unknown>(),
}));
vi.mock("@/electron-main/stores/machine/state", () => ({
  getMachineState: () => state,
}));

const {
  claimUpgradeIntro,
  dueUpgradeIntro,
  finishUpgradeIntro,
  introsAfterLaunch,
  noteUpgradeIntros,
} = await import("./upgrade-intros");

const intros = [{ before: "2.1.0-0", id: "tab-groups" }];

describe("introsAfterLaunch", () => {
  it.each([
    ["2.0.11", { "tab-groups": "due" }],
    ["2.1.0-beta.17", {}],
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

it("shows someone who skipped several versions one introduction a launch", () => {
  noteUpgradeIntros("2.0.11");
  expect(claimUpgradeIntro("tab-groups")).toBe(true);
  finishUpgradeIntro("tab-groups");
  expect(dueUpgradeIntro()).toBe("text-size");
  expect(claimUpgradeIntro("text-size")).toBe(false);
});
