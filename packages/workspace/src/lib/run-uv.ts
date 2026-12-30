import { execa } from "execa";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { type AbsolutePath } from "../schemas/paths";
import { type ChatId } from "../schemas/chat-id";
import { filterShellOutput } from "./filter-shell-output";
import {
  inheritedEnv,
  withSystemCertificates,
  withSystemProxy,
} from "./native-env";
import { programEnv } from "./program-search-path";
import { writeRuntimeFile } from "./capabilities/runtime-file";
import { chatNativeReach } from "./chat-native-reach";
import {
  holdPlacesFor,
  launchNative,
  NativeSandboxUnavailableError,
  withInstallerClosed,
  wrapNativeCommand,
} from "./native-sandbox";
import { pathIsWithin } from "./path-is-within";
import { DOWNLOAD_MIRROR_URL } from "./pinned-download";
import { runProgram } from "./program-runner";
import { runtimeLayout } from "./runtime-dir";
import { uvBuildEnvFor } from "./tool-isolation-env";
import {
  getUvBinPath,
  MANAGED_PYTHON_VERSION,
  uvBuildSubprocessEnv,
  uvSubprocessEnv,
  withPythonVersionNote,
} from "./uv";
import { workspacePlaces } from "./workspace-places";
import { workDir } from "./work-dir";

export async function runUvCommand({
  args,
  buildFolders = false,
  cwd,
  lockfilePinned = false,
  signal,
  stdin,
  chatId,
  writable = [],
}: {
  args: string[];
  /**
   * Whether this is the app building a skill it ships, which keeps uv's
   * cache in the build folders rather than the chats' and opens them to
   * this command alone, so nothing a chat wrote reaches what it builds.
   */
  buildFolders?: boolean;
  cwd?: AbsolutePath;
  /**
   * Whether to leave out the week-old release gate: to read a lockfile,
   * which uv refuses under a cutoff it was not made with, or to install one
   * whose releases waited the week before they were locked.
   */
  lockfilePinned?: boolean;
  signal?: AbortSignal;
  stdin?: string;
  chatId: ChatId;
  /**
   * Folders the command may change beyond what the chat may: a skill
   * environment the app is building for it.
   */
  writable?: AbsolutePath[];
}) {
  const { UV_EXCLUDE_NEWER, ...pinnedEnv } = buildFolders
    ? uvBuildSubprocessEnv()
    : uvSubprocessEnv({
        chatId,
        cwd: cwd ?? workDir(chatId),
      });
  // Held to the chat's reach like any command of its own: uv runs the
  // chat's virtualenv interpreter to read it, and that interpreter, with the
  // `.pth` files beside it, is the chat's to change.
  const reach = await chatNativeReach(chatId);
  const opened = buildFolders
    ? [...writable, runtimeLayout(workspacePlaces().runtimeDir).buildCaches]
    : writable;
  let spawned: ReturnType<typeof wrapNativeCommand>;
  try {
    spawned = wrapNativeCommand(
      getUvBinPath(),
      args,
      reach ? { ...reach, readWrite: [...reach.readWrite, ...opened] } : null,
    );
  } catch (error) {
    if (error instanceof NativeSandboxUnavailableError) {
      return { combined: error.message, exitCode: 126, stdout: "" };
    }
    throw error;
  }
  const env = withSystemCertificates(
    withSystemProxy({
      ...inheritedEnv(programEnv(), spawned),
      ...(lockfilePinned ? pinnedEnv : { ...pinnedEnv, UV_EXCLUDE_NEWER }),
    }),
  );
  const launch = launchNative(spawned, { cwd, env });
  const running = execa(launch.file, launch.args, {
    all: true,
    cancelSignal: signal,
    cwd,
    env,
    extendEnv: false,
    reject: false,
    ...(stdin === undefined ? { stdin: "ignore" } : { input: stdin }),
  });
  holdPlacesFor(spawned, running);
  const result = await running;

  return {
    combined: withPythonVersionNote(
      filterShellOutput(
        result.all ||
          result.shortMessage ||
          "uv failed without diagnostic output.",
      ),
    ),
    exitCode: result.exitCode ?? 1,
    stdout: result.stdout,
  };
}

type ManagedPythonFailure = { exitCode: number; output: string };

let managedPython: Promise<ManagedPythonFailure | undefined> | undefined;

/**
 * Installs the managed Python every chat's virtualenv is made from, once a
 * run of the app, and says why when it could not. The app does it rather
 * than a chat's uv, since that folder is read-only to every chat.
 */
export function ensureManagedPython(): Promise<
  ManagedPythonFailure | undefined
> {
  managedPython ??= installManagedPython()
    .then((result): ManagedPythonFailure | undefined =>
      result.exitCode === 0
        ? undefined
        : { exitCode: result.exitCode, output: result.combined },
    )
    .catch((error: unknown) => ({
      exitCode: 1,
      output: error instanceof Error ? error.message : String(error),
    }))
    .then((failure) => {
      // A failure (offline, say) is tried again by the next command.
      if (failure) {
        managedPython = undefined;
      }
      return failure;
    });
  return managedPython;
}

let managedInterpreter: string | undefined;

/** The interpreter the kept file named when this thread last read it. */
let keptInterpreter: string | undefined;

/**
 * Where uv's answer is kept, in the runtime folder's `preload/`, which the
 * app writes and no chat can: what it names goes on the PATH of every
 * chat's commands. Named for the version, so a build on another one never
 * reads it.
 */
