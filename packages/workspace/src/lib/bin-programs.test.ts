import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema } from "../schemas/paths";
import { ensureBinPrograms, NPM_PACKAGE } from "./bin-programs";
import { dlxPlan } from "./dlx-outside";
import { mxcState } from "./native-sandbox/mxc";
import { pythonBaseDir } from "./python-base";
import { runtimeLayout } from "./runtime-dir";
import { runNative } from "./shell-commands/pipe-stage";
import { nodeToolsEnv } from "./tool-isolation";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workspacePlaces } from "./workspace-places";

vi.mock(import("./python-base"), async (importOriginal) => ({
  ...(await importOriginal()),
  pythonBaseDir: vi.fn(),
}));

vi.mock(import("./native-sandbox/mxc"), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, mxcState: vi.fn(original.mxcState) };
});

/** A pnpm that prints what it was run with. */
const FAKE_PNPM = `console.log(JSON.stringify({
  args: process.argv.slice(2),
  loglevel: process.env.pnpm_config_loglevel,
  store: process.env.pnpm_config_store_dir,
}));
`;

/**
 * A uv that logs each call with the virtualenv it was pointed at, and for
 * `uv venv` makes the folders and files a virtualenv is known by.
 */
const FAKE_UV = `#!/bin/sh
echo "$* [VIRTUAL_ENV=\${VIRTUAL_ENV-}]" >> "$UV_LOG"
if [ "$1" = venv ]; then
  for venv; do :; done
  mkdir -p "$venv/bin" "$venv/lib/python3.12/site-packages"
  : > "$venv/pyvenv.cfg"
  : > "$venv/bin/python"
fi
`;

/** A program that prints the name it was written with and what it was run with. */
const printsItself = (name: string) =>
  `console.log([${JSON.stringify(name)}, ...process.argv.slice(2)].join(" "));\n`;

// The script itself rather than its launcher, so it runs on every platform.
describe("npm in bin/ where the sandbox refuses dlx's links", () => {
  const config = getWorkspaceConfig();
  let root: string;
  let personsNode: string;

  const npm = (...args: string[]) => {
    const { bin } = runtimeLayout(workspacePlaces().runtimeDir);
    return spawnSync(
      process.execPath,
      [path.join(bin, ".programs.mjs"), "npm", ...args],
      {
        encoding: "utf8",
        env: { PATH: [bin, personsNode].join(path.delimiter) },
      },
    );
  };

  const installNpm = (folder: string, name: string) => {
    const cli = path.join(folder, "node_modules", "npm", "bin", "npm-cli.js");
    fs.mkdirSync(path.dirname(cli), { recursive: true });
    fs.writeFileSync(cli, printsItself(name));
  };

  beforeEach(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bin-npm-")));
    personsNode = path.join(root, "persons-node");
    fs.writeFileSync(path.join(root, "pnpm.mjs"), printsItself("pnpm"));
    setWorkspaceConfig({
      ...config,
      pnpmBinPath: AbsolutePathSchema.parse(path.join(root, "pnpm.mjs")),
      runtimeDir: AbsolutePathSchema.parse(path.join(root, "runtime")),
    });
    vi.mocked(mxcState).mockReturnValue("works");
    await ensureBinPrograms();
  });

  afterEach(() => {
    vi.mocked(mxcState).mockReset();
    setWorkspaceConfig(config);
    fs.rmSync(root, { force: true, recursive: true });
  });

  it("runs the npm the shell installed, before the person's", () => {
    const { dir } = dlxPlan([NPM_PACKAGE])!;
    installNpm(dir, "installed");
    installNpm(personsNode, "persons");

    expect(npm("test", "--", "a b").stdout).toBe("installed test -- a b\n");
  });

  it("runs the person's where the shell has installed none", () => {
    installNpm(personsNode, "persons");

    expect(npm("test").stdout).toBe("persons test\n");
  });

  it("says how to get one where there is neither, without trying dlx", () => {
    expect(npm("test")).toMatchObject({
      status: 1,
      stderr: expect.stringContaining("Run `npm --version` once"),
      stdout: "",
    });
  });
});

