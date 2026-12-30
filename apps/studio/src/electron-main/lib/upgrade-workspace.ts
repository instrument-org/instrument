import { noteStartedOver } from "@/electron-main/lib/notices";
import { isQuitUnderWay } from "@/electron-main/lib/quit";
import { type DeviceId } from "@instrument-org/workspace/device";
import {
  type LaunchUpgrades,
  moveTopLevelDrafts,
} from "@instrument-org/workspace/upgrade";

import { captureServerException } from "./capture-server-exception";
import { logger } from "./electron-logger";
import { workspaceMachineDir } from "./get-workspace-folder";
import { withQuitReason } from "./quit-reasons";
import { hostClient, runEndedUnder } from "./workspace-host-client";
import { getOpenedWithoutRecords } from "./workspace-run";

/**
 * What the launch's upgrades (`upgradeWorkspace` in the workspace package,
 * which owns their order) run with in the app: the workspace the launch
 * resolved (`placeRun`) and its machine folder, the started run's boot
 * migrations, the records copier, and main's own log, reporter and quit. A
 * quit approved while they run ends them between steps (`isQuitUnderWay`),
 * its teardown stopping the host they ask, and one taken back has them made
 * again (`againOnceQuitWithdrawn`); a step with work runs with the update on
 * the quit's list of reasons (`withQuitReason`).
 */
export function launchUpgrades(
  deviceId: DeviceId,
  rootDir: string,
  records: LaunchUpgrades["records"],
): LaunchUpgrades {
  return {
    capture: captureServerException,
    deviceId,
    log: logger,
    machineDir: workspaceMachineDir(),
    migrations: hostClient().internal.control.bootMigrations,
    quitUnderWay: isQuitUnderWay,
    records,
    rootDir,
    runEndedUnder,
    whileUpdating: (step) => withQuitReason({ kind: "updating" }, step),
  };
}

/**
 * Says in Help where this launch opened a folder with no `.instrument/` in
 * it, which started as a new workspace there.
 */
export function noteLaunchStartedOver(): void {
  const dir = getOpenedWithoutRecords();
  if (dir !== undefined) {
    noteStartedOver(dir);
  }
}

/**
 * Moves the drafts in a top-level `Drafts/` in (`moveTopLevelDrafts`), in
 * main, the one writer of the drafts, before anything opens them. A failure
 * leaves them for the next launch.
 */
export function moveDraftsIn(rootDir: string): void {
  try {
    const { done, left } = moveTopLevelDrafts({
      machineDir: workspaceMachineDir(),
      rootDir,
    });
    for (const step of done) {
      logger.info(`Drafts: ${step}`);
    }
    for (const { reason, where } of left) {
      logger.warn(`Drafts: left ${where} where it is: ${reason}`);
    }
  } catch (error) {
    captureServerException(error);
  }
}
