import { getMachineState } from "@/electron-main/stores/machine/state";
import { getWorkspaceFeatures } from "@/electron-main/stores/workspace/preferences";
import {
  DEVICE_FILE_NAME,
  type DeviceId,
  readComputerForm,
  readComputerName,
  writeDeviceFile,
} from "@instrument-org/workspace/device";
import { type HeldDevice } from "@instrument-org/workspace/launch";
import { mainDevicesFolder } from "@/electron-main/lib/main-place";
import os from "node:os";
import path from "node:path";

import { logger } from "./electron-logger";
import { getWorkspaceFolder } from "./get-workspace-folder";

/**
 * The device id as the machine's state keeps it, in the same
 * `machine-state.json` the workspace package reads (`deviceHeldIn`), for
 * the launch's `chooseLaunchDeviceId`: the machine's state holds the whole
 * file in memory and writes it whole, so main keeps the id through it.
 */
export function machineStateDevice(): HeldDevice {
  return {
    keep: ({ deviceId, hardwareId }) => {
      const state = getMachineState();
      state.set("deviceId", deviceId);
      if (hardwareId === undefined) {
        state.delete("hardwareId");
      } else {
        state.set("hardwareId", hardwareId);
      }
    },
    read: () => {
      const state = getMachineState();
      return {
        deviceId: state.get("deviceId"),
        hardwareId: state.get("hardwareId"),
      };
    },
  };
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
    await copy.ownReady(file, OWN_FILE_WAIT_MS);
    await writeDeviceFile({
      device: deviceId,
      devicesDir,
      file: {
        // Read only for the flag's Settings page, since it starts a process.
        form:
          getWorkspaceFeatures().other_computers === true
            ? await readComputerForm()
            : undefined,
        // What the launch chose this device's id for.
        hardware: getMachineState().get("hardwareId"),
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
