import { DeviceIdSchema } from "@instrument-org/workspace/device";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

/*
 * What the workspace's start leaves in main: where the package's own code
 * run there reports its errors, and what a quit approved during the launch's
 * upgrades, and then taken back, leaves of the start. The quit is the start's own; the host,
 * the upgrades and most of what the start sets up in main are stood in for.
 */

const {
  moveDraftsIn,
  requestDownload,
  reported,
  startGettingStarted,
  startRecordsCopier,
  startRuns,
  upgradeWorkspace,
  workspace,
} = vi.hoisted(() => ({
  moveDraftsIn: vi.fn(),
  reported: vi.fn(),
  requestDownload: vi.fn<(file: string) => Promise<void>>(),
  startGettingStarted: vi.fn(),
  startRecordsCopier: vi.fn(() => ({ lookedOnce: () => Promise.resolve() })),
  startRuns: vi.fn(() => Promise.resolve(false)),
  upgradeWorkspace:
    vi.fn<(launch: { quitUnderWay: () => boolean }) => Promise<void>>(),
  workspace: { dir: "" },
}));

vi.mock("@instrument-org/workspace/upgrade", () => ({ upgradeWorkspace }));
// A development run, whose quit asks nothing.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: true } }));
vi.mock("electron", () => ({
  app: { isPackaged: false, on: vi.fn(), quit: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: {},
}));
vi.mock("./workspace-host", () => ({
  computerSleeps: () => 0,
  startWorkspaceHost: () => ({}),
  workspaceProcessStoppedAt: () => undefined,
}));
vi.mock("./workspace-host-process", () => ({
  serveHostRuns: () => ({ startRuns }),
}));
vi.mock("./upgrade-workspace", () => ({
  launchUpgrades: () => ({}),
  moveDraftsIn,
  noteLaunchStartedOver: vi.fn(),
}));
vi.mock("./records-copier", () => ({
  startRecordsCopier,
}));
vi.mock("./capture-server-exception", () => ({
  captureFor: () => reported,
  captureServerException: reported,
}));
vi.mock("./mac-native", () => ({ requestDownload }));
vi.mock("./electron-logger", () => {
  const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return {
    createScopedLogger: () => log,
    flushLog: () => Promise.resolve(),
    logger: { ...log, scope: () => log },
  };
});
vi.mock("./get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspace.dir,
  workspaceInAppData: () => true,
}));
vi.mock("../browser-view/manager", () => ({
  getBrowserViewManager: () => ({}),
}));
vi.mock("../getting-started/make-getting-started", () => ({
  startGettingStarted,
}));
vi.mock("../windows/app-window", () => ({}));
vi.mock("./main-services", () => ({ mainServices: vi.fn() }));
vi.mock("./main-services/start-values", () => ({
  appStartValues: () => ({}),
}));
vi.mock("./relaunch", () => ({}));
vi.mock("./setup-facts", () => ({ noteRecordsLookedOnce: vi.fn() }));
vi.mock("./window-host-ports", () => ({
  expectWindowHostPorts: vi.fn(),
  startWindowHostPorts: vi.fn(),
}));

const DEVICE = DeviceIdSchema.parse("dev_AAAAAAAA");

// Every test loads the start's code afresh, which takes seconds on a busy
// computer.
vi.setConfig({ testTimeout: 30_000 });

/** The start and its quit, afresh for each launch. */
async function launch() {
  vi.resetModules();
  const { createWorkspaceActor } = await import("./create-workspace-actor");
  const quit = await import("./quit");
  return { quit, start: () => createWorkspaceActor(DEVICE) };
}

/** Lets every promise already settled run on. */
const settled = () => new Promise(setImmediate);

beforeEach(() => {
  moveDraftsIn.mockClear();
  startGettingStarted.mockClear();
  startRuns.mockClear();
  upgradeWorkspace.mockReset();
  workspace.dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-workspace-"));
});

