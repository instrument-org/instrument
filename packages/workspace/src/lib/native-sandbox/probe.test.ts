import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type NativeReach } from "./index";

const execFileSync = vi.hoisted(() => vi.fn());

// The kernel settings and the bubblewrap install a Linux case reads.
const files = vi.hoisted(() => ({
  bwrap: true,
  settings: {} as Record<string, string>,
}));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    existsSync: (file: string) =>
      file === "/usr/bin/bwrap" ? files.bwrap : fs.existsSync(file),
    readFileSync: (file: string, ...rest: unknown[]): unknown =>
      file.startsWith("/proc/sys/")
        ? (files.settings[file] ??
          failure({ code: "ENOENT", message: `no ${file}` }))
        : (fs.readFileSync as (...args: unknown[]) => unknown)(file, ...rest),
  };
});

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFileSync,
}));

// Each case reloads the module and so a fresh config holder; places with no
// Seatbelt launcher keep every wrapped command on sandbox-exec. Before the
// workspace starts there is no config and no places, and reading them throws.
const config = vi.hoisted(() => ({
  isAllowed: false as "not read" | boolean,
  started: true,
}));

vi.mock("../workspace-config", () => ({
  hasWorkspaceConfig: () => config.started,
  setWorkspaceConfig: () => undefined,
}));

vi.mock("../workspace-places", () => ({
  workspacePlaces: () => {
    if (!config.started) {
      throw new Error("No workspace places");
    }
    return {};
  },
}));

const reach: NativeReach = {
  readOnly: [],
  readWrite: [],
  rules: { home: "/nope/home", rules: [], dangerouslyAllowEveryFolder: false },
};

/** The probe failing as execFileSync reports a timeout or a refusal. */
function failure(fields: Record<string, unknown>): never {
  throw Object.assign(new Error("probe"), fields);
}

/** Has the module each case loads read whether programs may run with no sandbox from `config`. */
async function answerIsAllowed(): Promise<void> {
  const { installProgramsWithoutSandbox } =
    await import("./programs-without-sandbox");
  installProgramsWithoutSandbox({
    programsWithoutSandbox: () => config.isAllowed,
  });
}

const platform = process.platform;

describe("the sandbox probe on macOS", () => {
  beforeEach(async () => {
    vi.resetModules();
    await answerIsAllowed();
    execFileSync.mockReset();
    config.isAllowed = false;
    config.started = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.defineProperty(process, "platform", { value: "darwin" });
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.restoreAllMocks();
  });

  it("refuses a command when the probe timed out, then probes again", async () => {
    const { NativeSandboxUnavailableError, wrapNativeCommand } =
      await import("./index");
    execFileSync.mockImplementationOnce(() =>
      failure({ code: "ETIMEDOUT", signal: "SIGTERM", status: null }),
    );
    expect(() => wrapNativeCommand("cat", [], reach)).toThrow(
      NativeSandboxUnavailableError,
    );
    expect(console.warn).toHaveBeenCalledOnce();
    // The next command probes again, and runs sandboxed once it answers.
    execFileSync.mockImplementationOnce(() => Buffer.from(""));
    expect(wrapNativeCommand("cat", [], reach).file).toBe(
      "/usr/bin/sandbox-exec",
    );
    expect(execFileSync).toHaveBeenCalledTimes(2);
  });

  it("refuses a command whatever Seatbelt printed, and asks again", async () => {
    const {
      NativeSandboxUnavailableError,
      nativeSandboxOff,
      wrapNativeCommand,
    } = await import("./index");
    execFileSync.mockImplementation(() =>
      failure({
        status: 71,
        stderr: "sandbox-exec: sandbox_apply: Operation not permitted\n",
      }),
    );
    expect(() => wrapNativeCommand("cat", ["x"], reach)).toThrow(
      NativeSandboxUnavailableError,
    );
    expect(() => wrapNativeCommand("cat", ["x"], reach)).toThrow(
      NativeSandboxUnavailableError,
    );
    expect(execFileSync).toHaveBeenCalledTimes(2);
    expect(nativeSandboxOff()).toBe("did-not-start");
  });
});

