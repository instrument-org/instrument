import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { startRecovery } from "./start-recovery";
import { parseLaunches } from "./startup-history";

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
  pastLaunches: () => ({
    context: { ...OPTIONS.context, isAlive: () => true },
    launches: parseLaunches(log.join("\n")),
  }),
  noteStage: (stage: string) => notes.push(`stage ${stage}`),
  noteStartupLine: (line: string) => notes.push(line),
}));

const OPTIONS = {
  context: { launchId: `1@${new Date().toISOString()}`, version: "3.2.0" },
  launches: [],
  reason: "stopped-twice",
} as const;

/** The stage log's lines as a launch that loses the lock reads them. */
const log: string[] = [];
const noteFrom = (launch: string, text: string) =>
  log.push(`${new Date().toISOString()} ${launch} +1ms ${text}`);

let userData = "";

beforeEach(() => {
  vi.clearAllMocks();
  notes.length = 0;
  log.length = 0;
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

it("closes the window once the app has opened beside it", async () => {
  vi.useFakeTimers();
  try {
    const close = vi.fn();
    openRecoveryWindow.mockResolvedValue({ close, comeForward: vi.fn() });

    startRecovery(OPTIONS);
    await vi.advanceTimersByTimeAsync(5000);
    expect(close).not.toHaveBeenCalled();

    const at = new Date(Date.now() + 1000).toISOString();
    log.push(`${at} 2@${at} +1ms started`);
    await vi.advanceTimersByTimeAsync(1000);
    expect(close).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("leaves a window already up to come forward", () => {
  app.requestSingleInstanceLock.mockReturnValue(false);
  const other = `2@${new Date().toISOString()}`;
  noteFrom(other, "stage open-recovery-window");

  startRecovery(OPTIONS);

  expect(notes.at(-1)).toBe("lock held elsewhere, so this launch exits");
  expect(app.exit).toHaveBeenCalledWith(0);
  expect(openRecoveryWindow).not.toHaveBeenCalled();
});

it("lets the launch go on when the lock can't be had and no window is up, with nothing of the window's set", () => {
  app.requestSingleInstanceLock.mockReturnValue(false);
  noteFrom(OPTIONS.context.launchId, "stage open-recovery-window");

  expect(() => {
    startRecovery(OPTIONS);
  }).toThrow("lock");

  expect(paths).toMatchObject({ sessionData: userData, userData });
  expect(app.exit).not.toHaveBeenCalled();
  expect(app.commandLine.appendSwitch).not.toHaveBeenCalled();
  expect(app.disableHardwareAcceleration).not.toHaveBeenCalled();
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

it("opens the app when the window can't come up", async () => {
  openRecoveryWindow.mockRejectedValue(new Error("no renderer"));

  startRecovery(OPTIONS);

  await vi.waitFor(() => {
    expect(app.exit).toHaveBeenCalledWith(0);
  });
  expect(notes).toContain("recovery window didn't open: no renderer");
  expect(
    app.relaunch.mock.calls.length + startAgainWithShell.mock.calls.length,
  ).toBe(1);
});

it("opens the app when the window takes too long", async () => {
  vi.useFakeTimers();
  try {
    // Closing the window on the way out fails the page it was loading.
    openRecoveryWindow.mockReturnValue(
      new Promise((_resolve, reject) => {
        app.exit.mockImplementationOnce(() => {
          reject(new Error("ERR_FAILED"));
        });
      }),
    );

    startRecovery(OPTIONS);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(notes).toContain("recovery window didn't open: it took too long");
    expect(
      app.relaunch.mock.calls.length + startAgainWithShell.mock.calls.length,
    ).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});
