import { APP_NAME, WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { execa } from "execa";
import { err, ok, type Result } from "neverthrow";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pick } from "radashi";

import { APP_COMMAND } from "../../../model-text/commands/app-command";
import { type AbsolutePath } from "../../../schemas/paths";
import { absolutePathJoin } from "../../absolute-path-join";
import { commandLineToolsEnv } from "../../command-line-tools-env";
import { nodeBuildEnvFor, uvBuildEnvFor } from "../../tool-isolation-env";
import { shellPathReady } from "../../login-shell-path";
import { programEnv, programSearchPath } from "../../program-search-path";
import { workspacePlaces } from "../../workspace-places";
import { STAY_AWAKE_FILE_ENV } from "../../computer-settings/stay-awake";
import { macAppNamed } from "../../mac-apps/bundled-apps";
import { appBundleProgram } from "../app-bundle";
import { appProgramPath } from "../app-program";
import { splitWay } from "../app-ways";
import { appBundleFor, appProgramLaunch } from "../catalog";
import { type LocalMcpAppManifest, packageName } from "../manifest";
import { workspaceMachineDir } from "../../workspace-machine-dir";
import { appExecPath } from "../../app-exec-path";

/** How a local server is started: what to run, with what, in what environment. */
export interface LocalServerLaunch {
  args: string[];
  command: string;
  env: Record<string, string>;
  /** How long it has to answer once started, for one that may download first. */
  startTimeoutMs?: number;
}

// Installed servers live on this computer's side of the workspace rather than
// in the apps folder. The folder is the app's record and the agent writes it; a
// package's own code is neither, it is built for this computer, and the agent
// has no mount here.

// What the last install put in a server's directory, so an unchanged package
// spec starts the server without going to the registry again.
const INSTALLED_MARKER = ".installed";

const INSTALL_TIMEOUT_MS = 120_000;

/**
 * One line naming what will run, for the card that asks the user to allow it.
 * The package and the runtime are the whole of it: there is no command line to
 * show, because the manifest cannot name one.
 */
export function describeLocalLaunch(
  manifest: LocalMcpAppManifest,
  /** The app's name, for a server that comes inside the app itself. */
  name?: string,
): string {
  if (manifest.runtime === "bundled") {
    return `${APP_NAME}'s own server for ${macAppNamed(manifest.package)?.name ?? manifest.package}`;
  }
  if (manifest.runtime === "app") {
    return `the server that comes with ${name ?? "the app"}`;
  }
  if (manifest.runtime === "bundle") {
    const listed = manifest.macApp && appBundleFor(manifest.macApp);
    // The name of an app the directory does not list is whatever set it up
    // called it, so its server goes by its address alone.
    return listed
      ? `${name ?? "the app"}’s own server from ${new URL(listed.url).host}`
      : `the server at ${manifest.package.replace(/^https:\/\//, "")}`;
  }
  const registry = manifest.runtime === "node" ? "npm" : "PyPI";
  const args =
    manifest.args && manifest.args.length > 0
      ? ` with ${manifest.args.join(" ")}`
      : "";
  return `the ${registry} package ${manifest.package}${args}`;
}

/**
 * Make a local MCP server runnable and say how to run it.
 *
 * Node servers are installed once into a workspace-managed folder and then
 * launched with the runtime Instrument already ships, by absolute path: no
 * `node` on PATH, no shebang to resolve, and no download on the calls that
 * follow. Python servers go through uv, which manages its own interpreter and
 * caches the environment after the first run.
 *
 * Never throws: an install that fails comes back as a message the agent can
 * act on.
 */
export async function prepareLocalServer({
  manifest,
  signal,
  slug,
}: {
  manifest: LocalMcpAppManifest;
  signal?: AbortSignal;
  slug: string;
}): Promise<Result<LocalServerLaunch, string>> {
  // The server, its install and whatever it starts in turn run with the PATH
  // programs run with (`programSearchPath`), so the first launch after
  // startup waits for the login shell's.
  await shellPathReady();
  if (manifest.runtime === "bundled") {
    return bundledLaunch(manifest);
  }
  if (manifest.runtime === "app") {
    return appProgramLaunchFor(manifest, slug);
  }
  if (manifest.runtime === "bundle") {
    return appBundleLaunchFor(manifest, slug);
  }
  if (manifest.runtime === "python") {
    return ok({
      args: ["tool", "run", manifest.package, ...(manifest.args ?? [])],
      command: workspacePlaces().uvBinPath,
      env: uvEnv(),
      // uv downloads the package on the first run, before the server starts.
      startTimeoutMs: INSTALL_TIMEOUT_MS,
    });
  }

  const dir = localServerDir(slug);
  const installed = await installNodePackage({ dir, manifest, signal });
  if (installed.isErr()) {
    return err(installed.error);
  }
  const searchPath = programSearchPath();
  return ok({
    args: [installed.value, ...(manifest.args ?? [])],
    command: appExecPath(),
    env: {
      ...workspacePlaces().nodeExecEnv,
      ...(searchPath ? { PATH: searchPath } : {}),
    },
  });
}

