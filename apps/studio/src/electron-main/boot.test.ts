import { beforeEach, expect, it, vi } from "vitest";

const { closeStartupStages, handleBootFailure, launch } = vi.hoisted(() => ({
  closeStartupStages: vi.fn(),
  handleBootFailure: vi.fn(),
  launch: { opened: Promise.resolve() },
}));

vi.mock("electron", () => ({
  app: { isPackaged: false, whenReady: () => Promise.resolve() },
  safeStorage: {
    getSelectedStorageBackend: () => "basic_text",
    isEncryptionAvailable: () => true,
  },
}));
vi.mock("@instrument-org/workspace/test-copy", () => ({
  testCopy: () => undefined,
}));
vi.mock("./lib/launch-clock", () => ({ noteReady: vi.fn() }));
vi.mock("./lib/user-data-dir", () => ({ configureUserDataDirectory: vi.fn() }));
vi.mock("./lib/velopack", () => ({ answerVelopackLaunch: vi.fn() }));
vi.mock("./lib/startup-stages", () => ({
  closeStartupStages,
  noteStage: vi.fn(),
  noteStartupLine: vi.fn(),
  pastLaunches: () => ({
    context: { launchId: "1@now", version: "3.2.0" },
    launches: [],
  }),
  startCrashCapture: vi.fn(),
  waitForAnswer: (ask: () => unknown) => ask(),
}));
vi.mock("./before-ready", () => ({
  gotTheLock: true,
  handleBootFailure,
  lockfile: undefined,
  noteLostLock: vi.fn(),
  showEarlyWindow: vi.fn(),
}));
vi.mock("./index", () => ({
  get opened() {
    return launch.opened;
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

it("counts a launch as started only once its windows are up", async () => {
  let open = () => {};
  launch.opened = new Promise((resolve) => {
    open = resolve;
  });

  await import("./boot");
  await vi.dynamicImportSettled();
  expect(closeStartupStages).not.toHaveBeenCalled();

  open();
  await vi.waitFor(() => {
    expect(closeStartupStages).toHaveBeenCalledOnce();
  });
});

it("answers for a launch that throws after its last module has loaded", async () => {
  const failure = new Error("no workspace");
  launch.opened = Promise.reject(failure);

  await import("./boot");

  await vi.waitFor(() => {
    expect(handleBootFailure).toHaveBeenCalledWith(failure);
  });
  expect(closeStartupStages).not.toHaveBeenCalled();
});