describe.skipIf(process.platform === "win32")("the programs in bin/", () => {
  const config = getWorkspaceConfig();
  let root: string;
  let bin: string;
  let work: string;
  let log: string;

  const run = (
    name: string,
    args: string[],
    options: { cwd?: string; env?: Record<string, string> } = {},
  ) =>
    spawnSync(path.join(bin, name), args, {
      cwd: options.cwd ?? work,
      encoding: "utf8",
      env: { PATH: process.env.PATH, UV_LOG: log, ...options.env },
    });

  const uvCalls = () =>
    fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];

  beforeEach(async () => {
    root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bin-programs-")),
    );
    work = path.join(root, "work");
    log = path.join(root, "uv.log");
    fs.mkdirSync(path.join(work, "sub"), { recursive: true });
    fs.writeFileSync(path.join(root, "pnpm.mjs"), FAKE_PNPM);
    fs.writeFileSync(path.join(root, "uv"), FAKE_UV, { mode: 0o755 });
    setWorkspaceConfig({
      ...config,
      pnpmBinPath: AbsolutePathSchema.parse(path.join(root, "pnpm.mjs")),
      runtimeDir: AbsolutePathSchema.parse(path.join(root, "runtime")),
      uvBinPath: AbsolutePathSchema.parse(path.join(root, "uv")),
    });
    bin = runtimeLayout(workspacePlaces().runtimeDir).bin;
    vi.mocked(pythonBaseDir).mockReturnValue(path.join(root, "base"));
    await ensureBinPrograms();
  });

  afterEach(() => {
    setWorkspaceConfig(config);
    fs.rmSync(root, { force: true, recursive: true });
  });

  // `npx` drops the flags only npm's has; `pnpx` hands pnpm every word.
  it.each([
    ["npx", ["-y", "cowsay", "--yes", "hi"], ["dlx", "cowsay", "--yes", "hi"]],
    ["pnpx", ["-y", "cowsay"], ["dlx", "-y", "cowsay"]],
    [
      "npm",
      ["run", "test", "--", "-y"],
      ["dlx", NPM_PACKAGE, "run", "test", "--", "-y"],
    ],
  ])(
    "%s runs the app's pnpm dlx with the chats' store",
    (name, args, expected) => {
      const result = run(name, args);
      expect(JSON.parse(result.stdout)).toEqual({
        args: expected,
        loglevel: "error",
        store: nodeToolsEnv().pnpm_config_store_dir,
      });
    },
  );

  it("runs another program in bin/ by its name rather than downloading one", () => {
    fs.writeFileSync(path.join(bin, "hello"), '#!/bin/sh\necho "own $*"\n', {
      mode: 0o755,
    });
    expect(run("npx", ["hello", "there"]).stdout).toBe("own there\n");
  });

  it("pip makes the work folder's virtualenv, puts the base packages behind it and installs into it", () => {
    const venv = path.join(work, ".venv");
    const result = run("pip", ["install", "six"], {
      cwd: path.join(work, "sub"),
      env: { INSTRUMENT_WORK: work },
    });
    expect(result.status).toBe(0);
    expect(uvCalls()).toEqual([
      `venv --clear --python 3.12 ${venv} [VIRTUAL_ENV=]`,
      `pip install six [VIRTUAL_ENV=${venv}]`,
    ]);
    expect(
      fs.readFileSync(
        path.join(
          venv,
          "lib/python3.12/site-packages/_instrument_python_base.pth",
        ),
        "utf8",
      ),
    ).toBe(`${path.join(root, "base")}\n`);
    // The `python` this command finds is not the new virtualenv's.
    expect(result.stderr).toContain(path.join(venv, "bin", "python"));
  });

  it("pip installs into the nearest virtualenv without making another", () => {
    const venv = path.join(work, "sub", ".venv");
    fs.mkdirSync(path.join(venv, "bin"), { recursive: true });
    fs.mkdirSync(path.join(venv, "lib/python3.12/site-packages"), {
      recursive: true,
    });
    fs.writeFileSync(path.join(venv, "pyvenv.cfg"), "");
    fs.writeFileSync(path.join(venv, "bin", "python"), "");
    run("pip3", ["install", "six"], {
      cwd: path.join(work, "sub"),
      env: { INSTRUMENT_WORK: work },
    });
    expect(uvCalls()).toEqual([`pip install six [VIRTUAL_ENV=${venv}]`]);
  });

  it("are written again before a native program starts", async () => {
    fs.rmSync(bin, { force: true, recursive: true });
    await runNative(
      { signal: undefined },
      "/bin/sh",
      ["-c", "true"],
      { cwd: work, stdin: "ignore" },
      (result) => ({ exitCode: result.exitCode ?? 1, stderr: "", stdout: "" }),
    );
    expect(fs.readdirSync(bin).sort()).toEqual([
      ".programs.mjs",
      "npm",
      "npx",
      "pip",
      "pip3",
      "pnpx",
      "pnx",
    ]);
  });
});
