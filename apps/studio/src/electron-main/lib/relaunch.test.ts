import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import {
  installStagedUpdateAtFolderStep,
  relaunchApp,
  restartNow,
  setRestartUpdater,
} from "./relaunch";
import { restartCommand } from "./restart-shell";

const app = vi.hoisted(() => ({
  exit: vi.fn(),
  isPackaged: true,
  quit: vi.fn(),
  relaunch: vi.fn(),
}));
vi.mock("electron", () => ({ app }));
vi.mock("./quit", () => ({
  approveQuitQuietly: vi.fn(() => false),
  isQuitApproved: vi.fn(() => true),
  requestQuitApproval: vi.fn(async () => true),
}));
// The attempts the machine's state file has counted for the staged version.
const installAttempts = vi.hoisted(() => ({ count: 0 }));
vi.mock("../stores/machine/state", () => ({
  readAutomaticRestart: () => ({
    attempts: installAttempts.count,
    lastAt: undefined,
  }),
  recordInstallAttempt: () => {
    installAttempts.count += 1;
  },
}));
const deferInstallOnQuit = vi.hoisted(() => vi.fn());
vi.mock("./update", () => ({ deferInstallOnQuit }));

// The restart's own shell must not start during a test; the programs a test
// runs itself go through.
const startsRestart = vi.hoisted(() => ({ value: false }));
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn: (...args: Parameters<typeof actual.spawn>) =>
      startsRestart.value ? { unref: vi.fn() } : actual.spawn(...args),
  };
});

describe("relaunchApp on Linux", () => {
  const platform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.unstubAllEnvs();
    startsRestart.value = false;
    vi.clearAllMocks();
  });

  it.each([
    ["an AppImage", "/home/me/Instrument.AppImage", 1],
    ["a package", undefined, 0],
  ])(
    "leaves a staged update for a later quit only for %s",
    async (_build, appImage, deferred) => {
      Object.defineProperty(process, "platform", { value: "linux" });
      vi.stubEnv("APPIMAGE", appImage);
      startsRestart.value = true;
      await expect(relaunchApp({ beforeRestart: vi.fn() })).resolves.toBe(
        "relaunching",
      );
      expect(deferInstallOnQuit).toHaveBeenCalledTimes(deferred);
      expect(app.quit).toHaveBeenCalledOnce();
    },
  );
});

describe("a restart with an update staged", () => {
  const platform = process.platform;
  const updater = (outcome: "failed" | "installing") => ({
    installsUnattended: true,
    quitAndInstall: vi.fn(
      async (mode?: { confirm: (version: string) => Promise<boolean> }) => {
        if (!(await mode?.confirm("9.9.9"))) {
          return { type: "quit-canceled" as const };
        }
        return outcome === "installing"
          ? { type: "installing" as const }
          : { message: "Couldn’t install", type: "failed" as const };
      },
    ),
    readiness: () => ({
      stagedSince: 0,
      type: "ready" as const,
      version: "9.9.9",
    }),
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    setRestartUpdater(undefined);
    vi.clearAllMocks();
  });

  it.each([
    ["relaunchApp", () => relaunchApp({ beforeRestart: vi.fn() })],
    ["restartNow", () => restartNow()],
  ])(
    "%s installs it instead of starting the old version",
    async (_name, restart) => {
      Object.defineProperty(process, "platform", { value: "darwin" });
      const staged = updater("installing");
      setRestartUpdater(staged);
      await restart();
      expect(staged.quitAndInstall).toHaveBeenCalledOnce();
      expect(app.relaunch).not.toHaveBeenCalled();
      expect(app.quit).not.toHaveBeenCalled();
      expect(app.exit).not.toHaveBeenCalled();
    },
  );

  it("stops installing at setup's folder step once a version has had its tries", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    installAttempts.count = 0;
    setRestartUpdater(updater("installing"));
    // Each a launch whose install brought the same version back.
    await expect(installStagedUpdateAtFolderStep()).resolves.toBe(true);
    await expect(installStagedUpdateAtFolderStep()).resolves.toBe(true);
    await expect(installStagedUpdateAtFolderStep()).resolves.toBe(false);
    expect(installAttempts.count).toBe(2);
  });

  it("restarts as usual when the install does not start", async () => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    setRestartUpdater(updater("failed"));
    await expect(relaunchApp({ beforeRestart: vi.fn() })).resolves.toBe(
      "relaunching",
    );
    expect(app.relaunch).toHaveBeenCalledOnce();
    expect(app.quit).toHaveBeenCalledOnce();
  });
});

describe.skipIf(process.platform === "win32")("restartCommand", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "relaunch-"));
  const planted = path.join(dir, "planted");
  // A `sleep` first on PATH, as a program could leave in the runtime
  // folder's bin/ where nothing holds it.
  writeFileSync(
    path.join(dir, "sleep"),
    `#!/bin/sh\ntouch '${planted}'\nexec /bin/sleep "$@"\n`,
  );
  chmodSync(path.join(dir, "sleep"), 0o755);

  afterAll(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it.each([
    ["bash", true],
    ["sh", false],
  ])(
    "waits under %s with the system's sleep, then starts the app",
    async (_shell, bash) => {
      const running = spawn("/bin/sleep", ["0.3"]);
      const exited = new Promise((resolve) => running.once("exit", resolve));
      const { args, file } = restartCommand({
        argv: ["started", "again"],
        bash,
        executable: "/bin/echo",
        pid: running.pid ?? 0,
      });
      const restarted = await promisify(execFile)(file, args, {
        env: { PATH: `${dir}:${process.env.PATH ?? ""}` },
      });
      await exited;
      expect(restarted.stdout).toBe("started again\n");
      expect(existsSync(planted)).toBe(false);
    },
  );
});
