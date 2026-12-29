import { beforeEach, expect, it, vi } from "vitest";

const { closeStartupStages, forkHostEarly, handleBootFailure, launch } =
  vi.hoisted(() => ({
    closeStartupStages: vi.fn(),
    forkHostEarly: vi.fn(),
    handleBootFailure: vi.fn(),
    launch: { opened: Promise.resolve(), opensAsUsual: true },
  }));

vi.mock("electron", () => ({
  app: { isPackaged: false, whenReady: () => Promise.resolve() },
  safeStorage: {
    getSelectedStorageBackend: () => "basic_text",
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
  forkHostEarly,
  gotTheLock: true,
  handleBootFailure,
  lockfile: undefined,
  noteLostLock: vi.fn(),
  opensAsUsual: () => launch.opensAsUsual,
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
  launch.opensAsUsual = true;
});

it.each([
  { forks: 1, launchKind: "comes up as usual", opensAsUsual: true },
  { forks: 0, launchKind: "asks something first", opensAsUsual: false },
])(
  "forks the workspace's process ahead $forks times on a launch that $launchKind",
  async ({ forks, opensAsUsual }) => {
    launch.opened = Promise.resolve();
    launch.opensAsUsual = opensAsUsual;

    await import("./boot");

    await vi.waitFor(() => {
      expect(closeStartupStages).toHaveBeenCalledOnce();
    });
    expect(forkHostEarly).toHaveBeenCalledTimes(forks);
  },
);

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
