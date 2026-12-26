import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  discarded: [] as string[],
  guarded: [] as number[],
  opens: [] as (() => { action: string })[],
  mayRunInBackground: true,
  publish: undefined as (() => void) | undefined,
  targets: [] as { asleep: boolean; id: string }[],
}));

vi.mock("electron", () => ({
  BrowserWindow: class {
    webContents = {
      id: 7,
      setWindowOpenHandler: (handler: () => { action: string }) => {
        state.opens.push(handler);
      },
    };
    destroy = vi.fn();
    isDestroyed = () => false;
    on = vi.fn();
  },
}));
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({
    bindHost: vi.fn(),
    browser: {
      discardTarget: (id: string) => {
        state.discarded.push(id);
        return Promise.resolve();
      },
    },
    getTargets: () => state.targets,
    whenHiddenPageChanges: vi.fn(),
    whenNoHost: vi.fn(),
  }),
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    subscribe: () => ({
      async *[Symbol.asyncIterator]() {
        while (true) {
          await new Promise<void>((resolve) => {
            state.publish = resolve;
          });
          yield undefined;
        }
      },
    }),
  },
}));
vi.mock("@/electron-main/lib/guard-navigation", () => ({
  guardNavigation: (contents: { id: number }) => {
    state.guarded.push(contents.id);
  },
}));
vi.mock("@/electron-main/lib/load-window-url", () => ({
  loadWindowURL: vi.fn(),
}));
vi.mock("@/electron-main/lib/quit", () => ({
  isQuitApproved: () => false,
  quitsWithLastWindow: () => false,
}));
vi.mock("@/electron-main/tray/keeps-running", () => ({
  mayRunInBackground: () => state.mayRunInBackground,
}));
vi.mock("@/electron-main/lib/urls", () => ({ pageHostURL: () => "" }));
vi.mock("@/electron-main/windows/app-zoom", () => ({
  followAppZoom: vi.fn(),
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  getAppWindows: () => [],
}));
vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  keptGroupedTabs: () => [],
}));
vi.mock("@/electron-main/stores/workspace/serve-tab-asks", () => ({
  askTabsInMain: vi.fn(),
}));
vi.mock("@/electron-main/windows/app-window-options", () => ({
  pageHostOptions: () => ({}),
}));
vi.mock("@/electron-main/windows/launch", () => ({
  windowsMayOpen: () => true,
}));

const { pageHostId, servePageHost } = await import("./page-host");

/** The targets change, as the manager publishes it. */
async function targetsChanged() {
  state.publish?.();
  await vi.advanceTimersByTimeAsync(0);
}

describe("the window out of sight", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.discarded = [];
    state.mayRunInBackground = true;
    servePageHost();
    pageHostId();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("unloads its pages once every one has slept half an hour", async () => {
    state.targets = [
      { asleep: true, id: "a" },
      { asleep: true, id: "b" },
    ];
    await targetsChanged();
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(state.discarded).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.discarded).toEqual(["a", "b"]);
  });

  it("keeps its pages where the app doesn't run in the background", async () => {
    state.mayRunInBackground = false;
    state.targets = [{ asleep: true, id: "a" }];
    await targetsChanged();
    await vi.advanceTimersByTimeAsync(40 * 60_000);
    expect(state.discarded).toEqual([]);
  });

  it("waits again while a page there is awake", async () => {
    state.targets = [{ asleep: true, id: "a" }];
    await targetsChanged();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    state.targets = [{ asleep: false, id: "a" }];
    await targetsChanged();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    state.targets = [{ asleep: true, id: "a" }];
    await targetsChanged();
    await vi.advanceTimersByTimeAsync(25 * 60_000);
    expect(state.discarded).toEqual([]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(state.discarded).toEqual(["a"]);
  });

  it("opens no window and goes nowhere off the app's page", () => {
    expect(state.opens.map((handler) => handler())).toEqual([
      { action: "deny" },
    ]);
    expect(state.guarded).toEqual([7]);
  });
});