function keptInterpreterFile(): string {
  return path.join(
    runtimeLayout(workspacePlaces().runtimeDir).preload,
    `managed-python-${MANAGED_PYTHON_VERSION}`,
  );
}

/**
 * The interpreter the kept file names, for a thread or a run of the app
 * that has not asked uv yet: only one that is there, in the folder the
 * managed Pythons are installed in.
 */
function keptManagedPython(): string | undefined {
  if (keptInterpreter !== undefined && existsSync(keptInterpreter)) {
    return keptInterpreter;
  }
  let kept: string;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- in the runtime folder, on local disk alone, and read where a command's PATH is built, which is synchronous
    kept = readFileSync(keptInterpreterFile(), "utf8").trim();
  } catch {
    return undefined;
  }
  const pythons = runtimeLayout(workspacePlaces().runtimeDir).python;
  keptInterpreter =
    kept !== "" && pathIsWithin(kept, pythons) && existsSync(kept)
      ? kept
      : undefined;
  return keptInterpreter;
}

/**
 * The managed Python's interpreter, where `managedPythonInterpreter` has
 * found it: on this thread, or on any thread of any run of the app, which
 * keeps the answer on disk.
 */
export function foundManagedPython(): string | undefined {
  return managedInterpreter ?? keptManagedPython();
}

/**
 * The managed Python's own interpreter, which `python` runs where no
 * virtualenv is near: installed first when it is not, and asked of uv,
 * which knows where it keeps it. Remembered once found, and kept on disk
 * for `foundManagedPython`.
 */
export async function managedPythonInterpreter(): Promise<
  ManagedPythonFailure | { path: string }
> {
  const failure = await ensureManagedPython();
  if (failure) {
    return failure;
  }
  if (managedInterpreter !== undefined && existsSync(managedInterpreter)) {
    return { path: managedInterpreter };
  }
  const { runtimeDir } = workspacePlaces();
  const spawned = withInstallerClosed(getUvBinPath(), [
    "python",
    "find",
    "--no-project",
    MANAGED_PYTHON_VERSION,
  ]);
  // From the Pythons' own folder, with no virtualenv in the environment, so
  // uv answers with the managed interpreter rather than one a project or a
  // `.venv` beside it would pick.
  const result = await runProgram({
    args: spawned.args,
    cwd: runtimeLayout(runtimeDir).python,
    env: {
      ...inheritedEnv(),
      ...uvBuildEnvFor(runtimeDir),
      UV_PYTHON_DOWNLOADS: "never",
    },
    file: spawned.file,
  });
  if (result.exitCode !== 0) {
    return {
      exitCode: result.exitCode ?? 1,
      output: withPythonVersionNote(
        filterShellOutput(
          result.all ||
            result.shortMessage ||
            "uv failed without diagnostic output.",
        ),
      ),
    };
  }
  managedInterpreter = result.stdout.trim();
  // Kept for the threads and runs that have not asked: a command that finds
  // `python` on the PATH before the shell's own `python` has run gets this
  // interpreter there.
  await writeRuntimeFile(
    keptInterpreterFile(),
    `${managedInterpreter}\n`,
  ).catch(() => undefined);
  return { path: managedInterpreter };
}

/**
 * `uv python install`, run as the app outside any chat's reach, which is
 * safe because it runs none of a chat's code: only the Command Line Tools
 * installer is closed to it, as uv may reach for `install_name_tool`. Its
 * downloads are cached in the build folders, which no chat writes. An
 * installed Python makes it a no-op of about 50 ms.
 */
async function installManagedPython() {
  const result = await runPythonInstall([]);
  // An install with files gone (macOS prunes a temp folder's unread files,
  // which is where the evals and the shell runner keep theirs) fails every
  // install and every run of it until it is installed again.
  return result.exitCode === 0 ? result : runPythonInstall(["--reinstall"]);
}

/**
 * The install from Instrument's mirror of the Python builds, then, when that
 * fails, from where uv takes them itself: uv tries no other host after a
 * mirror it is given.
 */
async function runPythonInstall(flags: string[]) {
  const mirrored = await runPythonInstallFrom(flags, {
    UV_PYTHON_INSTALL_MIRROR: `${DOWNLOAD_MIRROR_URL}/python-build-standalone`,
  });
  return mirrored.exitCode === 0 ? mirrored : runPythonInstallFrom(flags, {});
}

async function runPythonInstallFrom(
  flags: string[],
  mirror: Record<string, string>,
) {
  const spawned = withInstallerClosed(getUvBinPath(), [
    "python",
    "install",
    ...flags,
    // Into the runtime folder's `python/` alone: no `python3.12` in
    // ~/.local/bin, and nothing in the Windows registry, where the person's
    // own tools would find it.
    "--no-bin",
    "--no-registry",
    MANAGED_PYTHON_VERSION,
  ]);
  const result = await runProgram({
    args: spawned.args,
    env: withSystemCertificates(
      withSystemProxy({
        ...inheritedEnv(),
        ...uvBuildEnvFor(workspacePlaces().runtimeDir),
        ...mirror,
      }),
    ),
    file: spawned.file,
  });
  return {
    combined: filterShellOutput(
      result.all ||
        result.shortMessage ||
        "uv failed without diagnostic output.",
    ),
    exitCode: result.exitCode ?? 1,
  };
}
