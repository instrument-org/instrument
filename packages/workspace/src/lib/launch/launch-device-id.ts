import path from "node:path";

import { readJsonRecordSync, updateJsonRecordSync } from "../json-record-file";
import {
  chooseDeviceId,
  type DeviceId,
  newDeviceId,
  type StoredDevice,
} from "../records/device-id";
import { readMachineId } from "../records/machine-id";
import { openElsewhereBy } from "./workspaces";

/**
 * The file at the top of userData that keeps this install's device id
 * (`deviceId`) and the hash of the machine's id it was made on
 * (`hardwareId`), beside what the desktop app remembers about the computer
 * (its machine state, an electron-store of the same name).
 */
export const MACHINE_STATE_FILE_NAME = "machine-state.json";

/** Where a launch reads the device id it keeps, and keeps a new one. */
export interface HeldDevice {
  /** The kept id and hardware hash, as read and not yet trusted. */
  read: () => StoredDevice;
  /** Keeps a new choice, its hardware hash dropped where it has none. */
  keep: (choice: { deviceId: DeviceId; hardwareId?: string }) => void;
}

/**
 * The device id as `machine-state.json` in `userDataDir` keeps it, for a
 * process with no store of its own over that file. It writes only the two
 * fields, keeping the rest of the file as it is, and refuses a file it
 * cannot read rather than writing over it.
 */
export function deviceHeldIn(userDataDir: string): HeldDevice {
  const file = path.join(userDataDir, MACHINE_STATE_FILE_NAME);
  return {
    keep: ({ deviceId, hardwareId }) => {
      updateJsonRecordSync(file, () => ({ deviceId, hardwareId }));
    },
    read: () => {
      const read = readJsonRecordSync(file);
      return read.kind === "read"
        ? { deviceId: read.record.deviceId, hardwareId: read.record.hardwareId }
        : {};
    },
  };
}

/**
 * The device id this launch writes chat records as: the one `held` keeps
 * while it was made on this hardware, a new one when there is none or the
 * hardware differs, and the held one when the machine's id cannot be read.
 * Says which in the log, and keeps a new one before anything is written
 * under it.
 *
 * A launch opening a workspace another live process already has open (its
 * open mark in `machineDir`, as a second worktree's dev run sharing one
 * userData has) writes as a device of its own instead, kept for this launch
 * only, so two processes never append to one log.
 */
export async function chooseLaunchDeviceId({
  held,
  holder = () => openElsewhereBy(machineDir),
  log,
  machineDir,
  readId = readMachineId,
}: {
  held: HeldDevice;
  /** The pid of another live process holding the workspace open, if any. */
  holder?: () => null | number;
  log: (message: string) => void;
  /** The workspace's machine folder, which holds its open mark. */
  machineDir: string;
  readId?: typeof readMachineId;
}): Promise<DeviceId> {
  const openBy = holder();
  if (openBy !== null) {
    const deviceId = newDeviceId();
    log(
      `Device id ${deviceId}: for this launch only, since pid ${openBy.toString()} has the workspace open`,
    );
    return deviceId;
  }
  const stored = held.read();
  const machine = await readId();
  const choice = chooseDeviceId(
    stored,
    machine.kind === "read" ? machine.id : undefined,
  );
  log(
    `Device id ${choice.deviceId}: ${choice.reason}${machine.kind === "unreadable" ? ` (${machine.why})` : ""}`,
  );
  if (choice.store) {
    held.keep({
      deviceId: choice.deviceId,
      ...(choice.hardwareId === undefined
        ? {}
        : { hardwareId: choice.hardwareId }),
    });
  }
  return choice.deviceId;
}
