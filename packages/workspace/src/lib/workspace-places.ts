import type { ReasoningEffort } from "@instrument-org/ai-gateway";
import type { KnownFolder } from "../types";
import type { DeviceId } from "./records/device-id";
import type { StartValues } from "./workspace-host/protocol";

import { TASKS_DIR_NAME } from "../constants";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  type WorkspaceDir,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { absolutePathJoin } from "./absolute-path-join";
import { localRecordsLayout } from "./local-records/local-layout";
import { workspaceLayout } from "./workspace-layout";
import { WorkspaceNotStartedError } from "./workspace-not-started-error";

/**
 * Where this process's workspace is and what it runs with, fixed until the
 * process ends: folders, the device, the app's version, the programs it runs
 * and how it holds them. Data only: what acts or can change is one of
 * the workspace's services (`WorkspaceServices`).
 */
export type WorkspacePlaces = Readonly<{
  appVersion: string;
  /**
   * This install of the app on this machine, which every chat record this
   * process writes is filed under: the only writer of each log and marks
   * file whose name carries it. Chosen before the workspace starts, from
   * what the machine's state holds and the hardware it runs on.
   */
  deviceId: DeviceId;
  /**
   * `workspace.db`, the database this computer keeps for the workspace
   * (`workspace-db.ts`): the index of its chats and tasks, rebuilt from the
   * workspace whenever it is missing or out of date, and the activity log of
   * the model requests it made. Outside the workspace, in its machine folder,
   * so a workspace in a synced folder never carries a live database, and a
   * moved workspace keeps it. Absent where nothing should persist (tests,
   * scripts), and then every read derives from the stores and no activity is
   * recorded.
   */
  workspaceDbFile?: AbsolutePath;
  /**
   * This computer's folder, Electron's userData: the runtime folder, each
   * workspace's machine folder, the registry of workspaces, the app's own
   * Chromium profile and machine preferences. Closed to every command the
   * agent runs, but for what the rules open in it.
   */
  userDataDir: AbsolutePath;
  /**
   * Where finished work goes when nobody said where (`outputFolderPath`):
   * the workspace's own folder once the person picked where it is kept,
   * whose top level is theirs. Absent while the workspace is kept in the
   * app's own data, and wherever there is no person's folder (tests,
   * scripts, evals), and then it is `Instrument` in their Documents.
   */
  outputDir?: AbsolutePath;
  /**
   * This computer's own folder for the workspace, outside it: the folder
   * rules (`permissions.json`), the in-app browser's profile, the apps'
   * installed servers, and the app's keys and window state, none of which
   * travels with the workspace. The agent reaches none of it.
   */
  workspaceMachineDir: AbsolutePath;
  /**
   * Where every chat's work folder is, the workspace's own folder in
   * `~/.instrument/work/`: `workDir(id)` is the folder named by the chat's
   * id in it.
   */
  workFoldersDir: AbsolutePath;
  nodeExecEnv: Readonly<Record<string, string>>;
  /**
   * How hard every model request this process makes is asked to think, for
   * a run that pins it (an eval's `--effort`). Absent, each request takes its
   * model's own catalog default; nothing in the app sets it.
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * Whether native commands (node, python, uv, pnpm, ffmpeg, git) are held
   * to Settings › Permissions with Seatbelt on macOS. A plain flag, because
   * native commands run in the bash worker, which is sent its places with each
   * command. Off, native commands run unwrapped, as they do off macOS.
   */
  nativeSandbox?: boolean;
  pnpmBinPath: AbsolutePath;
  registryDir: AbsolutePath;
  rootDir: WorkspaceDir;
  /**
   * The one folder on this computer for what the app can always rebuild,
   * shared by every workspace on it and never inside one: the `bin` links,
   * the managed Python, the caches and config of the app's own uv, pnpm and
   * npm, and the skills the app ships, prepared there since nothing may
   * write into the signed bundle the updater replaces. `runtimeLayout` names
   * its folders.
   */
  runtimeDir: AbsolutePath;
  /**
   * Where every chat's folder is read and written: the local copy in the
   * workspace's machine folder (`records/chats/`) where the app's copier
   * runs, which copies it to and from `.instrument/chats/`; that folder
   * itself where there is no copier (tests, scripts).
   */
  chatsDir: AbsolutePath;
  systemSkillsDir: AbsolutePath;
  /**
   * Where 1.x kept its tasks, `tasks/` under the root: what the 1.x
   * migration reads, and names a new chat stays clear of while a folder
   * there waits to move. Absent for a workspace in a folder the person
   * picked, which no 1.x build kept and whose top level is theirs, and
   * wherever nothing 1.x made is opened (evals, scripts).
   */
  legacyTasksDir?: AbsolutePath;
  /**
   * The system's temp folders, which the agent writes with no card. Absent,
   * they are the system's own (`/tmp`, `/var/tmp` and `os.tmpdir()`). A test
   * names none: its fixtures live in the system's temp folder and stand for
   * folders outside every one the agent reaches.
   */
  tempFolders?: readonly AbsolutePath[];
  /**
   * The built worker that reads documents (`document-text/worker.ts`) and the
   * PDFium it uses. Absent, the worker runs from source (tests, scripts).
   */
  documentReader?: Readonly<{ wasmPath: string; workerPath: string }>;
  // Path to the bundled `uv` binary (escape hatch for python/pip/uv commands).
  uvBinPath: AbsolutePath;
  // The bundled uutils binaries (`coreutils`, `find`, `xargs`, `diffutils`,
  // `grep`) that answer the shell's GNU text commands natively; absent, those
  // commands stay the shell's own.
  uutilsDir?: AbsolutePath;
  // Whether a uutils or sed call the reviewed rules allow runs outside the native
  // sandbox (`shell-commands/unsandboxed-uutils.ts`). Off, every call runs
  // sandboxed, which is what a test gets unless it asks.
  uutilsOutsideSandbox?: boolean;
  // The directory's icons the app ships, one file for each service that has
  // one (`readDirectoryIcons`); absent, a service is drawn with its site's.
  directoryIconsDir?: AbsolutePath;
  // The bundled Mac helper behind the Calendar, Reminders and Contacts apps'
  // server and iCloud Drive's app folders; absent off macOS and in builds that
  // do not carry it.
  macHelperBinPath?: AbsolutePath;
  // How the Mac apps' MCP server the app ships starts (`lib/mac-apps/main.ts`):
  // a program and the arguments ahead of the server's name, run with
  // `nodeExecEnv`. Absent off macOS, where no app is `runtime: bundled`.
  macAppsServer?: Readonly<{ args: readonly string[]; command: string }>;
  // The Seatbelt launcher (`instrument-seatbelt`) native commands start
  // through on macOS, applying a profile compiled once per set of rules;
  // absent, they start through sandbox-exec.
  seatbeltHelperPath?: AbsolutePath;
  // MXC's launcher (`wxc-exec.exe`) native commands start through on Windows
  // once its canary passed; absent off Windows and where it is not shipped.
  mxcExecPath?: AbsolutePath;
  // Where the system keeps the person's own folders, which is not always under
  // the home folder by its English name: Windows moves Desktop and Documents
  // into OneDrive, and Linux names them in the desktop's language.
  knownFolders?: Readonly<Record<KnownFolder, string>>;
}>;