describe("the sandbox probe on Linux", () => {
  beforeEach(async () => {
    vi.resetModules();
    await answerIsAllowed();
    execFileSync.mockReset();
    config.isAllowed = false;
    config.started = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    Object.defineProperty(process, "platform", { value: "linux" });
    files.bwrap = true;
    files.settings = {};
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.restoreAllMocks();
  });

  it.each([
    ["/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "1"],
    ["/proc/sys/kernel/unprivileged_userns_clone", "0"],
    ["/proc/sys/user/max_user_namespaces", "0"],
  ])(
    "says why when %s is %s, and runs a command only once the person allows it",
    async (setting, value) => {
      const {
        NativeSandboxUnavailableError,
        nativeSandboxOff,
        wrapNativeCommand,
      } = await import("./index");
      files.settings[setting] = value;
      execFileSync.mockImplementation(() =>
        failure({ status: 1, stderr: "bwrap: anything at all\n" }),
      );
      expect(nativeSandboxOff()).toBe("user-namespaces-closed");
      expect(() => wrapNativeCommand("cat", ["x"], reach)).toThrow(
        NativeSandboxUnavailableError,
      );
      config.isAllowed = true;
      expect(wrapNativeCommand("cat", ["x"], reach).kind).toBe("unwrapped");
    },
  );

  // "Permission denied" from a failure the settings do not explain was once
  // read as namespaces closed, and ran every command with no rules.
  it("refuses a command when the settings leave namespaces open, whatever bwrap printed", async () => {
    const {
      NativeSandboxUnavailableError,
      nativeSandboxOff,
      wrapNativeCommand,
    } = await import("./index");
    files.settings["/proc/sys/kernel/apparmor_restrict_unprivileged_userns"] =
      "0";
    execFileSync.mockImplementation(() =>
      failure({ status: 1, stderr: "bwrap: Permission denied\n" }),
    );
    expect(() => wrapNativeCommand("cat", ["x"], reach)).toThrow(
      NativeSandboxUnavailableError,
    );
    expect(nativeSandboxOff()).toBe("did-not-start");
  });

  it("says so where bubblewrap is not installed, and runs nothing until allowed", async () => {
    const {
      NativeSandboxUnavailableError,
      nativeSandboxOff,
      wrapNativeCommand,
    } = await import("./index");
    files.bwrap = false;
    execFileSync.mockImplementation(() => failure({ code: "ENOENT" }));
    expect(() => wrapNativeCommand("cat", ["x"], reach)).toThrow(
      NativeSandboxUnavailableError,
    );
    expect(nativeSandboxOff()).toBe("no-bubblewrap");
  });

  it("runs nothing while whether the person allows it was not read, and says that", async () => {
    const { wrapNativeCommand } = await import("./index");
    files.bwrap = false;
    execFileSync.mockImplementation(() => failure({ code: "ENOENT" }));
    config.isAllowed = "not read";
    expect(() =>
      wrapNativeCommand("cat", ["x"], reach),
    ).toThrowErrorMatchingInlineSnapshot(
      `[NativeSandboxUnavailableError: cat did not run: no sandbox holds programs to the permission settings on this computer, and Instrument could not read whether the person allows them without one, so it runs none. Settings › Permissions says why and has the switch; tell them, and don't look for another way to run it. The shell's own commands and your file tools still work.]`,
    );
  });

  // Help lists its notices from the moment the window opens, before the
  // workspace has a config to probe with, and a listing then threw
  // (e5fc86cbc). Nothing runs a command before then.
  it("reports nothing before the workspace has started", async () => {
    const { nativeSandboxOff } = await import("./index");
    files.bwrap = false;
    config.started = false;
    expect(nativeSandboxOff()).toBeUndefined();
  });
});
