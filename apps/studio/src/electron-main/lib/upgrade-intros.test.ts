import { beforeEach, describe, expect, it, vi } from "vitest";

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
  claimUpdateMemoriesIntro,
  claimUpgradeIntro,
  dueUpgradeIntro,
  finishUpgradeIntro,
  introsAfterLaunch,
  noteScheduledForIntros,
  noteUpgradeIntros,
  replayUpgradeIntro,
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

describe("scheduled chats' introduction", () => {
  it("waits until this launch has read every chat", () => {
    state.clear();
    noteUpgradeIntros("3.1.20");
    expect(dueUpgradeIntro()).toBeNull();
    expect(claimUpgradeIntro("scheduled-chats")).toBe(false);
    noteScheduledForIntros(false);
    expect(dueUpgradeIntro()?.id).toBe("scheduled-chats");
  });
});

describe("the introduction due", () => {
  beforeEach(() => {
    state.clear();
    noteScheduledForIntros(false);
  });

  it("comes one a launch, in order, to someone who skipped several versions", () => {
    noteUpgradeIntros("2.0.11");
    expect(claimUpgradeIntro("tab-groups")).toBe(true);
    finishUpgradeIntro("tab-groups");
    expect(dueUpgradeIntro()?.id).toBe("text-size");
    expect(claimUpgradeIntro("text-size")).toBe(false);
    finishUpgradeIntro("text-size");
    expect(dueUpgradeIntro()?.id).toBe("scheduled-chats");
  });

  it.each([
    ["3.1.18", "scheduled-chats"],
    ["3.2.0-alpha.9", "scheduled-chats"],
    ["3.2.0-beta.1", undefined],
    ["3.2.0", undefined],
  ])("for someone coming from %s", (previous, id) => {
    noteUpgradeIntros(previous);
    expect(dueUpgradeIntro()?.id).toBe(id);
  });

  it("is not scheduled chats' for someone with one, even with that chat read late", () => {
    noteUpgradeIntros("3.1.20");
    noteScheduledForIntros(true);
    expect(dueUpgradeIntro()).toBeNull();
    noteScheduledForIntros(false);
    expect(dueUpgradeIntro()).toBeNull();
  });

  it("is the one replayed ahead of one an upgrade owes, and each replay is told apart", () => {
    noteUpgradeIntros("3.1.17");
    expect(dueUpgradeIntro()?.id).toBe("text-size");
    replayUpgradeIntro("scheduled-chats");
    const first = dueUpgradeIntro();
    expect(first?.id).toBe("scheduled-chats");
    expect(claimUpgradeIntro("scheduled-chats")).toBe(true);
    replayUpgradeIntro("scheduled-chats");
    expect(dueUpgradeIntro()?.replay).not.toBe(first?.replay);
    expect(claimUpgradeIntro("scheduled-chats")).toBe(true);
    finishUpgradeIntro("scheduled-chats");
    expect(dueUpgradeIntro()?.id).toBe("text-size");
  });
});

describe("the Update memories mark", () => {
  beforeEach(() => {
    state.clear();
    noteScheduledForIntros(false);
    // Frees this launch's one showing.
    replayUpgradeIntro("text-size");
    finishUpgradeIntro("text-size");
  });

  it("comes after the introductions an upgrade owes, and never in a launch that showed one", () => {
    noteUpgradeIntros("3.1.20");
    expect(claimUpdateMemoriesIntro()).toBe(false);
    expect(claimUpgradeIntro("scheduled-chats")).toBe(true);
    finishUpgradeIntro("scheduled-chats");
    expect(claimUpdateMemoriesIntro()).toBe(false);
  });

  it("goes to one window, and keeps every introduction to the next launch", () => {
    expect(claimUpdateMemoriesIntro()).toBe(true);
    expect(claimUpdateMemoriesIntro()).toBe(false);
    noteUpgradeIntros("3.1.20");
    expect(claimUpgradeIntro("scheduled-chats")).toBe(false);
  });
});
