import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { execaNodeForChat } from "./execa-node-for-chat";
import { runPnpmCommand } from "./run-pnpm";
import { runtimeLayout } from "./runtime-dir";
import { workDir } from "./work-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workspacePlaces } from "./workspace-places";

vi.mock(import("./execa-node-for-chat"));

beforeEach(() => {
  vi.mocked(execaNodeForChat).mockResolvedValue({ all: "", exitCode: 0 });
});

describe("runPnpmCommand", () => {
  it("runs the app's pnpm with the args and the append-only reporter", async () => {
    const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"));
    await runPnpmCommand({ args: ["install"], chatId });

    const [passedChatId, pnpmBin, cliArgs, execaOpts] =
      vi.mocked(execaNodeForChat).mock.lastCall ?? [];
    expect(passedChatId).toBe(chatId);
    expect(pnpmBin).toBe(workspacePlaces().pnpmBinPath);
    expect(cliArgs).toEqual(["install"]);
    expect(execaOpts?.env).toMatchObject({
      pnpm_config_reporter: "append-only",
    });
    expect(execaOpts?.env).not.toHaveProperty("pnpm_config_loglevel");
  });

  it("sets pnpm_config_loglevel=error when pnpmLogLevel is error", async () => {
    const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"));
    await runPnpmCommand({ args: ["dlx", "x"], pnpmLogLevel: "error", chatId });

    expect(vi.mocked(execaNodeForChat).mock.lastCall?.[3].env).toMatchObject({
      pnpm_config_loglevel: "error",
    });
  });

  it("fails a program stopped for printing too much, and drops the prefix", async () => {
    const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"));
    vi.mocked(execaNodeForChat).mockResolvedValue({
      exitCode: 0,
      isMaxBuffer: true,
      stderr: "",
      stdout: "the first part",
    });
    const result = await runPnpmCommand({ args: ["dlx", "x"], chatId });

    expect(result).toMatchObject({ exitCode: 1, stdout: "" });
    expect(result.stderr).toContain("stopped after printing more than");
  });

  // A package script that calls `npx` finds it by name, in the app's bin folder.
  it("writes the app's npx into bin/ before pnpm starts", async () => {
    const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"));
    const { bin } = runtimeLayout(workspacePlaces().runtimeDir);
    fs.rmSync(bin, { force: true, recursive: true });
    await runPnpmCommand({ args: ["run", "build"], chatId });

    expect(
      fs.existsSync(
        path.join(bin, process.platform === "win32" ? "npx.cmd" : "npx"),
      ),
    ).toBe(true);
  });

  it("holds pnpm outside a shell call to the chat's reach", async () => {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("skill-install"),
    );
    const config = getWorkspaceConfig();
    setWorkspaceConfig({ ...config, nativeSandbox: true });
    try {
      await runPnpmCommand({ args: ["install"], chatId });
      const reach = vi.mocked(execaNodeForChat).mock.lastCall?.[5];
      expect(reach?.readWrite).toContain(workDir(chatId));
    } finally {
      setWorkspaceConfig(config);
    }
  });
});
