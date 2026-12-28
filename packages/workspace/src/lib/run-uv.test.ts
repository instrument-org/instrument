import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { wrapNativeCommand } from "./native-sandbox";
import {
  ensureManagedPython,
  managedPythonInterpreter,
  runUvCommand,
} from "./run-uv";
import { runtimeLayout } from "./runtime-dir";
import { workDir } from "./work-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workspacePlaces } from "./workspace-places";

vi.mock("execa");
vi.mock(import("./program-runner"), () => ({ runProgram: vi.fn() }));
vi.mock(import("./native-sandbox"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, wrapNativeCommand: vi.fn(actual.wrapNativeCommand) };
});

describe("runUvCommand", () => {
  it("returns a spawn diagnostic when uv is unavailable", async () => {
    const { execa } = await import("execa");
    vi.mocked(execa).mockResolvedValueOnce({
      all: "",
      exitCode: undefined,
      shortMessage: "Command failed with ENOENT: uv --version",
      stdout: "",
    } as never);

    const { chatId } = createMockChatConfig(ChatIdSchema.parse("missing-uv"));
    const result = await runUvCommand({ args: ["--version"], chatId });

    expect(result).toMatchObject({
      combined: "Command failed with ENOENT: uv --version",
      exitCode: 1,
    });
  });

  it("says which Python there is when the chat's uv wants another", async () => {
    const { execa } = await import("execa");
    vi.mocked(execa).mockResolvedValueOnce({
      all: "error: No interpreter found for Python 3.11 in managed installations",
      exitCode: 2,
      stdout: "",
    } as never);

    const { chatId } = createMockChatConfig(ChatIdSchema.parse("other-python"));
    const result = await runUvCommand({
      args: ["venv", "--python", "3.11"],
      chatId,
    });

    expect(result.combined).toContain("Only Python 3.12 is available");
  });

  it("holds uv to the chat's reach", async () => {
    const { execa } = await import("execa");
    vi.mocked(execa).mockResolvedValueOnce({
      all: "",
      exitCode: 0,
      stdout: "",
    } as never);
    const { chatId } = createMockChatConfig(ChatIdSchema.parse("uv-reach"));
    const config = getWorkspaceConfig();
    setWorkspaceConfig({ ...config, nativeSandbox: true });
    try {
      await runUvCommand({ args: ["pip", "list"], chatId });
    } finally {
      setWorkspaceConfig(config);
    }
    const reach = vi.mocked(wrapNativeCommand).mock.lastCall?.[2];
    expect(reach?.readWrite).toContain(workDir(chatId));
  });
});

describe("ensureManagedPython", () => {
  it("installs the managed Python as the app, from the mirror and then uv's own hosts, reinstalls one that fails, again after a failure, then not again", async () => {
    const { runProgram } = await import("./program-runner");
    vi.mocked(runProgram).mockClear();
    vi.mocked(wrapNativeCommand).mockClear();
    const offline = { all: "offline", exitCode: 2, stdout: "" };
    const missingFile = {
      all: "Python installation is missing a `_sysconfigdata_` file",
      exitCode: 2,
      stdout: "",
    };
    vi.mocked(runProgram)
      // Offline: the install and the reinstall fail from both.
      .mockResolvedValueOnce(offline)
      .mockResolvedValueOnce(offline)
      .mockResolvedValueOnce(offline)
      .mockResolvedValueOnce(offline)
      // An install with files missing, which only a reinstall repairs, and
      // a mirror without the build.
      .mockResolvedValueOnce(missingFile)
      .mockResolvedValueOnce(missingFile)
      .mockResolvedValueOnce({ all: "HTTP 404", exitCode: 2, stdout: "" })
      .mockResolvedValueOnce({ all: "", exitCode: 0, stdout: "" });

    await expect(ensureManagedPython()).resolves.toEqual({
      exitCode: 2,
      output: "offline",
    });
    await expect(ensureManagedPython()).resolves.toBeUndefined();
    await expect(ensureManagedPython()).resolves.toBeUndefined();

    const runs = vi.mocked(runProgram).mock.calls.map(([run]) => run);
    expect(runs).toHaveLength(8);
    const mirror =
      "https://releases.instrument.work/mirror/python-build-standalone";
    expect(
      runs.map((run) => run.env?.UV_PYTHON_INSTALL_MIRROR ?? "uv's own"),
    ).toEqual([
      mirror,
      "uv's own",
      mirror,
      "uv's own",
      mirror,
      "uv's own",
      mirror,
      "uv's own",
    ]);
    const run = runs.at(-1);
    expect([run?.file, ...(run?.args ?? [])].join(" ")).toMatch(
      /python install --reinstall --no-bin --no-registry 3\.12$/,
    );
    // Outside any chat's reach, with downloads on for this one install.
    expect(wrapNativeCommand).not.toHaveBeenCalled();
    if (process.platform !== "linux") {
      // A company network's own root is only in the computer's list.
      expect(run?.env.SSL_CERT_FILE).toContain("certificates.pem");
    }
    expect(run?.env).toMatchObject({
      UV_PYTHON_DOWNLOADS: "automatic",
      UV_PYTHON_INSTALL_DIR: path.join(workspacePlaces().runtimeDir, "python"),
    });
  });
});

describe("foundManagedPython", () => {
  /** `run-uv` as a thread that has asked uv nothing reads it, with this thread's config. */
  const onAnotherThread = async () => {
    const config = getWorkspaceConfig();
    vi.resetModules();
    const fresh = await import("./workspace-config");
    fresh.setWorkspaceConfig(config);
    return import("./run-uv");
  };
  const layout = () => runtimeLayout(workspacePlaces().runtimeDir);
  const keptFile = () => path.join(layout().preload, "managed-python-3.12");
  const installed = () => {
    const python = path.join(layout().python, "cpython-3.12-test", "python3");
    mkdirSync(path.dirname(python), { recursive: true });
    writeFileSync(python, "");
    return python;
  };

  it("is where uv said the interpreter is, on a thread that has not asked", async () => {
    createMockChatConfig(ChatIdSchema.parse("kept-python"));
    rmSync(keptFile(), { force: true });
    const python = installed();
    const { runProgram } = await import("./program-runner");
    vi.mocked(runProgram).mockImplementation(({ args }) =>
      Promise.resolve({
        all: "",
        exitCode: 0,
        stdout: args.includes("find") ? python : "",
      }),
    );

    expect((await onAnotherThread()).foundManagedPython()).toBeUndefined();
    await expect(managedPythonInterpreter()).resolves.toEqual({ path: python });

    expect((await onAnotherThread()).foundManagedPython()).toBe(python);
  });

  it.each([
    ["outside the folder the managed Pythons are in", () => process.execPath],
    [
      "that is gone",
      () => path.join(layout().python, "cpython-3.12-gone", "python3"),
    ],
  ])("is nothing for a kept path %s", async (_name, kept) => {
    createMockChatConfig(ChatIdSchema.parse("kept-python-refused"));
    mkdirSync(layout().preload, { recursive: true });
    writeFileSync(keptFile(), `${kept()}\n`);

    expect((await onAnotherThread()).foundManagedPython()).toBeUndefined();
  });
});
