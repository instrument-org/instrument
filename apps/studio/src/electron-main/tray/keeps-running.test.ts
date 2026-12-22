import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  hasScheduledChats: false,
  keepRunning: true,
  openedAtLogin: false,
  opensAtLogin: false,
}));

vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({ get: () => state.keepRunning }),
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
  wasOpenedAtLogin: () => state.openedAtLogin,
}));

const { keepsRunning, mayRunInBackground, noteScheduledChats, waitsFromLogin } =
  await import("./keeps-running");

beforeEach(() => {
  Object.assign(state, {
    hasScheduledChats: false,
    keepRunning: true,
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
});