let installed: undefined | WorkspacePlaces;
/** Whether the places are the host process's alone (`refuseWorkspacePlacesHere`). */
let keptInHost = false;

/**
 * Said by main where the workspace runs in its host process, which alone
 * has its places: a read here is a path that still reaches the workspace in
 * main, which knows its folders by the values it hands the host.
 */
export function refuseWorkspacePlacesHere(): void {
  keptInHost = true;
}

function refuseInHost(): void {
  if (keptInHost) {
    throw new Error("The workspace's places are read in its host process");
  }
}

/** Freezes `value` and all it holds, which is data. */
function freeze(value: object): void {
  const all: unknown[] = Object.values(value);
  for (const held of all) {
    if (typeof held === "object" && held !== null) {
      freeze(held);
    }
  }
  Object.freeze(value);
}

/**
 * Installs the places every read in this process answers from
 * (`workspacePlaces`), frozen. The process that runs the workspace installs
 * them once, before it reads any of the workspace's own files; the bash
 * worker as each command brings them.
 */
export function installPlaces(places: WorkspacePlaces): void {
  refuseInHost();
  freeze(places);
  installed = places;
}

/**
 * Whether the places are installed, for what answers without them until the
 * workspace is set up.
 */
export function hasPlaces(): boolean {
  refuseInHost();
  return installed !== undefined;
}

/** This process's places; throws `WorkspaceNotStartedError` before `installPlaces`. */
export function workspacePlaces(): WorkspacePlaces {
  refuseInHost();
  if (!installed) {
    throw new WorkspaceNotStartedError();
  }
  return installed;
}

function optionalPath(path: string | undefined) {
  return path === undefined ? undefined : AbsolutePathSchema.parse(path);
}

/**
 * The places the workspace's start values give: their paths parsed, and the
 * folders the workspace's layout derives from its root added, its chats in
 * this computer's local records where a records copier copies them
 * (`isCopied`).
 */
export function workspacePlacesOf(
  values: StartValues,
  { isCopied }: { isCopied: boolean },
) {
  const rootDir = WorkspaceDirSchema.parse(values.rootDir);
  return {
    appVersion: values.appVersion,
    chatsDir: AbsolutePathSchema.parse(
      isCopied
        ? localRecordsLayout(values.workspaceMachineDir).chatsDir
        : workspaceLayout(rootDir).chatsDir,
    ),
    deviceId: values.deviceId,
    directoryIconsDir: optionalPath(values.directoryIconsDir),
    documentReader: values.documentReader,
    knownFolders: values.knownFolders,
    legacyTasksDir: values.legacyTasks
      ? absolutePathJoin(rootDir, TASKS_DIR_NAME)
      : undefined,
    macAppsServer: values.macAppsServer,
    macHelperBinPath: optionalPath(values.macHelperBinPath),
    mxcExecPath: optionalPath(values.mxcExecPath),
    nativeSandbox: values.nativeSandbox,
    nodeExecEnv: values.nodeExecEnv,
    outputDir: optionalPath(values.outputDir),
    pnpmBinPath: AbsolutePathSchema.parse(values.pnpmBinPath),
    reasoningEffort: values.reasoningEffort,
    registryDir: AbsolutePathSchema.parse(values.registryDir),
    rootDir,
    runtimeDir: AbsolutePathSchema.parse(values.runtimeDir),
    seatbeltHelperPath: optionalPath(values.seatbeltHelperPath),
    systemSkillsDir: AbsolutePathSchema.parse(values.systemSkillsDir),
    tempFolders: values.tempFolders,
    userDataDir: AbsolutePathSchema.parse(values.userDataDir),
    uutilsDir: optionalPath(values.uutilsDir),
    uutilsOutsideSandbox: values.uutilsOutsideSandbox,
    uvBinPath: AbsolutePathSchema.parse(values.uvBinPath),
    workFoldersDir: AbsolutePathSchema.parse(values.workFoldersDir),
    workspaceDbFile: optionalPath(values.workspaceDbFile),
    workspaceMachineDir: AbsolutePathSchema.parse(values.workspaceMachineDir),
    // Every key, so an optional place left out here is a type error.
  } satisfies Record<keyof WorkspacePlaces, unknown> & WorkspacePlaces;
}
