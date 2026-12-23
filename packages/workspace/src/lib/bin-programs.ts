import path from "node:path";

import { FOLDER_VARIABLES } from "../constants";
import { AbsolutePathSchema } from "../schemas/paths";
import { appExecPath } from "./app-exec-path";
import { writeRuntimeFile } from "./capabilities/runtime-file";
import { dlxFolder } from "./dlx-folder";
import { mxcState } from "./native-sandbox/mxc";
import { PYTHON_BASE_PTH_FILE, pythonBaseDir } from "./python-base";
import { runtimeLayout } from "./runtime-dir";
import { nodeToolsEnv } from "./tool-isolation";
import {
  MANAGED_PYTHON_VERSION,
  VENV_DIR_NAME,
  venvPython,
  venvSitePackages,
} from "./uv";
import { getWorkspaceConfig } from "./workspace-config";

/** The names the shell answers with `pnpm dlx`. */
const DLX_PROGRAMS = ["npm", "npx", "pnpx", "pnx"] as const;

/** What `pnpm dlx` fetches and runs as `npm`. */
export const NPM_PACKAGE = "npm@12";

/** npm's program in a folder it is installed in, its own package's or a Node's. */
const NPM_CLI = path.join("node_modules", "npm", "bin", "npm-cli.js");

/** The names the shell answers with `uv pip`. */
const PIP_PROGRAMS = ["pip", "pip3"] as const;

/** The one script behind every program here, beside them in `bin/`. */
const SCRIPT_FILE = ".programs.mjs";

/**
 * What the script is written with: where the app's own node, pnpm and uv
 * are, and what the shell's commands of these names know that a program
 * started by name does not.
 */
interface ProgramSettings {
  /** The folder of base packages a virtualenv is pointed at, once installed. */
  base: string | undefined;
  /** The file in a virtualenv's site-packages that names `base`. */
  basePth: string;
  bin: string;
  node: string;
  nodeEnv: Record<string, string>;
  npmCli: string;
  /**
   * Where the shell's `npm` was installed outside the sandbox, on a computer
   * whose sandbox refuses the links `pnpm dlx` makes; undefined elsewhere.
   */
  npmInstalled: string | undefined;
  npmPackage: string;
  pnpm: string;
  pnpmEnv: Record<string, string>;
  /** The Python version a virtualenv is made from. */
  python: string;
  uv: string;
  venvName: string;
  /** A virtualenv's interpreter and site-packages, from its folder. */
  venvPython: string;
  venvSitePackages: string;
  /** The variable that names the chat's work folder. */
  workVariable: string;
}

/**
 * `npm`, `npx`, `pnpx`, `pnx`, `pip` and `pip3` as programs in the runtime
 * folder's `bin/`, for what starts them by name rather than through the
 * shell: a wrapper (`nohup npx …`, `xargs pip …`), a package script, a Python
 * `subprocess.run(["pip", …])`. Each does what the shell's command of that
 * name does, with the app's own pnpm and uv: the first four run `pnpm dlx`
 * with the chats' store and settings (`npm` as a package it fetches, or one
 * already installed where the sandbox refuses the links dlx makes), and the
 * last two run `uv pip` into the nearest virtualenv, making the one at the
 * root of the work folder where there is none. Written whenever what is there
 * differs, and never failing the command they are written for.
 */
export async function ensureBinPrograms(): Promise<void> {
  const { nodeExecEnv, pnpmBinPath, runtimeDir, uvBinPath } =
    getWorkspaceConfig();
  const { bin } = runtimeLayout(runtimeDir);
  const script = path.join(bin, SCRIPT_FILE);
  const venv = AbsolutePathSchema.parse(path.resolve("venv"));
  const settings: ProgramSettings = {
    base: pythonBaseDir(),
    basePth: PYTHON_BASE_PTH_FILE,
    bin,
    node: appExecPath(),
    nodeEnv: nodeExecEnv,
    npmCli: NPM_CLI,
    npmInstalled: mxcState() === "works" ? dlxFolder([NPM_PACKAGE]) : undefined,
    npmPackage: NPM_PACKAGE,
    pnpm: pnpmBinPath,
    // What `runPnpmCommand` gives the shell's `pnpx`.
    pnpmEnv: {
      ...(process.env.HOME && { HOME: process.env.HOME }),
      ...nodeToolsEnv(),
      pnpm_config_loglevel: "error",
      pnpm_config_reporter: "append-only",
    },
    python: MANAGED_PYTHON_VERSION,
    uv: uvBinPath,
    venvName: VENV_DIR_NAME,
    venvPython: path.relative(venv, venvPython(venv)),
    venvSitePackages: path.relative(venv, venvSitePackages(venv)),
    workVariable: FOLDER_VARIABLES.work,
  };
  const isWindows = process.platform === "win32";
  try {
    await Promise.all([
      writeRuntimeFile(
        script,
        `const SETTINGS = ${JSON.stringify(settings, null, 2)};\n${PROGRAMS_SCRIPT}`,
      ),
      ...[...DLX_PROGRAMS, ...PIP_PROGRAMS].map((name) =>
        isWindows
          ? writeRuntimeFile(
              path.join(bin, `${name}.cmd`),
              windowsLauncher(name, script, nodeExecEnv),
            )
          : writeRuntimeFile(
              path.join(bin, name),
              posixLauncher(name, script, nodeExecEnv),
              0o755,
            ),
      ),
    ]);
  } catch {
    // A command runs without them, as it did before there were any.
  }
}

