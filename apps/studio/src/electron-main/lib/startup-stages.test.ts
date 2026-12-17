import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { STARTUP_NOTES } from "./startup-history";

const { crashReporter } = vi.hoisted(() => ({
  crashReporter: {
    addExtraParameter: vi.fn(),
    removeExtraParameter: vi.fn(),
    start: vi.fn(),
  },
}));

vi.mock("electron", () => ({ crashReporter }));

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "startup-stages-"));
  vi.resetModules();
  crashReporter.start.mockReset();
  crashReporter.addExtraParameter.mockReset();
  crashReporter.removeExtraParameter.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(dir, { force: true, recursive: true });
});

function fakeApp(chosen = "") {
  const order: string[] = [];
  crashReporter.start.mockImplementation(() => order.push("start"));
  const app = {
    commandLine: { getSwitchValue: () => chosen },
    getPath: () => dir,
    getVersion: () => "3.2.0",
    isPackaged: true,
    setPath: vi.fn((name: string, value: string) => {
      order.push(`${name}=${value}`);
    }),
  };
  return { app: app as unknown as Electron.App, order };
}

const stageLines = () =>
  fs
    .readFileSync(path.join(dir, "startup-stages.log"), "utf8")
    .trim()
    .split("\n")
    .map((line) => line.replace(/^\S+ \S+ \+\d+ms /, ""));

describe("crashDumpsDirectory", () => {
  it("takes an absolute folder from the switch and ignores a relative one", async () => {
    const { crashDumpsDirectory } = await import("./startup-stages");
    const chosen = path.join(dir, "dumps", "..", "chosen");

    expect(crashDumpsDirectory(dir, "")).toEqual({
      dir: path.join(dir, "Crashpad"),
    });
    expect(crashDumpsDirectory(dir, chosen)).toEqual({
      dir: path.join(dir, "chosen"),
    });
    expect(crashDumpsDirectory(dir, "dumps")).toEqual({
      dir: path.join(dir, "Crashpad"),
      ignored: "--crash-reporter-directory=dumps is not an absolute path",
    });
  });
});

