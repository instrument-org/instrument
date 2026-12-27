import { type DeviceId } from "@instrument-org/workspace/device";
import {
  CopierClient,
  copierInThisProcess,
} from "@instrument-org/workspace/local-records";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import path from "node:path";

import { setMainPlace } from "@/electron-main/lib/main-place";

/**
 * Sets main's place (`lib/main-place.ts`) over the workspace at `rootDir`,
 * as `createWorkspaceActor` does, with the copier running in this process.
 * Sets no workspace config and installs no copier in the workspace package,
 * so main's own stores read and write through this alone. Answers the
 * copier, whose `localDir` is the devices folder they use; stop it after.
 */
export function startMainPlace({
  device,
  rootDir,
}: {
  device: DeviceId;
  rootDir: string;
}): CopierClient {
  const folderDataDir = workspaceLayout(rootDir).dataDir;
  const machineDir = path.join(rootDir, "machine");
  const copier = new CopierClient({
    connect: () =>
      copierInThisProcess(
        { device, folderDataDir, machineDir },
        { sendDelayMs: 0, steadyMs: 0, watch: false },
      ),
    device,
    folderDataDir,
    machineDir,
  });
  copier.start();
  setMainPlace({ copier, device, rootDir });
  return copier;
}