function posixLauncher(
  name: string,
  script: string,
  nodeEnv: Record<string, string>,
): string {
  const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
  return [
    "#!/bin/sh",
    ...Object.entries(nodeEnv).map(
      ([key, value]) => `export ${key}=${quote(value)}`,
    ),
    `exec ${quote(appExecPath())} ${quote(script)} ${name} "$@"`,
    "",
  ].join("\n");
}

/** A batch file, which a shell finds by name and a program started without one does not. */
function windowsLauncher(
  name: string,
  script: string,
  nodeEnv: Record<string, string>,
): string {
  const literal = (text: string) => text.replaceAll("%", "%%");
  return [
    "@ECHO OFF",
    "SETLOCAL",
    ...Object.entries(nodeEnv).map(
      ([key, value]) => `SET "${key}=${literal(value)}"`,
    ),
    `"${literal(appExecPath())}" "${literal(script)}" ${name} %*`,
    "EXIT /B %ERRORLEVEL%",
    "",
  ].join("\r\n");
}

/**
 * The programs themselves, run by the app's node as `<script> <name>
 * [args]`. `npx` drops the flags only npm's has (`stripNpxCompatibilityFlags`
 * in `shell-commands/pnpm.ts`), and a first word naming another program in
 * `bin/` runs that program, as the shell runs its own command for
 * `npx node …` or `npx agent-browser …`; on Windows only an `.exe` there.
 * `pip` follows `venvToInstallInto` and `ensureVenv` (`venv.ts`).
 */
