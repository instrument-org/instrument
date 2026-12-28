import {
  noteChatsLeftBehind,
  noteStartedOver,
} from "@/electron-main/lib/notices";
import { isQuitUnderWay } from "@/electron-main/lib/quit";
import {
  chatsOnDatabaseAlone,
  type DeviceId,
  settleDrafts,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { rewriteStores } from "@instrument-org/workspace/launch";
import { type LaunchUpgrades } from "@instrument-org/workspace/upgrade";
import { app } from "electron";
import path from "node:path";

import { rewriteAppStoredPaths } from "./app-stored-paths";
import { timeBootStep } from "./boot-timing";
import { captureServerException } from "./capture-server-exception";
import { logger } from "./electron-logger";
import {
  getUserDataDir,
  workspaceMachineDir,
  workspaceWorkFoldersDir,
} from "./get-workspace-folder";
import { withQuitReason } from "./quit-reasons";
import {
  hostClient,
  hostControl,
  runEndedUnder,
  withholdChats,
  withholdChatsFromNextRuns,
} from "./workspace-host-client";
import { getOpenedWithoutRecords } from "./workspace-run";

/**
 * What the launch's upgrades (`upgradeWorkspace` and
 * `upgradeWorkspaceStores` in the workspace package, which owns their order)
 * run with in the app: the workspace the launch resolved (`placeRun`) and
 * its machine and work folders, the host's boot migrations through main's
 * link to it, and main's own steps (the drafts, of which main is the one
 * writer, the chats withheld, the stores Studio keeps that hold paths,
 * Help's notices, the log, the reporter, the quit and the boot's timings).
 * A quit approved while they run ends them between steps (`isQuitUnderWay`),
 * its teardown stopping the host they ask, and one taken back has them made
 * again (`againOnceQuitWithdrawn`); a step with work runs with the
 * update on the quit's list of reasons (`withQuitReason`).
 *
 * Windows open while these run, so the pages open in them (`movePages`) are
 * sent where a folder went ahead of the tabs that show them, as for a
 * renamed project (`followProjectFolder`).
 */
export function launchUpgrades(
  deviceId: DeviceId,
  rootDir: string,
  movePages: (where: (hostPath: string) => string) => void,
): LaunchUpgrades {
  return {
    appVersion: app.getVersion(),
    capture: captureServerException,
    deviceId,
    log: logger,
    machineDir: workspaceMachineDir(),
    migrations: hostControl().bootMigrations,
    noteChatsLeftBehind: (count) => {
      noteChatsLeftBehind(count);
    },
    noteStartedOver: (dir) => {
      noteStartedOver(dir);
    },
    openedWithoutRecords: getOpenedWithoutRecords(),
    quitUnderWay: isQuitUnderWay,
    rewriteStoredPaths: (moved) => [
      ...rewriteStores(
        new Map([
          [
            "open pages",
            ({ where }) => {
              movePages(where);
              return [];
            },
          ],
        ]),
        moved,
      ),
      ...rewriteAppStoredPaths(moved),
    ],
    rootDir,
    runEndedUnder,
    settleDrafts,
    timeStep: timeBootStep,
    userDataDir: getUserDataDir(),
    whileUpdating: (step) => withQuitReason({ kind: "updating" }, step),
    withholdChats,
    workFoldersDir: workspaceWorkFoldersDir(),
  };
}

/**
 * What the launch's steps over the synced stores (`upgradeWorkspaceStores`)
 * run with: as `launchUpgrades`, on the started run (`hostClient()`), whose
 * start installs the copier they open their stores on; before it a run has
 * none to open them on.
 */
export function launchStoreUpgrades(
  deviceId: DeviceId,
  rootDir: string,
): LaunchUpgrades {
  return {
    // These move no folder, so there is no page to send anywhere.
    ...launchUpgrades(deviceId, rootDir, () => undefined),
    migrations: hostClient().internal.control.bootMigrations,
  };
}

/**
 * Leaves the launch's upgrades to the next launch where a second run of the
 * host ended under them: the chats whose conversation is in `chat.db` alone,
 * read from their files in main since no run can be asked, are kept out of
 * the chat list of the runs to come, and Help says how many, as a
 * conversion that left them does (`convertChatDatabases`).
 */
export async function leaveUpgradesToNextLaunch({
  deviceId,
  rootDir,
}: {
  deviceId: DeviceId;
  rootDir: string;
}): Promise<void> {
  const folders = (
    await chatsOnDatabaseAlone(workspaceLayout(rootDir).chatsDir, deviceId)
  ).map((dir) => path.basename(dir));
  withholdChatsFromNextRuns(folders);
  noteChatsLeftBehind(folders.length);
}
