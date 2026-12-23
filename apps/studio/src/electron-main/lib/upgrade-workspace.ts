import {
  noteChatsLeftBehind,
  noteStartedOver,
} from "@/electron-main/lib/notices";
import {
  type DeviceId,
  settleDrafts,
} from "@instrument-org/workspace/electron";
import { type LaunchUpgrades } from "@instrument-org/workspace/upgrade";
import { app } from "electron";

import { timeBootStep } from "./boot-timing";
import { captureServerException } from "./capture-server-exception";
import { logger } from "./electron-logger";
import {
  getUserDataDir,
  workspaceMachineDir,
  workspaceWorkFoldersDir,
} from "./get-workspace-folder";
import { hostControl, withholdChats } from "./workspace-host-client";
import { getOpenedWithoutRecords } from "./workspace-run";

/**
 * What the launch's upgrades (`upgradeWorkspace` and
 * `upgradeWorkspaceStores` in the workspace package, which owns their order)
 * run with in the app: the workspace the launch resolved (`placeRun`) and
 * its machine and work folders, the host's boot migrations through main's
 * link to it, and main's own steps (the drafts, of which main is the one
 * writer, the chats withheld, Help's notices, the log, the reporter and the
 * boot's timings).
 */
export function launchUpgrades(
  deviceId: DeviceId,
  rootDir: string,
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
    rootDir,
    settleDrafts,
    timeStep: timeBootStep,
    userDataDir: getUserDataDir(),
    withholdChats,
    workFoldersDir: workspaceWorkFoldersDir(),
  };
}