const PROGRAMS_SCRIPT = `
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

const [name, ...args] = process.argv.slice(2);
const isWindows = process.platform === "win32";

function run(file, fileArgs, options = {}) {
  const result = spawnSync(file, fileArgs, { stdio: "inherit", ...options });
  if (result.error) {
    process.stderr.write(name + ": " + result.error.message + "\\n");
    return 127;
  }
  return result.status ?? 1;
}

const NPX_ONLY = (arg) =>
  arg === "-y" ||
  arg === "--yes" ||
  arg.startsWith("--yes=") ||
  arg === "--no-install" ||
  arg === "--ignore-existing";

function withoutNpxFlags(words) {
  const kept = [];
  let foundCommand = false;
  for (const word of words) {
    if (!foundCommand && NPX_ONLY(word)) {
      continue;
    }
    kept.push(word);
    if (!word.startsWith("-")) {
      foundCommand = true;
    }
  }
  return kept;
}

/** Another program in bin/ by this name, which runs in place of a download. */
function ownProgram(word) {
  if (
    word === undefined ||
    !/^[\\w.-]+$/.test(word) ||
    ["pnpm", "npx", "pnpx", "pnx"].includes(word)
  ) {
    return undefined;
  }
  const file = path.join(SETTINGS.bin, isWindows ? word + ".exe" : word);
  return existsSync(file) ? file : undefined;
}

/**
 * npm without \`pnpm dlx\`: the one the shell's own npm runs, else the
 * person's, the first on the PATH, with the Node it came with.
 */
function installedNpm() {
  const folders = (process.env.PATH ?? "").split(path.delimiter);
  const env = { ...process.env, ...SETTINGS.nodeEnv };
  const own = path.join(SETTINGS.npmInstalled, SETTINGS.npmCli);
  if (existsSync(own)) {
    return run(SETTINGS.node, [own, ...args], { env });
  }
  for (const folder of folders) {
    const cli = path.join(folder, SETTINGS.npmCli);
    const node = path.join(folder, isWindows ? "node.exe" : "node");
    if (path.isAbsolute(folder) && existsSync(cli)) {
      return existsSync(node)
        ? run(node, [cli, ...args])
        : run(SETTINGS.node, [cli, ...args], { env });
    }
  }
  process.stderr.write(
    "npm: not installed yet for a script to use. Run \`npm --version\` once as a command of its own, which installs it, then run this again.\\n",
  );
  return 1;
}

function dlx() {
  if (name === "npm" && SETTINGS.npmInstalled) {
    return installedNpm();
  }
  const words =
    name === "npm"
      ? [SETTINGS.npmPackage, ...args]
      : name === "npx"
        ? withoutNpxFlags(args)
        : args;
  const env = { ...process.env, ...SETTINGS.nodeEnv };
  const own = ownProgram(words[0]);
  if (own) {
    return run(own, words.slice(1), { env });
  }
  return run(SETTINGS.node, [SETTINGS.pnpm, "dlx", ...words], {
    env: { ...env, ...SETTINGS.pnpmEnv },
  });
}

function real(folder) {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/**
 * The virtualenv the shell's pip installs into: the one the command started
 * with, else the nearest up to the work folder, else the work folder's own.
 * Undefined outside a chat, where uv finds one itself.
 */
function venvToInstallInto() {
  if (process.env.VIRTUAL_ENV) {
    return process.env.VIRTUAL_ENV;
  }
  const work = process.env[SETTINGS.workVariable];
  if (!work) {
    return undefined;
  }
  const root = real(work);
  for (let dir = real(process.cwd()); ; dir = path.dirname(dir)) {
    const within = path.relative(root, dir);
    if (within.startsWith("..") || path.isAbsolute(within)) {
      break;
    }
    // In the work folder's own spelling, which the shell's commands use.
    const venv = path.join(work, within, SETTINGS.venvName);
    if (existsSync(path.join(venv, "pyvenv.cfg"))) {
      return venv;
    }
    if (within === "") {
      break;
    }
  }
  return path.join(work, SETTINGS.venvName);
}

/** Whether the virtualenv runs: its interpreter, its config, and the Python it was made from. */
function usable(venv) {
  const config = path.join(venv, "pyvenv.cfg");
  if (!existsSync(path.join(venv, SETTINGS.venvPython)) || !existsSync(config)) {
    return false;
  }
  const home = /^home\\s*=\\s*(.+)$/m.exec(readFileSync(config, "utf8"))?.[1];
  return home === undefined || existsSync(home.trim());
}

function linkBase(venv) {
  if (!SETTINGS.base) {
    return;
  }
  const pth = path.join(venv, SETTINGS.venvSitePackages, SETTINGS.basePth);
  const line = SETTINGS.base + "\\n";
  try {
    if (!existsSync(pth) || readFileSync(pth, "utf8") !== line) {
      writeFileSync(pth, line);
    }
  } catch {
    // Without it the virtualenv imports what pip installed.
  }
}

function pip() {
  if (args[0] === "--version" || args[0] === "-V") {
    const uv = spawnSync(SETTINGS.uv, ["--version"], { encoding: "utf8" });
    process.stdout.write(
      "pip (via uv; " + (uv.stdout ?? "").trim() + ") from .venv\\n",
    );
    return 0;
  }
  const venv = venvToInstallInto();
  if (venv === undefined) {
    return run(SETTINGS.uv, ["pip", ...args]);
  }
  if (!usable(venv)) {
    const made = spawnSync(
      SETTINGS.uv,
      ["venv", "--clear", "--python", SETTINGS.python, venv],
      { cwd: path.dirname(venv), encoding: "utf8" },
    );
    if (made.status !== 0) {
      process.stderr.write(
        (made.stdout ?? "") + (made.stderr ?? "") ||
          (made.error?.message ?? "uv failed without diagnostic output.") + "\\n",
      );
      return made.status ?? 1;
    }
  }
  linkBase(venv);
  const status = run(SETTINGS.uv, ["pip", ...args], {
    env: { ...process.env, VIRTUAL_ENV: venv },
  });
  if (status === 0 && args[0] === "install" && !process.env.VIRTUAL_ENV) {
    process.stderr.write(
      name +
        ": installed into " +
        venv +
        ". \`python\` already on this command's PATH is not that virtualenv's: run " +
        path.join(venv, SETTINGS.venvPython) +
        ", or \`python\` in a new command.\\n",
    );
  }
  return status;
}

process.exit(name === "pip" || name === "pip3" ? pip() : dlx());
`;