/**
 * How one of the servers the app ships starts: the Mac apps' server, run as
 * Node by the app's own executable, as a child of the app like every local
 * server, with the helper's path where the build carries it. None for a
 * server this build or this computer lacks.
 */
export function bundledLaunch(
  manifest: Pick<LocalMcpAppManifest, "package">,
): Result<LocalServerLaunch, string> {
  const app = macAppNamed(manifest.package);
  const { macAppsServer, macHelperBinPath, nodeExecEnv } = workspacePlaces();
  if (
    app === undefined ||
    macAppsServer === undefined ||
    macAppsServer.platform !== app.platform ||
    (app.through === "helper" && macHelperBinPath === undefined)
  ) {
    return err(
      `This build has no way into ${app?.name ?? manifest.package} on this computer.`,
    );
  }
  const searchPath = programSearchPath();
  return ok({
    args: [...macAppsServer.args, app.server],
    command: macAppsServer.command,
    env: {
      ...nodeExecEnv,
      ...(searchPath ? { PATH: searchPath } : {}),
      ...(macHelperBinPath && { INSTRUMENT_MAC_HELPER: macHelperBinPath }),
      ...(app.changesSettings && {
        [STAY_AWAKE_FILE_ENV]: path.join(
          workspaceMachineDir(),
          WORKSPACE_MACHINE_ENTRIES.stayAwake,
        ),
      }),
    },
  });
}

/**
 * How a server an installed app ships inside itself starts: the program
 * the directory lists for that app, with the arguments the directory
 * gives, in the person's own environment as the app itself runs. Nothing
 * the manifest says beyond which app and which program is read, and a
 * program the directory does not list is never started.
 */
async function appProgramLaunchFor(
  manifest: LocalMcpAppManifest,
  slug: string,
): Promise<Result<LocalServerLaunch, string>> {
  const listed =
    manifest.macApp === undefined
      ? undefined
      : appProgramLaunch(manifest.macApp, manifest.package);
  if (listed === undefined) {
    return err(
      `${manifest.package} in ${manifest.macApp ?? "an app"} is not a server the directory lists, so it is not started. \`${APP_COMMAND.name} catalog\` has the set-up line for an app that ships one.`,
    );
  }
  const program = await appProgramPath(listed, slug);
  if ("error" in program) {
    return err(program.error);
  }
  return ok({ args: listed.args, command: program.path, env: appServerEnv() });
}

/**
 * How a server an installed app's developer ships as a download starts: the
 * directory's listing for that app where it has one, whatever address the
 * setup names, else the setup's own address, with no arguments. Either way
 * it is held to the signature of the installed app (`appBundleProgram`).
 */
async function appBundleLaunchFor(
  manifest: LocalMcpAppManifest,
  slug: string,
): Promise<Result<LocalServerLaunch, string>> {
  if (manifest.macApp === undefined) {
    return err(
      `${slug}'s server has no Mac app to be held to the signature of.`,
    );
  }
  const listed = appBundleFor(manifest.macApp);
  const program = await appBundleProgram({
    appName: slug,
    bundleId: manifest.macApp,
    dir: localServerDir(slug),
    isListed: listed !== undefined,
    url: listed?.url ?? manifest.package,
  });
  return "error" in program
    ? err(program.error)
    : ok({
        args: listed?.args ?? [],
        command: program.path,
        env: appServerEnv(),
      });
}

/** What a program of the person's own apps expects to find, and none of this app's own settings. */
function appServerEnv(): Record<string, string> {
  const searchPath = programSearchPath();
  return {
    HOME: os.homedir(),
    ...(searchPath ? { PATH: searchPath } : {}),
    TMPDIR: os.tmpdir(),
    USER: os.userInfo().username,
  };
}

/** Throw away a local server's installed code, and that of every way of an app, for one being removed. */
export async function removeLocalServer(slug: string): Promise<void> {
  const servers = path.dirname(localServerDir(slug));
  const installed = await fs.readdir(servers).catch(() => []);
  for (const name of installed) {
    if (name === slug || splitWay(name).app === slug) {
      await fs.rm(path.join(servers, name), { force: true, recursive: true });
    }
  }
}

/**
 * The entry file of the installed package: its `bin` (the first, when it
 * declares several), else what it exports. This is the file the registry's own
 * launcher would have run, minus the shim that resolves an interpreter.
 */
