import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { setupBinDirectory } from "./lib/setup-bin-directory";

/**
 * Main's own PATH through the boot steps that set up the PATH programs run
 * with: `before-ready.ts` starting the login shell's read, and
 * `setupBinDirectory` making the runtime `bin/` links. A process main starts
 * inherits main's PATH, so it stays the one the app was launched with.
 */

const state = vi.hoisted(() => ({ shell: "", userData: "" }));
const { info } = vi.hoisted(() => ({ info: vi.fn() }));

vi.mock("@/electron-main/thread-pool", () => ({}));
vi.mock("@/electron-main/setup-environment", () => ({}));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: true } }));
vi.mock("electron", () => ({
  app: {
    getAppPath: () => path.join(os.tmpdir(), "launch-path-no-app"),
    getPath: () => state.userData,
    isPackaged: false,
    on: vi.fn(),
  },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
}));
vi.mock("./lib/electron-logger", () => ({ logger: { info } }));
vi.mock("./lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./lib/launch-hand-overs", () => ({ catchHandOvers: vi.fn() }));
vi.mock("./lib/quit", () => ({ quitsWithLastWindow: () => false }));
vi.mock("./lib/register-crash-diagnostics", () => ({
  registerCrashDiagnostics: vi.fn(),
}));
vi.mock("./lib/single-instance-lockfile", () => ({
  clearLeftoverLockfile: vi.fn(),
  noteLostLock: vi.fn(),
}));
vi.mock("./lib/startup-stages", () => ({ noteStage: vi.fn() }));
vi.mock("./lib/system-proxy", () => ({ installSystemProxy: vi.fn() }));
vi.mock("./lib/handle-boot-failure", () => ({ handleBootFailure: vi.fn() }));
vi.mock("./lib/workspace-host-fork", () => ({ forkHostEarly: vi.fn() }));
vi.mock("./windows/early-window", () => ({
  opensAsUsual: vi.fn(),
  showEarlyWindow: vi.fn(),
}));
// The person's own login shell would read their rc files; a stand-in prints
// a PATH at once.
vi.mock("@instrument-org/workspace/launch", async (importOriginal) => {
  const launch =
    await importOriginal<typeof import("@instrument-org/workspace/launch")>();
  return {
    ...launch,
    startLoginShellPath: (
      options: Parameters<typeof launch.startLoginShellPath>[0],
    ) => {
      launch.startLoginShellPath({ ...options, shell: state.shell });
    },
  };
});

const launched = process.env.PATH;

beforeAll(async () => {
  state.userData = await fs.mkdtemp(path.join(os.tmpdir(), "launch-path-"));
  state.shell = path.join(state.userData, "shell");
  await fs.writeFile(
    state.shell,
    `#!/bin/sh\nprintf '_INSTRUMENT_SHELL_PATH_'\necho "PATH=/shell/bin:$PATH"\nprintf '_INSTRUMENT_SHELL_PATH_'\n`,
    { mode: 0o755 },
  );
});

afterAll(async () => {
  process.env.PATH = launched;
  await fs.rm(state.userData, { force: true, recursive: true });
});

it.skipIf(process.platform === "win32")(
  "leaves main's PATH as it was launched with",
  async () => {
    await import("./before-ready");
    await setupBinDirectory();
    await vi.waitFor(() => {
      expect(info).toHaveBeenCalledWith(
        expect.stringMatching(/^Login shell PATH read/),
      );
    });

    expect(process.env.PATH).toBe(launched);
  },
);
