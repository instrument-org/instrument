import { type DeviceId } from "@instrument-org/workspace/device";
import {
  CopierClient,
  spawnCopier,
} from "@instrument-org/workspace/local-records";
import { APP_NAME } from "@instrument-org/shared";
import { ForwardedException } from "@instrument-org/shared/exceptions";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { app } from "electron";
import ms from "ms";
import path from "node:path";

import { threadPoolEnv } from "@/electron-main/thread-pool";
import { logger } from "./electron-logger";
import { cloudWaitUntil, followCloudWait } from "./cloud-wait";
import { captureFor, captureServerException } from "./capture-server-exception";
import { workspaceMachineDir } from "./get-workspace-folder";
import { recordsCopierLauncherPath } from "./mac-native";
import { clearProblemsUntil } from "./problem-reports";
import { reportUnseenError } from "./report-unseen-error";
import { workspaceDbFileOf } from "@instrument-org/workspace/launch";

/** The copier's entry, one of the workspace's programs (`electron.vite.config.ts`). */
function recordsCopierPath(): string {
  return path.join(app.getAppPath(), "out", "workspace", "records-copier.js");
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
  const foldersMayArriveUntil = cloudWaitUntil();
  const client = new CopierClient({
    connect: () =>
      spawnCopier({
        args: launcher ? ["run", process.execPath, script] : [script],
        command: launcher ?? process.execPath,
        env: { ...threadPoolEnv("copier"), ELECTRON_RUN_AS_NODE: "1" },
        start: {
          device: deviceId,
          ...(launcher && { downloader: launcher }),
          folderDataDir,
          ...(foldersMayArriveUntil !== undefined && { foldersMayArriveUntil }),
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
    onKeepsEnding: (error) => {
      void reportUnseenError(error, {
        context: { area: "workspace" },
        shown: {
          body: `Your latest chats are saved on this computer, but may be missing from your ${APP_NAME} folder and your other computers.`,
          evenIfSent: true,
          title: "Chats aren’t syncing",
          until: "chats-sync",
        },
      }).catch(captureServerException);
    },
    onRunsWell: () => {
      clearProblemsUntil("chats-sync");
    },
    onNote: (message) => {
      logger.info(`Records copier: ${message}`);
    },
    onUncaught: ({ error, ...context }) => {
      captureFor("workspace")(new ForwardedException(error, "main"), {
        ...context,
        handled: false,
      });
    },
  });
  logSyncMilestones(client);
  followCloudWait({ client, deviceId, machineDir });
  client.start();
  return client;
}

/**
 * Logs what the copier otherwise says nothing of while it works: its first
 * look through the workspace folder, each run of chats arriving and how
 * long it took, and the folder holding up and answering again, or going
 * missing and coming back.
 */
function logSyncMilestones(client: CopierClient): void {
  let last:
    | {
        arriving: number;
        folderMissing: boolean;
        heldUp: boolean;
        lookedOnce: boolean;
      }
    | undefined;
  let arrivingSince = 0;
  client.onStatus((status) => {
    if (status.lookedOnce && !last?.lookedOnce) {
      logger.info(
        `Records copier: looked through the workspace folder; ${status.arriving.length} chats arriving, ${status.downloads} files downloading, ${status.toSend} to send`,
      );
    }
    if (status.arriving.length > 0 && !last?.arriving) {
      arrivingSince = Date.now();
    }
    if (status.arriving.length === 0 && last?.arriving) {
      logger.info(
        `Records copier: ${status.arrivingTotal} chats arrived in ${ms(Date.now() - arrivingSince)}`,
      );
    }
    if (status.heldUp !== (last?.heldUp ?? false)) {
      logger.info(
        status.heldUp
          ? "Records copier: the workspace folder is held up"
          : "Records copier: the workspace folder answers again",
      );
    }
    if (status.folderMissing !== (last?.folderMissing ?? false)) {
      logger.info(
        status.folderMissing
          ? `Records copier: the workspace folder is missing; ${status.toSend} to send once it is back`
          : "Records copier: the workspace folder is back",
      );
    }
    last = {
      arriving: status.arriving.length,
      folderMissing: status.folderMissing,
      heldUp: status.heldUp,
      lookedOnce: status.lookedOnce,
    };
  });
}