afterEach(() => {
  fs.rmSync(workspace.dir, { force: true, recursive: true });
});

/** The marks of a workspace in this build's shape. */
const THIS_SHAPE = { formatVersion: 2, layoutVersion: 9 };

/** Opens a workspace whose record gives its shape as `marks`. */
function markedWith(marks: Record<string, unknown>) {
  const dataDir = path.join(workspace.dir, ".instrument");
  fs.mkdirSync(dataDir);
  fs.writeFileSync(
    path.join(dataDir, "workspace.json"),
    JSON.stringify({ name: "Workspace", ...marks }),
  );
}

it("sets nothing going under a quit approved after a start that failed, until it is taken back", async () => {
  markedWith(THIS_SHAPE);
  const { quit, start } = await launch();
  upgradeWorkspace.mockResolvedValue(undefined);
  startRecordsCopier.mockImplementationOnce(() => {
    throw new Error("The copier could not start");
  });
  await expect(start()).rejects.toThrow("The copier could not start");
  expect(await quit.requestQuitApproval()).toBe(true);

  const starting = start();
  await settled();
  expect(startRuns).not.toHaveBeenCalled();
  expect(upgradeWorkspace).not.toHaveBeenCalled();

  // The update could not be installed.
  quit.withdrawQuitApproval();
  await starting;

  expect(startRuns).toHaveBeenCalledOnce();
  expect(upgradeWorkspace).toHaveBeenCalledOnce();
});

it.each([
  ["with steps left, making them again", true, 2],
  ["with every step done, making none again", false, 1],
])(
  "goes on once a quit approved under the upgrades is taken back %s",
  async (_case, hasStepsLeft, tries) => {
    markedWith(THIS_SHAPE);
    const { quit, start } = await launch();
    upgradeWorkspace.mockImplementationOnce(async ({ quitUnderWay }) => {
      // Restart to Update, agreed to while a step runs.
      expect(await quit.requestQuitApproval()).toBe(true);
      if (hasStepsLeft) {
        quitUnderWay();
      }
    });
    upgradeWorkspace.mockResolvedValue(undefined);

    await start();
    await vi.waitFor(() => {
      expect(quit.isQuitUnderWay()).toBe(true);
    });
    await settled();
    expect(upgradeWorkspace).toHaveBeenCalledOnce();

    // The update could not be installed.
    quit.withdrawQuitApproval();
    await settled();

    expect(upgradeWorkspace).toHaveBeenCalledTimes(tries);
  },
);

it.each([
  [
    "brings a workspace in this build's shape the rest of the way",
    THIS_SHAPE,
    1,
  ],
  [
    "changes nothing in the folder a 2.0 beta left",
    { formatVersion: 1, layoutVersion: 8 },
    0,
  ],
])("%s", async (_case, marks, times) => {
  markedWith(marks);
  upgradeWorkspace.mockResolvedValue(undefined);
  const { start } = await launch();

  await start();
  await settled();

  expect(startRuns).toHaveBeenCalledOnce();
  expect(moveDraftsIn).toHaveBeenCalledTimes(times);
  expect(upgradeWorkspace).toHaveBeenCalledTimes(times);
  expect(startGettingStarted).toHaveBeenCalledTimes(times);
});

it("reports a cloud file main asked for that could not be downloaded", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "main-files-"));
  onTestFinished(() => {
    fs.rmSync(folder, { recursive: true });
  });
  const draft = path.join(folder, "DRAFT.md");
  fs.writeFileSync(draft, "Plan the trip");
  const failure = new Error("The download could not start");
  requestDownload.mockRejectedValue(failure);
  upgradeWorkspace.mockResolvedValue(undefined);
  const { start } = await launch();
  await start();

  const { askForDownload } =
    await import("@instrument-org/workspace/workspace-files");
  askForDownload(draft);
  await settled();

  expect(reported).toHaveBeenCalledWith(failure);
});
