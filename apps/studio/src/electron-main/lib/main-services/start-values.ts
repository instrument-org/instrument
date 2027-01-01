import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type StartValues } from "@instrument-org/workspace/workspace-host-protocol";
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
import { getDirectoryIconsDir } from "@/electron-main/lib/directory-icons";
import { getRegistryDir } from "@/electron-main/lib/registry-dir";
import { getResourcePath } from "@/electron-main/lib/resource-path";
import { getRuntimeDir } from "@/electron-main/lib/runtime-dir";
import {
  getMxcExecPath,
  getPNPMBinPath,
  getUutilsDir,
  getUvBinPath,
} from "@/electron-main/lib/setup-bin-directory";
import { workspaceStartValues } from "@instrument-org/workspace/launch";

const UNPACKAGED_SYSTEM_SKILLS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../packages/workspace/system-skills",
);

/** One of the programs built beside the workspace's host (`workspacePrograms` in the build). */
function workspaceProgramPath(name: string): string {
  return path.join(app.getAppPath(), "out", "workspace", `${name}.js`);
}

/** The worker that makes speech, for Listen here and `speak` in the agent's shell. */
export function speechWorkerPath(): string {
  return workspaceProgramPath("speech-worker");
}

/**
 * The plain values the workspace starts with (`workspaceStartValues` in the
 * workspace package), from this app's folders and the programs it ships:
 * Electron's userData and known folders, the bundled binaries, and this
 * executable as the Mac apps' server's launcher.
 */
export function appStartValues({
  deviceId,
  inAppData,
  rootDir,
}: {
  deviceId: DeviceId;
  /** Whether the workspace is kept in the app's own data (`workspaceInAppData`). */
  inAppData: boolean;
  rootDir: string;
}): StartValues {
  return workspaceStartValues({
    appVersion: app.getVersion(),
    deviceId,
    inAppData,
    knownFolders: {
      desktop: app.getPath("desktop"),
      documents: app.getPath("documents"),
      downloads: app.getPath("downloads"),
      music: app.getPath("music"),
      pictures: app.getPath("pictures"),
      videos: app.getPath("videos"),
    },
    machineDir: workspaceMachineDir(),
    programs: {
      directoryIconsDir: getDirectoryIconsDir(),
      // Read in threads the agent's shell starts, as a file of its own.
      documentReader: {
        wasmPath: getResourcePath("vendor", "pdfium.wasm"),
        workerPath: workspaceProgramPath("document-text-worker"),
      },
      // The MCP server of the Mac apps and of Windows' settings, run as
      // Node by this executable, so macOS holds the app responsible for it
      // and what it starts.
      macAppsServer:
        process.platform === "darwin" || process.platform === "win32"
          ? {
              args: [macAppsServerPath()],
              command: process.execPath,
              ...(process.platform === "win32" && { platform: "win32" }),
            }
          : undefined,
      macHelperBinPath: macHelperBinPath(),
      seatbeltHelperPath: seatbeltHelperPath(),
      speechWorkerPath: speechWorkerPath(),
      mxcExecPath: getMxcExecPath(),
      nodeExecEnv: {
        // Required to allow Electron to operate as a node process
        // See https://www.electronjs.org/docs/latest/api/environment-variables
        ELECTRON_RUN_AS_NODE: "1",
      },
      pnpmBinPath: getPNPMBinPath(),
      registryDir: getRegistryDir(),
      runtimeDir: getRuntimeDir(),
      systemSkillsDir: app.isPackaged
        ? path.join(process.resourcesPath, PACKAGED_RESOURCES.systemSkills)
        : UNPACKAGED_SYSTEM_SKILLS_DIR,
      uvBinPath: getUvBinPath(),
      uutilsDir: getUutilsDir(),
    },
    rootDir,
    userDataDir: getUserDataDir(),
    workFoldersDir: workspaceWorkFoldersDir(),
  });
}
