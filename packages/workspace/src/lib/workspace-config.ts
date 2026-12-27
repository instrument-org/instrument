import { pick } from "radashi";

import { type WorkspaceConfig } from "../types";
import { installPlaces, type WorkspacePlaces } from "./workspace-places";

// The workspace runs on one WorkspaceConfig per process. The process that
// runs it builds the config once (the workspace's host in `startInHost`, an
// eval or a script with `workspaceConfigOf`), publishes it here, and starts
// the workspace's actor on the same object, which the RPC calls' context
// carries too; `getWorkspaceConfig()` is a read of that object, and
// a setting that changes while the workspace runs is set on it rather than
// published as a copy. Its places are the process's, which code reads with
// `workspacePlaces()`. It is a module singleton rather than
// AsyncLocalStorage because Hono's per-request middleware, the shell's stdio
// listeners and xstate's spawn at init all run outside any `run` scope.
let current: undefined | WorkspaceConfig;
/** Whether the workspace's config is its host process's alone (`refuseWorkspaceConfigHere`). */
let keptInHost = false;

const PLACES = {
  appVersion: true,
  chatsDir: true,
  deviceId: true,
  directoryIconsDir: true,
  documentReader: true,
  knownFolders: true,
  legacyTasksDir: true,
  macAppsServer: true,
  macHelperBinPath: true,
  mxcExecPath: true,
  nativeSandbox: true,
  nodeExecEnv: true,
  outputDir: true,
  pnpmBinPath: true,
  reasoningEffort: true,
  registryDir: true,
  rootDir: true,
  runtimeDir: true,
  seatbeltHelperPath: true,
  systemSkillsDir: true,
  tempFolders: true,
  userDataDir: true,
  uutilsDir: true,
  uutilsOutsideSandbox: true,
  uvBinPath: true,
  workFoldersDir: true,
  workspaceDbFile: true,
  workspaceMachineDir: true,
} as const satisfies Record<keyof WorkspacePlaces, true>;
const PLACE_NAMES = Object.keys(PLACES) as (keyof WorkspacePlaces)[];

/**
 * Said by main where the workspace runs in its host process, which alone
 * has its config: a read here, even one asking only whether a config is
 * set, is a path that still reaches the workspace in main.
 */
export function refuseWorkspaceConfigHere(): void {
  keptInHost = true;
}

function refuseInHost(): void {
  if (keptInHost) {
    throw new Error("The workspace's config is read in its host process");
  }
}

export function getWorkspaceConfig(): WorkspaceConfig {
  refuseInHost();
  if (!current) {
    throw new Error("WorkspaceConfig has not been initialized");
  }
  return current;
}

/** True once a config is set. For callers that can supply one if it is absent. */
export function hasWorkspaceConfig(): boolean {
  refuseInHost();
  return current !== undefined;
}

/**
 * Publishes the config, and installs its places as the process's, so a place
 * reads the same off either.
 */
export function setWorkspaceConfig(config: WorkspaceConfig): void {
  installPlaces(pick(config, PLACE_NAMES));
  current = config;
}