async function entryFile(
  dir: AbsolutePath,
  name: string,
): Promise<Result<string, string>> {
  const root = path.join(dir, "node_modules", ...name.split("/"));
  let manifest: {
    bin?: Record<string, string> | string;
    main?: string;
  };
  try {
    manifest = JSON.parse(
      await fs.readFile(path.join(root, "package.json"), "utf8"),
    ) as typeof manifest;
  } catch (error) {
    return err(
      `Installed ${name} but could not read its package.json: ${message(error)}`,
    );
  }
  const bin =
    typeof manifest.bin === "string"
      ? manifest.bin
      : Object.values(manifest.bin ?? {})[0];
  const entry = bin ?? manifest.main ?? "index.js";
  const resolved = path.join(root, entry);
  if (!(await exists(resolved))) {
    return err(
      `${name} does not ship the entry point it declares (${entry}), so there is nothing to run.`,
    );
  }
  return ok(resolved);
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function installNodePackage({
  dir,
  manifest,
  signal,
}: {
  dir: AbsolutePath;
  manifest: LocalMcpAppManifest;
  signal?: AbortSignal;
}): Promise<Result<string, string>> {
  const name = packageName(manifest.package, "node");
  const marker = path.join(dir, INSTALLED_MARKER);
  const alreadyInstalled =
    (await fs.readFile(marker, "utf8").catch(() => null)) === manifest.package;
  if (alreadyInstalled) {
    const entry = await entryFile(dir, name);
    if (entry.isOk()) {
      return entry;
    }
  }

  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: `instrument-app-server`, private: true, version: "0.0.0" }, null, 2)}\n`,
  );

  const { nodeExecEnv, pnpmBinPath, runtimeDir } = workspacePlaces();
  // pnpm ships as a script for node to run, and the node that runs it is the
  // app's own program (`appExecPath`): the same way every other install in
  // the app goes out (see run-pnpm.ts), and the reason no `node` has to be on
  // PATH.
  const result = await execa(
    pnpmBinPath,
    ["add", manifest.package, "--ignore-workspace"],
    {
      cancelSignal: signal,
      cwd: dir,
      env: {
        ...programEnv(),
        ...nodeExecEnv,
        // The app's own registry settings, store, caches and config, in the
        // build folders no chat reaches, never the person's `~/.npmrc` or a
        // chat's: what this installs runs outside every sandbox. The same
        // release-age gate as every other install.
        ...nodeBuildEnvFor(runtimeDir),
        ...commandLineToolsEnv(),
        // pnpm locates its store through os.homedir(); the real home is where
        // every other install in this app already writes (see run-pnpm.ts).
        ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
        pnpm_config_loglevel: "error",
        // Outside a workspace pnpm fails an install over any dependency with
        // an install script it was not told to allow. The scripts stay
        // unrun, as in the agent's own installs (`nodeToolsEnvFor`), and a
        // server that needed one fails the entry check below instead.
        pnpm_config_strict_dep_builds: "false",
      },
      node: true,
      nodeOptions: [],
      nodePath: appExecPath(),
      reject: false,
      timeout: INSTALL_TIMEOUT_MS,
    },
  );
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout || "").trim().slice(-400);
    return err(
      `Could not install ${manifest.package} from npm: ${detail || `pnpm exited ${result.exitCode ?? "without a code"}`}`,
    );
  }

  const entry = await entryFile(dir, name);
  if (entry.isErr()) {
    return entry;
  }
  await fs.writeFile(marker, manifest.package);
  return entry;
}

/** Where one app's installed server lives. */
function localServerDir(slug: string): AbsolutePath {
  return absolutePathJoin(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.appServers,
    slug,
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * uv pinned to the app's own dirs and its managed interpreter, the same way
 * the sandbox's python runs it, minus the chat's virtualenv: a local MCP
 * server belongs to the workspace rather than to whichever task calls it.
 * Its cache is the build folders' rather than the chats': the server runs
 * outside every chat's sandbox from the environment uv keeps there, so no
 * chat may write it. For the same reason it takes no release younger than a
 * week and reads none of the person's pip settings, as every other install.
 */
function uvEnv(): Record<string, string> {
  const { runtimeDir, uvBinPath } = workspacePlaces();
  const searchPath = programSearchPath();
  return {
    ...commandLineToolsEnv(),
    ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
    PATH: [path.dirname(uvBinPath), ...(searchPath ? [searchPath] : [])].join(
      path.delimiter,
    ),
    TERM: "dumb",
    ...pick(uvBuildEnvFor(runtimeDir), [
      "PIP_CONFIG_FILE",
      "UV_CACHE_DIR",
      "UV_EXCLUDE_NEWER",
      "UV_PYTHON_INSTALL_DIR",
      "UV_TOOL_DIR",
      "XDG_CACHE_HOME",
    ]),
    UV_NO_CONFIG: "1",
    UV_PYTHON_DOWNLOADS: "automatic",
    UV_PYTHON_PREFERENCE: "only-managed",
  };
}
