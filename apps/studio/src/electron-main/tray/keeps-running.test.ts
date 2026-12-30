import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  hasScheduledChats: false,
  keepRunning: true,
  openAtLoginStopped: false,
  openedAtLogin: false,
  opensAtLogin: false,
}));

const wasOpenedAtLogin = vi.hoisted(() => vi.fn(() => state.openedAtLogin));

vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({
    get: (key: "keepRunning" | "openAtLoginStopped") => state[key],
    set: (key: "openAtLoginStopped", value: boolean) => {
      state[key] = value;
    },
  }),
}));
vi.mock("@/electron-main/stores/workspace/state", () => ({
  onHasScheduledChatsChange: vi.fn(),
  readHasScheduledChats: () => state.hasScheduledChats,
  writeHasScheduledChats: (has: boolean) => {
    state.hasScheduledChats = has;
  },
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  createScopedLogger: () => ({ warn: vi.fn() }),
}));
vi.mock("./login-item", () => ({
  opensAtLogin: () => state.opensAtLogin,
  setOpensAtLogin: (open: boolean) => {
    state.opensAtLogin = open;
    return Promise.resolve();
  },
  wasOpenedAtLogin,
}));

const {
  chooseOpenAtLogin,
  keepsRunning,
  mayRunInBackground,
  noteScheduledChats,
  waitsFromLogin,
} = await import("./keeps-running");

beforeEach(() => {
  Object.assign(state, {
    hasScheduledChats: false,
    keepRunning: true,
    openAtLoginStopped: false,
    openedAtLogin: true,
    opensAtLogin: false,
  });
});

describe("running in the background", () => {
  it("comes with the first scheduled chat and goes with the last, with Keep running on", () => {
    expect([mayRunInBackground(), keepsRunning(), waitsFromLogin()]).toEqual([
      false,
      false,
      false,
    ]);
    // A Mac holds the main thread until the system answers.
    expect(wasOpenedAtLogin).not.toHaveBeenCalled();

    noteScheduledChats(true);
    expect([mayRunInBackground(), keepsRunning(), waitsFromLogin()]).toEqual([
      true,
      true,
      true,
    ]);

    state.keepRunning = false;
    expect([mayRunInBackground(), keepsRunning()]).toEqual([true, false]);

    noteScheduledChats(false);
    expect([mayRunInBackground(), waitsFromLogin()]).toEqual([false, false]);
  });

  it("stops opening at login as the last scheduled chat goes, and only then", () => {
    state.opensAtLogin = true;
    noteScheduledChats(false);
    expect(state.opensAtLogin).toBe(true);

    noteScheduledChats(true);
    noteScheduledChats(true);
    expect(state.opensAtLogin).toBe(true);

    noteScheduledChats(false);
    expect(state.opensAtLogin).toBe(false);
  });

  it("opens at login again as a chat is scheduled again, unless the person chose since", async () => {
    state.opensAtLogin = true;
    noteScheduledChats(true);
    noteScheduledChats(false);
    noteScheduledChats(true);
    expect(state.opensAtLogin).toBe(true);

    noteScheduledChats(false);
    await chooseOpenAtLogin(false);
    noteScheduledChats(true);
    expect(state.opensAtLogin).toBe(false);
  });
});
