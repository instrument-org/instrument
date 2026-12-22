import { getMachineState } from "@/electron-main/stores/machine/state";
import { getWorkspaceFeatures } from "@/electron-main/stores/workspace/preferences";
import {
  chooseDeviceId,
  DEVICE_FILE_NAME,
  type DeviceId,
  newDeviceId,
  readComputerForm,
  readComputerName,
  readMachineId,
  writeDeviceFile,
} from "@instrument-org/workspace/electron";
import { mainDevicesFolder } from "@/electron-main/lib/main-place";
import os from "node:os";
import path from "node:path";

import { logger } from "./electron-logger";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { openElsewhereBy } from "./workspaces";

/**
 * The device id this launch writes chat records as: the one the machine's
 * state holds while it was made on this hardware, a new one when there is
 * none or the hardware differs, and the held one when the machine's id
 * cannot be read. Says which in the log, and stores a new one before
 * anything is written under it.
 *
 * A launch opening a workspace another live process of this userData already
 * has open (a second worktree's dev run, which shares one userData) writes as
 * a device of its own instead, kept for this launch only, so two processes
 * never append to one log.
 */
export async function chooseLaunchDeviceId(
  readId: typeof readMachineId = readMachineId,
  holder: () => null | number = () => openElsewhereBy(workspaceMachineDir()),
): Promise<DeviceId> {
  const openBy = holder();
  if (openBy !== null) {
    const deviceId = newDeviceId();
    logger.info(
      `Device id ${deviceId}: for this launch only, since pid ${openBy.toString()} has the workspace open`,
    );
    return deviceId;
  }
  const state = getMachineState();
  const machine = await readId();
  const choice = chooseDeviceId(
    { deviceId: state.get("deviceId"), hardwareId: state.get("hardwareId") },
    machine.kind === "read" ? machine.id : undefined,
  );
  logger.info(
    `Device id ${choice.deviceId}: ${choice.reason}${machine.kind === "unreadable" ? ` (${machine.why})` : ""}`,
  );
  if (choice.store) {
    state.set("deviceId", choice.deviceId);
    if (choice.hardwareId === undefined) {
      state.delete("hardwareId");
    } else {
      state.set("hardwareId", choice.hardwareId);
    }
  }
  return choice.deviceId;
}

/** How often a running app looks at whether its `device.json` is due. */
const DESCRIBE_EVERY_MS = 24 * 60 * 60 * 1000;

let describeTimer: NodeJS.Timeout | undefined;

/**
 * Says in the workspace which computer this device is (`device.json` in its
 * devices folder, written in the local copy, which the copier sends), so another device or a viewer of the workspace can name
 * where a record was written, and again each day while the app runs, which
 * writes only once its `seenAt` is a week old. A failure is logged: records
 * name their device either way.
 */
export function describeLaunchDevice(deviceId: DeviceId): Promise<void> {
  clearInterval(describeTimer);
  describeTimer = setInterval(
    () => void describeDevice(deviceId),
    DESCRIBE_EVERY_MS,
  );
  describeTimer.unref();
  return describeDevice(deviceId);
}

/** How long this device's file in the workspace folder is waited for, on a computer new to the workspace, before the write waits a day. */
const OWN_FILE_WAIT_MS = 30_000;

async function describeDevice(deviceId: DeviceId): Promise<void> {
  try {
    const { copy, devicesDir } = mainDevicesFolder();
    const file = path.posix.join(deviceId, DEVICE_FILE_NAME);
    // Fields another build wrote are kept only from the file as it stands.
    await copy?.ownReady(file, OWN_FILE_WAIT_MS);
    await writeDeviceFile({
      device: deviceId,
      devicesDir,
      file: {
        // Read only for the flag's Settings page, since it starts a process.
        form:
          getWorkspaceFeatures().other_computers === true
            ? await readComputerForm()
            : undefined,
        home: os.homedir(),
        name: await readComputerName(),
        platform: process.platform,
        workspace: getWorkspaceFolder(),
      },
    });
  } catch (error) {
    logger.error(`Could not describe device ${deviceId}`, error);
  }
}
