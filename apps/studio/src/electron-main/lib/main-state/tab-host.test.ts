import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  frontWindow: 1 as number | undefined,
  kept: new Set<(file: string, key: string) => void>(),
  reads: 0,
  tabOfChat: {} as Record<string, string>,
  windows: new Set<() => void>(),
}));

vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  onKeptStateSet: (listener: (file: string, key: string) => void) => {
    state.kept.add(listener);
    return () => state.kept.delete(listener);
  },
  PHONE_CHATS_KEY: "phone-chats.v1",
}));
vi.mock("@/electron-main/stores/workspace/tabless-pages", () => ({
  tablessPages: { list: () => [] },
}));
vi.mock("@/electron-main/windows/agent-tab-asks", () => ({
  agentChatTabs: () => ({ ...state.tabOfChat }),
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  chatWindows: () => {
    state.reads += 1;
    return {
      ...(state.frontWindow === undefined
        ? {}
        : { frontWindow: state.frontWindow }),
      windowOfChat: {},
    };
  },
  onAppWindowsChanged: (listener: () => void) => {
    state.windows.add(listener);
    return () => state.windows.delete(listener);
  },
}));

const { tabHostState } = await import("./tab-host");
const { APP_TABS_KEY, TAB_GROUPS_KEY } = await import("@/shared/kept-state");

function keptSet(file: string, key: string) {
  for (const listener of state.kept) {
    listener(file, key);
  }
}

function windowsChanged() {
  for (const listener of state.windows) {
    listener();
  }
}

describe("main's state of each chat's window and tab", () => {
  beforeEach(() => {
    state.frontWindow = 1;
    state.reads = 0;
    state.tabOfChat = {};
  });

  it("pushes the tabs once for the changes made in one go, and only when they read otherwise", async () => {
    const pushed: unknown[] = [];
    const stop = tabHostState.changes((changed) => pushed.push(changed));

    state.frontWindow = 2;
    windowsChanged();
    keptSet("window", APP_TABS_KEY);
    await Promise.resolve();
    windowsChanged();
    await Promise.resolve();
    state.tabOfChat = { "chat-a": "tab-1" };
    keptSet("groups", "tabs/g1");
    await Promise.resolve();

    expect(pushed).toEqual([
      {
        tabs: {
          frontWindow: 2,
          tabOfChat: {},
          tabless: [],
          windowOfChat: {},
        },
      },
      {
        tabs: {
          frontWindow: 2,
          tabOfChat: { "chat-a": "tab-1" },
          tabless: [],
          windowOfChat: {},
        },
      },
    ]);
    stop();
  });

  it("tells a change against the tabs last read whole, so a run sent them mid-change hears the change undone", async () => {
    const pushed: unknown[] = [];
    const stop = tabHostState.changes((changed) => pushed.push(changed));

    state.frontWindow = 2;
    windowsChanged();
    const sentWhole = tabHostState.full();
    state.frontWindow = 1;
    windowsChanged();
    await Promise.resolve();

    expect(sentWhole.tabs.frontWindow).toBe(2);
    expect(pushed).toEqual([
      {
        tabs: {
          frontWindow: 1,
          tabOfChat: {},
          tabless: [],
          windowOfChat: {},
        },
      },
    ]);
    stop();
  });

  it("reads again on the kept values the tabs are read from, and on no other", async () => {
    const stop = tabHostState.changes(() => undefined);
    const readAfter = async (change: () => void) => {
      const before = state.reads;
      change();
      await Promise.resolve();
      return state.reads - before;
    };

    expect(await readAfter(() => keptSet("groups", "tabs/g1"))).toBe(1);
    expect(await readAfter(() => keptSet("window", APP_TABS_KEY))).toBe(1);
    expect(await readAfter(() => keptSet("window", TAB_GROUPS_KEY))).toBe(1);
    expect(await readAfter(() => keptSet("layout", "phone-chats.v1"))).toBe(1);
    expect(await readAfter(() => keptSet("view", "zoom.v1"))).toBe(0);
    stop();
  });

  it("pushes nothing once stopped, even for a change made before", async () => {
    const pushed: unknown[] = [];
    const stop = tabHostState.changes((changed) => pushed.push(changed));

    state.frontWindow = 3;
    windowsChanged();
    stop();
    await Promise.resolve();

    expect(pushed).toEqual([]);
    expect(state.windows.size).toBe(0);
    expect(state.kept.size).toBe(0);
  });
});
