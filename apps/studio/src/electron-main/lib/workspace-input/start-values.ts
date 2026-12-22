import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import {
  type DeviceId,
  type WorkspaceInput,
} from "@instrument-org/workspace/electron";
import { app } from "electron";
import path from "node:path";

import {
  getUserDataDir,
  workspaceMachineDir,
  workspaceWorkFoldersDir,
} from "@/electron-main/lib/get-workspace-folder";
import {
  macAppsServerPath,
  macHelperBinPath,
  seatbeltHelperPath,
} from "@/electron-main/lib/mac-native";
import { getRegistryDir } from "@/electron-main/lib/registry-dir";
import { getRuntimeDir } from "@/electron-main/lib/runtime-dir";
import {
  getMxcExecPath,
  getPNPMBinPath,
  getUutilsDir,
  getUvBinPath,
} from "@/electron-main/lib/setup-bin-directory";
import {
  unchosenOutputFolder,
  workspaceDbFileOf,
} from "@/electron-main/lib/workspaces";

const UNPACKAGED_SYSTEM_SKILLS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../packages/workspace/system-skills",
);

/**
 * The plain values the workspace starts with: which app and device it runs
 * as, its folders, and the programs it runs.
 */
export function startValuesInput({
  deviceId,
  inAppData,
  rootDir,
}: {
  deviceId: DeviceId;
  /** Whether the workspace is kept in the app's own data (`workspaceInAppData`). */
  inAppData: boolean;
  rootDir: string;
}): Pick<
  WorkspaceInput,
  | "appVersion"
  | "deviceId"
  | "knownFolders"
  | "legacyTasks"
  | "macAppsServer"
  | "macHelperBinPath"
  | "mxcExecPath"
  | "nativeSandbox"
  | "nodeExecEnv"
  | "outputDir"
  | "pnpmBinPath"
  | "registryDir"
  | "rootDir"
  | "runtimeDir"
  | "seatbeltHelperPath"
  | "systemSkillsDir"
  | "userDataDir"
  | "uutilsDir"
  | "uutilsOutsideSandbox"
  | "uvBinPath"
  | "workFoldersDir"
  | "workspaceDbFile"
  | "workspaceMachineDir"
> {
  return {
    appVersion: app.getVersion(),
    deviceId,
    ...(process.platform === "darwin"
      ? {
          // The Mac apps' MCP server, run as Node by this executable, so
          // macOS holds the app responsible for it and what it starts.
          macAppsServer: {
            args: [macAppsServerPath()],
            command: process.execPath,
          },
        }
      : {}),
    macHelperBinPath: macHelperBinPath(),
    seatbeltHelperPath: seatbeltHelperPath(),
    mxcExecPath: getMxcExecPath(),
    // This computer's folder, and in it the workspace's: where the
    // folder rules, the browser profile and the apps' servers are, which
    // the agent never reaches.
    userDataDir: getUserDataDir(),
    // In the workspace's machine folder rather than in the workspace: a
    // workspace may sit in a synced folder.
    workspaceDbFile: workspaceDbFileOf(workspaceMachineDir()),
    workspaceMachineDir: workspaceMachineDir(),
    workFoldersDir: workspaceWorkFoldersDir(),
    knownFolders: {
      desktop: app.getPath("desktop"),
      documents: app.getPath("documents"),
      downloads: app.getPath("downloads"),
      music: app.getPath("music"),
      pictures: app.getPath("pictures"),
      videos: app.getPath("videos"),
    },
    nodeExecEnv: {
      // Required to allow Electron to operate as a node process
      // See https://www.electronjs.org/docs/latest/api/environment-variables
      ELECTRON_RUN_AS_NODE: "1",
    },
    // A folder the person picked is where their finished work goes too,
    // and only the app's own data ever held 1.x tasks.
    ...(inAppData
      ? {
          legacyTasks: true,
          outputDir: unchosenOutputFolder(getUserDataDir()),
        }
      : { outputDir: rootDir }),
    // Passwords and sign-ins stay out of every native command's reach.
    nativeSandbox: true,
    pnpmBinPath: getPNPMBinPath(),
    registryDir: getRegistryDir(),
    rootDir,
    runtimeDir: getRuntimeDir(),
    systemSkillsDir: app.isPackaged
      ? path.join(process.resourcesPath, PACKAGED_RESOURCES.systemSkills)
      : UNPACKAGED_SYSTEM_SKILLS_DIR,
    uvBinPath: getUvBinPath(),
    uutilsDir: getUutilsDir(),
    uutilsOutsideSandbox: true,
  };
}
