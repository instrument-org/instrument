import { DeviceIdSchema } from "@instrument-org/workspace/electron";
import { beforeEach, expect, it, vi } from "vitest";

/*
 * What a quit approved during the launch's upgrades, and then taken back,
 * leaves of the workspace's start. The quit is the start's own; the host,
 * the upgrades and most of what the start sets up in main are stood in for.
 */

const { startRuns, upgradeWorkspace } = vi.hoisted(() => ({
  startRuns: vi.fn(() => Promise.resolve(false)),
  upgradeWorkspace:
    vi.fn<(launch: { quitUnderWay: () => boolean }) => Promise<void>>(),
}));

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
  prepareMainForHostProcess: vi.fn(),
  serveHostRuns: () => ({ startRuns }),
}));
vi.mock("./upgrade-workspace", () => ({
  launchStoreUpgrades: () => ({}),
  launchUpgrades: () => ({}),
}));
vi.mock("./records-copier", () => ({
  startRecordsCopier: () => ({ lookedOnce: () => Promise.resolve() }),
}));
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
