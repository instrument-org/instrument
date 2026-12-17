import { expect, it, vi } from "vitest";

import { openRecoveryWindow } from "./recovery-window";

const { exit, quit } = vi.hoisted(() => ({ exit: vi.fn(), quit: vi.fn() }));

vi.mock("electron", () => {
  // One whose page doesn't load. Electron quits once the last window closes.
  class BrowserWindow {
    private onClosed: (() => void)[] = [];
    readonly webContents = { on: vi.fn(), setWindowOpenHandler: vi.fn() };
    readonly removeMenu = vi.fn();
    destroy() {
      for (const closed of this.onClosed) {
        closed();
      }
      quit();
    }
    loadURL() {
      return Promise.reject(new Error("no renderer"));
    }
    on(_event: "closed", listener: () => void) {
      this.onClosed.push(listener);
    }
  }
  return {
    app: { exit },
    BrowserWindow,
    dialog: {},
    Menu: { buildFromTemplate: vi.fn(), setApplicationMenu: vi.fn() },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
    nativeTheme: { shouldUseDarkColors: false },
    shell: {},
  };
});
vi.mock("../lib/startup-log-report", () => ({
  RECOVERY_PARTITION: "recovery",
  startupLogText: () => "",
}));
vi.mock("../lib/restart-shell", () => ({ startAgainWithShell: vi.fn() }));
vi.mock("./on-screen", () => ({
  keepsOffScreen: vi.fn(),
  putOnScreen: vi.fn(),
}));

it("leaves the process running when its page doesn't load, for the caller to open the app", async () => {
  await expect(
    openRecoveryWindow({ launches: [], reason: "stopped-twice" }),
  ).rejects.toThrow("no renderer");

  expect(quit).not.toHaveBeenCalled();
  expect(exit).not.toHaveBeenCalled();
});
