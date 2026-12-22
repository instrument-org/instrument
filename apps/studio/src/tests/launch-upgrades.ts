import {
  closeHeldStores,
  CopierClient,
  copierInThisProcess,
  type DeviceId,
  installRecordsCopier,
  mainClientInProcess,
  notServedYetGroup,
  setMainClient,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";

import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { layoutMarksService } from "@/electron-main/lib/main-services/layout-marks";
import {
  upgradeWorkspace,
  upgradeWorkspaceStores,
} from "@/electron-main/lib/upgrade-workspace";

/**
 * A launch's upgrades as `createWorkspaceActor` runs them: main's layout
 * marks set for the workspace to reach, those over the workspace folder,
 * then the copier (in this process), then those over the
 * synced stores once it has looked, and what they wrote sent on to the
 * workspace folder. The copier is stopped after.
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
  setMainClient(
    mainClientInProcess(
      {
        copier: notServedYetGroup("services.copier"),
        hostSetup: notServedYetGroup("services.hostSetup"),
        layoutMarks: layoutMarksService(),
        logs: notServedYetGroup("services.logs"),
        processes: notServedYetGroup("services.processes"),
        schedules: notServedYetGroup("services.schedules"),
        shell: notServedYetGroup("services.shell"),
      },
      (error) => {
        throw error;
      },
    ),
  );
  await upgradeWorkspace({ deviceId, inAppData, rootDir });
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
  try {
    await upgradeWorkspaceStores({ deviceId, records: copier, rootDir });
    await copier.settled();
  } finally {
    // The stores were held on this copier, which goes with them.
    await closeHeldStores();
    uninstall();
    copier.stop();
  }
}
