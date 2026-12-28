import { DeviceIdSchema } from "@instrument-org/workspace/device";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

/*
 * What the workspace's start leaves in main: where the package's own code
 * run there reports its errors, and what a quit approved during the launch's
 * upgrades, and then taken back, leaves of the start. The quit is the start's own; the host,
 * the upgrades and most of what the start sets up in main are stood in for.
 */

const { requestDownload, reported, startRuns, upgradeWorkspace } = vi.hoisted(
  () => ({
    reported: vi.fn(),
    requestDownload: vi.fn<(file: string) => Promise<void>>(),
    startRuns: vi.fn(() => Promise.resolve(false)),
    upgradeWorkspace:
      vi.fn<(launch: { quitUnderWay: () => boolean }) => Promise<void>>(),
  }),
);

vi.mock("@instrument-org/workspace/upgrade", () => ({
  upgradeWorkspace,
  upgradeWorkspaceStores: () => Promise.resolve(),
}));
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
  launchStoreUpgrades: () => ({}),
  launchUpgrades: () => ({}),
}));
vi.mock("./records-copier", () => ({
  startRecordsCopier: () => ({ lookedOnce: () => Promise.resolve() }),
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
  getWorkspaceFolder: () => "workspace",
  workspaceInAppData: () => true,
}));
vi.mock("../browser-view/manager", () => ({
  getBrowserViewManager: () => ({}),
  moveOpenPages: vi.fn(),
}));
vi.mock("../getting-started/make-getting-started", () => ({
  startGettingStarted: vi.fn(),
}));
vi.mock("../windows/app-window", () => ({}));
vi.mock("./main-services", () => ({ mainServices: vi.fn() }));
vi.mock("./main-services/start-values", () => ({
  appStartValues: () => ({}),
}));
vi.mock("./relaunch", () => ({}));
vi.mock("./setup-facts", () => ({ noteRecordsLookedOnce: vi.fn() }));
vi.mock("./window-host-ports", () => ({ startWindowHostPorts: vi.fn() }));

const DEVICE = DeviceIdSchema.parse("dev_AAAAAAAA");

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
  startRuns.mockClear();
  upgradeWorkspace.mockReset();
});

it.each([
  ["with steps left, making them again", true, 2],
  ["with every step done, making none again", false, 1],
])(
  "goes on once a quit approved under the upgrades is taken back %s",
  async (_case, hasStepsLeft, tries) => {
    const { quit, start } = await launch();
    upgradeWorkspace.mockImplementationOnce(async ({ quitUnderWay }) => {
      // Restart to Update, agreed to while a step runs.
      expect(await quit.requestQuitApproval()).toBe(true);
      if (hasStepsLeft) {
        quitUnderWay();
      }
    });
    upgradeWorkspace.mockResolvedValue(undefined);

    const starting = start();
    await vi.waitFor(() => {
      expect(quit.isQuitUnderWay()).toBe(true);
    });
    await settled();
    expect(startRuns).not.toHaveBeenCalled();

    // The update could not be installed.
    quit.withdrawQuitApproval();
    await starting;

    expect(upgradeWorkspace).toHaveBeenCalledTimes(tries);
    expect(startRuns).toHaveBeenCalledOnce();
  },
);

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
