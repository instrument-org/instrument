import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { startRecovery } from "./start-recovery";

const { app, openRecoveryWindow, notes, paths } = vi.hoisted(() => {
  const set: Record<string, string> = {};
  return {
    app: {
      commandLine: { appendSwitch: vi.fn() },
      disableHardwareAcceleration: vi.fn(),
      exit: vi.fn(),
      getPath: (name: string) => set[name] ?? "",
      isPackaged: true,
      on: vi.fn(),
      relaunch: vi.fn(),
      requestSingleInstanceLock: vi.fn(),
      setAppUserModelId: vi.fn(),
      setPath: (name: string, value: string) => {
        set[name] = value;
      },
      whenReady: () => Promise.resolve(),
    },
    notes: [] as string[],
    openRecoveryWindow: vi.fn(),
    paths: set,
  };
});

const { startAgainWithShell } = vi.hoisted(() => ({
  startAgainWithShell: vi.fn(),
}));

vi.mock("electron", () => ({ app }));
vi.mock("../windows/recovery-window", () => ({ openRecoveryWindow }));
vi.mock("./restart-shell", () => ({ startAgainWithShell }));
vi.mock("./startup-stages", () => ({
  noteStage: (stage: string) => notes.push(`stage ${stage}`),
  noteStartupLine: (line: string) => notes.push(line),
}));

const OPTIONS = {
  context: { launchId: "1@now", version: "3.2.0" },
  launches: [],
  reason: "stopped-twice",
} as const;

let userData = "";

beforeEach(() => {
  vi.clearAllMocks();
  notes.length = 0;
  userData = fs.mkdtempSync(path.join(os.tmpdir(), "start-recovery-"));
  paths.userData = userData;
  paths.sessionData = userData;
  app.requestSingleInstanceLock.mockReturnValue(true);
});

afterEach(() => {
  fs.rmSync(userData, { force: true, recursive: true });
});

it("gives the window a folder of its own, with the release channel the updater reads", () => {
  fs.writeFileSync(path.join(userData, "machine-preferences.json"), "{}");
  openRecoveryWindow.mockReturnValue(new Promise(() => undefined));
  vi.useFakeTimers();

  startRecovery(OPTIONS);

  const own = path.join(userData, "Recovery");
  expect(paths).toMatchObject({ sessionData: own, userData: own });
  expect(fs.existsSync(path.join(own, "machine-preferences.json"))).toBe(true);
  expect(notes).toEqual(["stage open-recovery-window"]);
  vi.useRealTimers();
});

it("puts the app's folder back when it can't start, for the launch to go on", () => {
  app.requestSingleInstanceLock.mockImplementation(() => {
    throw new Error("no lock");
  });

  expect(() => {
    startRecovery(OPTIONS);
  }).toThrow("no lock");

  expect(paths).toMatchObject({ sessionData: userData, userData });
});

it("leaves a window already up to come forward", () => {
  app.requestSingleInstanceLock.mockReturnValue(false);

  startRecovery(OPTIONS);

  expect(notes.at(-1)).toBe("lock held elsewhere, so this launch exits");
  expect(app.exit).toHaveBeenCalledWith(0);
  expect(openRecoveryWindow).not.toHaveBeenCalled();
});

it.each([
  ["fails", () => Promise.reject(new Error("no window"))],
  ["never comes up", () => new Promise(() => undefined)],
])("opens the app in its place when the window %s", async (_case, open) => {
  vi.useFakeTimers();
  openRecoveryWindow.mockImplementation(open);

  startRecovery(OPTIONS);
  await vi.advanceTimersByTimeAsync(15_000);
  vi.useRealTimers();

  expect(
    process.platform === "linux" ? startAgainWithShell : app.relaunch,
  ).toHaveBeenCalledOnce();
  expect(app.exit).toHaveBeenCalledExactlyOnceWith(0);
});
