import { type DeviceId } from "@instrument-org/workspace/device";
import {
  CopierClient,
  copierInThisProcess,
  installRecordsCopier,
} from "@instrument-org/workspace/local-records";
import { closeHeldStores } from "@instrument-org/workspace/synced-stores";
import { hostRunInThisProcess } from "@instrument-org/workspace/host-run-in-this-process";
import {
  upgradeWorkspace,
  upgradeWorkspaceStores,
} from "@instrument-org/workspace/upgrade";
import { workspaceLayout } from "@instrument-org/workspace/layout";

import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { layoutMarksService } from "@/electron-main/lib/main-services/layout-marks";
import {
  launchStoreUpgrades,
  launchUpgrades,
} from "@/electron-main/lib/upgrade-workspace";
import {
  bindHostRun,
  expectHostRuns,
  noteHostStarted,
} from "@/electron-main/lib/workspace-host-client";

/** The number of the last run `runLaunchUpgrades` linked, so the end of one never ends the next. */
let runs = 0;

/**
 * A launch's upgrades as `createWorkspaceActor` runs them, against a run of
 * the workspace's host served in this process (`hostRunInThisProcess`) that
 * main links to and that reaches main's layout marks: those over the
 * workspace folder, then the copier (in this process), then those over the
 * synced stores on the run once it has looked and the run has started, and what they wrote sent on to the
 * workspace folder. The copier and the run are stopped after.
 */
export async function runLaunchUpgrades({
  deviceId,
  inAppData,
  rootDir,
}: {
  deviceId: DeviceId;
  inAppData: boolean;
  rootDir: string;
}): Promise<void> {
  const host = hostRunInThisProcess(
    { layoutMarks: layoutMarksService() },
    (error) => {
      throw error;
    },
  );
  const run = (runs += 1);
  expectHostRuns();
  await bindHostRun({
    client: host.client,
    closed: host.closed,
    run,
    // `as`: the upgrades read none of main's state.
    state: {} as never,
  });
  try {
    await upgradeWorkspace({
      ...launchUpgrades(deviceId, rootDir, () => undefined),
      inAppData,
    });
    const machineDir = workspaceMachineDir();
    const folderDataDir = workspaceLayout(rootDir).dataDir;
    const copier = new CopierClient({
      connect: () =>
        copierInThisProcess(
          { device: deviceId, folderDataDir, machineDir },
          { sendDelayMs: 0, steadyMs: 0, watch: false },
        ),
      device: deviceId,
      folderDataDir,
      machineDir,
    });
    const uninstall = installRecordsCopier(copier);
    copier.start();
    // The run's start, which installs the copier in the host.
    noteHostStarted(run);
    try {
      await upgradeWorkspaceStores({
        ...launchStoreUpgrades(deviceId, rootDir),
        records: copier,
      });
      await copier.settled();
    } finally {
      // The stores were held on this copier, which goes with them.
      await closeHeldStores();
      uninstall();
      copier.stop();
    }
  } finally {
    host.close();
  }
}
