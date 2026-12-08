import {
  CopierClient,
  type DeviceId,
  installRecordsCopier,
  spawnCopier,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { app } from "electron";
import path from "node:path";

import { logger } from "./electron-logger";
import { workspaceMachineDir } from "./get-workspace-folder";
import { recordsCopierLauncherPath } from "./mac-native";
import { workspaceDbFileOf } from "./workspaces";

/** The copier's entry, built beside the main process's own (`electron.vite.config.ts`). */
function recordsCopierPath(): string {
  return path.join(app.getAppPath(), "out", "main", "records-copier.js");
}

/**
 * Starts the copier of the workspace's records (`local-records/copier.ts`)
 * in a process of its own, run as Node by this executable: on macOS
 * through its launcher, so a read of a file iCloud evicted fails at once
 * rather than waiting on the download, and the launcher asks for the
 * download. Started again whenever it ends; `flushThenStop` ends it at the
 * quit after at most a moment's sending.
 */
export function startRecordsCopier({
  deviceId,
  rootDir,
}: {
  deviceId: DeviceId;
  rootDir: string;
}): CopierClient {
  const launcher = recordsCopierLauncherPath();
  const script = recordsCopierPath();
  const machineDir = workspaceMachineDir();
  const folderDataDir = workspaceLayout(rootDir).dataDir;
  const client = new CopierClient({
    connect: () =>
      spawnCopier({
        args: launcher ? ["run", process.execPath, script] : [script],
        command: launcher ?? process.execPath,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        start: {
          device: deviceId,
          ...(launcher && { downloader: launcher }),
          folderDataDir,
          machineDir,
          workspaceDbFile: workspaceDbFileOf(machineDir),
        },
      }),
    device: deviceId,
    folderDataDir,
    machineDir,
    onError: (error) => {
      logger.warn("Records copier:", error);
    },
  });
  installRecordsCopier(client);
  client.start();
  return client;
}