describe("startCrashCapture", () => {
  it("points the dumps at the diagnostics folder before starting Crashpad, uploading nothing", async () => {
    const { startCrashCapture } = await import("./startup-stages");
    const { app, order } = fakeApp();

    startCrashCapture(app);

    expect(order).toEqual([
      `crashDumps=${path.join(dir, "Crashpad")}`,
      "start",
    ]);
    expect(crashReporter.start).toHaveBeenCalledWith({ uploadToServer: false });
    expect(stageLines()).toEqual([
      "version 3.2.0",
      `stage start-crash-reporter: dumps in ${path.join(dir, "Crashpad")}`,
      "crash reporter started",
    ]);
  });

  it("writes a launch's stage before it runs and says when Crashpad failed", async () => {
    const { noteStage, startCrashCapture } = await import("./startup-stages");
    const { app } = fakeApp(path.join(dir, "chosen"));
    crashReporter.start.mockImplementation(() => {
      throw new Error("no handler");
    });

    startCrashCapture(app);
    noteStage("open-workspace");

    expect(stageLines()).toEqual([
      "version 3.2.0",
      `stage start-crash-reporter: dumps in ${path.join(dir, "chosen")}`,
      "crash reporter failed to start: no handler",
      "stage open-workspace",
    ]);
    expect(fs.existsSync(path.join(dir, "chosen"))).toBe(true);
    // A reporter that never started is given no stage.
    expect(crashReporter.addExtraParameter).not.toHaveBeenCalled();
  });

  it("tags the dump with the stage once Crashpad runs, until the launch is through", async () => {
    const { closeStartupStages, noteStage, startCrashCapture } =
      await import("./startup-stages");
    startCrashCapture(fakeApp().app);

    noteStage("take-lock");

    expect(crashReporter.addExtraParameter).toHaveBeenLastCalledWith(
      "startup_stage",
      "take-lock",
    );
    closeStartupStages();
    expect(crashReporter.removeExtraParameter).toHaveBeenCalledWith(
      "startup_stage",
    );
  });

  it("starts Crashpad in its own folder when the chosen one can't be made", async () => {
    const { startCrashCapture } = await import("./startup-stages");
    const blocker = path.join(dir, "a-file");
    fs.writeFileSync(blocker, "");
    const chosen = path.join(blocker, "dumps");
    const { app, order } = fakeApp(chosen);

    startCrashCapture(app);

    expect(order).toEqual([
      `crashDumps=${path.join(dir, "Crashpad")}`,
      "start",
    ]);
    expect(stageLines()[2]).toMatch(`couldn't make ${chosen} (`);
  });

  it("notes an orderly exit of a launch that never opened the app, and none after it did", async () => {
    const listen = vi.spyOn(process, "on").mockReturnValue(process);
    const { closeStartupStages, startCrashCapture } =
      await import("./startup-stages");
    startCrashCapture(fakeApp().app);
    const [, onExit] =
      listen.mock.calls.find(([name]) => name === "exit") ?? [];

    onExit?.(0);
    expect(stageLines().at(-1)).toBe("exited with code 0");

    closeStartupStages();
    onExit?.(0);
    expect(stageLines().at(-1)).toBe("started");
  });

  it("notes a question for as long as it has no answer", async () => {
    const { startCrashCapture, waitForAnswer } =
      await import("./startup-stages");
    startCrashCapture(fakeApp().app);
    let answer = (_button: number) => {};

    const asked = waitForAnswer(
      () =>
        new Promise<number>((resolve) => {
          answer = resolve;
        }),
    );
    expect(stageLines().at(-1)).toBe(STARTUP_NOTES.asking);

    answer(1);
    await expect(asked).resolves.toBe(1);
    expect(stageLines().at(-1)).not.toBe(STARTUP_NOTES.asking);
  });

  it("starts a new stage log once the last one grows past its limit", async () => {
    fs.writeFileSync(path.join(dir, "startup-stages.log"), "x".repeat(70_000));
    const { startCrashCapture } = await import("./startup-stages");

    startCrashCapture(fakeApp().app);

    expect(fs.statSync(path.join(dir, "startup-stages.old.log")).size).toBe(
      70_000,
    );
    expect(stageLines()).toHaveLength(3);
  });
});

describe("INSTRUMENT_CRASH_AT_STAGE", () => {
  it("crashes at its stage only in a test copy", async () => {
    // Electron's, which Node's process does not have.
    const crash = vi.fn();
    Object.assign(process, { crash });
    onTestFinished(() => {
      Reflect.deleteProperty(process, "crash");
    });
    vi.stubEnv("INSTRUMENT_CRASH_AT_STAGE", "open-workspace");
    const { noteStage, startCrashCapture } = await import("./startup-stages");
    startCrashCapture(fakeApp().app);

    vi.stubEnv("INSTRUMENT_TEST_COPY", "");
    noteStage("open-workspace");
    expect(crash).not.toHaveBeenCalled();

    vi.stubEnv("INSTRUMENT_TEST_COPY", dir);
    noteStage("take-lock");
    expect(crash).not.toHaveBeenCalled();
    noteStage("open-workspace");
    expect(crash).toHaveBeenCalledOnce();
    // The stage is on disk before the crash.
    expect(stageLines().at(-1)).toBe("stage open-workspace");
  });
});

describe("pastLaunches", () => {
  it("has none in a development run, which is stopped partway all the time, unless asked", async () => {
    const { pastLaunches, startCrashCapture } =
      await import("./startup-stages");
    const { app } = fakeApp();
    Object.assign(app, { isPackaged: false });
    startCrashCapture(app);

    expect(pastLaunches(app).launches).toEqual([]);
    vi.stubEnv("INSTRUMENT_RECOVERY_WINDOW", "1");
    const { context, launches } = pastLaunches(app);
    expect(launches).toMatchObject([
      { id: context.launchId, version: "3.2.0" },
    ]);
  });

  it("reads the log this launch writes once userData has moved, as the recovery window's has", async () => {
    const { pastLaunches, startCrashCapture } =
      await import("./startup-stages");
    const { app } = fakeApp();
    startCrashCapture(app);
    Object.assign(app, { getPath: () => path.join(dir, "Recovery") });

    expect(pastLaunches(app).launches).toHaveLength(1);
  });
});
