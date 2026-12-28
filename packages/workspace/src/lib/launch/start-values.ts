import type { StartValues } from "../workspace-host/protocol";
import { unchosenOutputFolder, workspaceDbFileOf } from "./workspaces";

/**
 * The programs and folders the process that starts the workspace ships or
 * keeps, each where it is in that process: the bundled binaries, the
 * runtime and registry folders, the directory's icons, the worker that reads documents, the system skills, the Mac launcher of the
 * Mac apps' server, and what a program it starts as Node needs. Each is
 * named, undefined where the process has none.
 */
export type WorkspacePrograms = Named<
  | "directoryIconsDir"
  | "documentReader"
  | "macAppsServer"
  | "macHelperBinPath"
  | "mxcExecPath"
  | "nodeExecEnv"
  | "pnpmBinPath"
  | "registryDir"
  | "runtimeDir"
  | "seatbeltHelperPath"
  | "systemSkillsDir"
  | "uutilsDir"
  | "uvBinPath"
>;

/** The start values called `K`, each of them there, if only as undefined. */
type Named<K extends keyof StartValues> = Pick<StartValues, K> &
  Record<K, unknown>;

/**
 * The plain values the workspace starts with (`StartValues`): which app and
 * device it runs as, its folders, and the programs it runs, from what the
 * process that starts it passes in. Where finished work goes, whether 1.x
 * tasks are looked for, the database's place in the machine folder and the
 * sandbox are the workspace's own, the same for every process.
 */
export function workspaceStartValues({
  appVersion,
  deviceId,
  inAppData,
  knownFolders,
  machineDir,
  programs,
  rootDir,
  userDataDir,
  workFoldersDir,
}: Named<"appVersion" | "deviceId" | "knownFolders"> & {
  /** Whether the workspace is kept in the app's own data, under `userDataDir`. */
  inAppData: boolean;
  /** The workspace's machine folder (`workspaceMachineDirOf`). */
  machineDir: string;
  programs: WorkspacePrograms;
  rootDir: string;
  /** This computer's folder for every workspace (Electron's userData). */
  userDataDir: string;
  /** Where the workspace's chats work on this computer (`claimWorkFolders`). */
  workFoldersDir: string;
}): StartValues {
  return {
    ...programs,
    appVersion,
    deviceId,
    // This computer's folder, and in it the workspace's: where the
    // folder rules, the browser profile and the apps' servers are, which
    // the agent never reaches.
    userDataDir,
    // In the workspace's machine folder rather than in the workspace: a
    // workspace may sit in a synced folder.
    workspaceDbFile: workspaceDbFileOf(machineDir),
    workspaceMachineDir: machineDir,
    workFoldersDir,
    knownFolders,
    // A folder the person picked is where their finished work goes too,
    // and only the app's own data ever held 1.x tasks.
    legacyTasks: inAppData,
    outputDir: inAppData ? unchosenOutputFolder(userDataDir) : rootDir,
    // Passwords and sign-ins stay out of every native command's reach.
    nativeSandbox: true,
    rootDir,
    uutilsOutsideSandbox: true,
  } satisfies Named<
    Exclude<keyof StartValues, "reasoningEffort" | "tempFolders">
  >;
}
