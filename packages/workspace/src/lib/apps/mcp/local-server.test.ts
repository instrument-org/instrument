import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { DEFAULT_REQUEST_TIMEOUT_MSEC } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { execa } from "execa";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema } from "../../../schemas/paths";
import { createMockChatConfig } from "../../../test/helpers/mock-chat-config";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { workspacePlaces } from "../../workspace-places";
import { setAppExecPath } from "../../app-exec-path";
import { programEnv, setProgramSearchPath } from "../../program-search-path";
import { runtimeLayout } from "../../runtime-dir";
import { AppManifestSchema } from "../manifest";
import { prepareLocalServer, removeLocalServer } from "./local-server";
import { usePlaces } from "../../../test/helpers/use-places";

vi.mock("execa");

const manifest = AppManifestSchema.parse({
  auth: { kind: "none" },
  package: "@agiletortoise/drafts-mcp-server",
  runtime: "node",
  type: "mcp-local",
});

describe("prepareLocalServer", () => {
  let root = "";

  beforeEach(() => {
    createMockChatConfig(ChatIdSchema.parse("local-server"));
    root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "local-server-")),
    );
    usePlaces({
      runtimeDir: AbsolutePathSchema.parse(path.join(root, "runtime")),
      workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
    });
    // What the install leaves, for the entry check after it.
    const pkg = path.join(
      workspacePlaces().workspaceMachineDir,
      WORKSPACE_MACHINE_ENTRIES.appServers,
      "drafts",
      "node_modules",
      "@agiletortoise",
      "drafts-mcp-server",
    );
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(
      path.join(pkg, "package.json"),
      JSON.stringify({ bin: "server.js" }),
    );
    fs.writeFileSync(path.join(pkg, "server.js"), "");
    vi.mocked(execa).mockResolvedValueOnce({
      exitCode: 0,
      stderr: "",
      stdout: "",
    } as never);
  });

  afterEach(() => {
    vi.mocked(execa).mockReset();
    fs.rmSync(root, { force: true, recursive: true });
  });

  // The server it installs runs outside every sandbox, so the registry it
  // comes from is the app's to say: a `registry=` planted in the person's
  // `~/.npmrc` or in a chat's npm config would choose its code.
  it("installs a node server with the app's own npm config in the build folders", async () => {
    if (manifest.type !== "mcp-local") {
      throw new Error("Expected a local app's manifest");
    }

    const prepared = await prepareLocalServer({ manifest, slug: "drafts" });

    expect(prepared.isOk()).toBe(true);
    const { buildCaches, buildConfig } = runtimeLayout(
      workspacePlaces().runtimeDir,
    );
    expect(execa).toHaveBeenCalledWith(
      workspacePlaces().pnpmBinPath,
      ["add", "@agiletortoise/drafts-mcp-server", "--ignore-workspace"],
      expect.objectContaining({
        env: expect.objectContaining({
          npm_config_globalconfig: path.join(buildConfig, "npmrc-global"),
          npm_config_userconfig: path.join(buildConfig, "npmrc"),
          pnpm_config_store_dir: path.join(buildCaches, "pnpm-store"),
          pnpm_config_userconfig: path.join(buildConfig, "npmrc"),
        }),
      }),
    );
    expect(fs.readFileSync(path.join(buildConfig, "npmrc"), "utf8")).toBe("");
  });

  // The server and its install start the person's programs by name, which
  // the PATH programs run with finds and the launch PATH may not.
  it("installs and starts a node server with the PATH programs run with", async () => {
    if (manifest.type !== "mcp-local") {
      throw new Error("Expected a local app's manifest");
    }
    const searchPath = ["/app/bin", "/shell/bin", "/usr/bin"].join(
      path.delimiter,
    );
    setProgramSearchPath(searchPath);

    const prepared = await prepareLocalServer({ manifest, slug: "drafts" });

    expect(prepared.isOk() && prepared.value.env.PATH).toBe(searchPath);
    // Under the name the environment spells it with (`Path` on Windows).
    const pathKey =
      Object.keys(programEnv()).find((name) => name.toUpperCase() === "PATH") ??
      "PATH";
    expect(execa).toHaveBeenCalledWith(
      workspacePlaces().pnpmBinPath,
      expect.anything(),
      expect.objectContaining({
        env: expect.objectContaining({ [pathKey]: searchPath }),
      }),
    );
  });

  // In the workspace's host process, `process.execPath` is Electron's helper
  // program, so execa's own default for `node` would start that.
  it("installs and starts a node server with the app's own program", async () => {
    if (manifest.type !== "mcp-local") {
      throw new Error("Expected a local app's manifest");
    }
    const appProgram = path.join(root, "Instrument");
    setAppExecPath(appProgram);
    try {
      const prepared = await prepareLocalServer({ manifest, slug: "drafts" });

      expect(prepared.isOk() && prepared.value.command).toBe(appProgram);
      expect(execa).toHaveBeenCalledWith(
        workspacePlaces().pnpmBinPath,
        expect.anything(),
        expect.objectContaining({ node: true, nodePath: appProgram }),
      );
    } finally {
      setAppExecPath(process.execPath);
    }
  });

  it("takes a removed app's server away with those of its ways, and a way's alone", async () => {
    const servers = path.join(
      workspacePlaces().workspaceMachineDir,
      WORKSPACE_MACHINE_ENTRIES.appServers,
    );
    for (const name of ["drafts.eu", "drafts.tools", "drafts-2"]) {
      fs.mkdirSync(path.join(servers, name));
    }

    await removeLocalServer("drafts.eu");
    expect(fs.readdirSync(servers).toSorted()).toEqual([
      "drafts",
      "drafts-2",
      "drafts.tools",
    ]);
    await removeLocalServer("drafts");
    expect(fs.readdirSync(servers)).toEqual(["drafts-2"]);
  });

  // uv would otherwise take a release the minute it is published, and pip
  // settings of the person's could send it to another index.
  it("starts a python server on releases at least a week old, reading no pip settings", async () => {
    const python = AppManifestSchema.parse({
      auth: { kind: "none" },
      package: "mcp-server-git",
      runtime: "python",
      type: "mcp-local",
    });
    if (python.type !== "mcp-local") {
      throw new Error("Expected a local app's manifest");
    }

    const prepared = await prepareLocalServer({
      manifest: python,
      slug: "git",
    });

    const { env, startTimeoutMs } = prepared._unsafeUnwrap();
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    expect(Date.parse(env.UV_EXCLUDE_NEWER ?? "")).toBeLessThanOrEqual(weekAgo);
    expect(env.PIP_CONFIG_FILE).toBe(os.devNull);
    // Its first run downloads it, so it has longer than the SDK gives a request.
    expect(startTimeoutMs).toBeGreaterThan(DEFAULT_REQUEST_TIMEOUT_MSEC);
  });

  // A program inside another app runs outside every sandbox, so only one
  // the directory lists is ever started, whatever a setup names.
  it("starts no program inside an app that the directory does not list", async () => {
    const unlisted = AppManifestSchema.parse({
      auth: { kind: "none" },
      macApp: "com.flexibits.fantastical2.mac",
      package: "Contents/MacOS/Fantastical",
      runtime: "app",
      type: "mcp-local",
    });
    if (unlisted.type !== "mcp-local") {
      throw new Error("Expected a local app's manifest");
    }

    const prepared = await prepareLocalServer({
      manifest: unlisted,
      slug: "fantastical",
    });

    expect(prepared.isErr() && prepared.error).toContain(
      "is not a server the directory lists",
    );
  });
});
