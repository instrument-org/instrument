import path from "node:path";

import { type DeviceId } from "../records/device-id";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import { workspaceLayout } from "../workspace-layout";
import { type CopierClient } from "./copier-client";
import { DEVICES_KINDS } from "./device-files";
import { localRecordsLayout } from "./local-layout";
import { type DevicesCopy, RecordsCopy } from "./records-copy";
import { workspacePositions, workspaceTakenIn } from "./sent-positions";

/** The local copy's devices folder, in a workspace's machine folder. */
export function localDevicesDir(machineDir: string): string {
  return localRecordsLayout(machineDir).devicesDir;
}

/** The copier the app started for the workspace it runs (`installRecordsCopier`). */
let installed: CopierClient | undefined;

/** One copy per workspace and device in the process, started on first use. */
const copies = new Map<string, RecordsCopy>();

/** Told when a copier is installed, so what was opened before it can move onto its local copy. */
const installListeners = new Set<(client: CopierClient) => void>();

/** Hears each copier installed; answers the stop. */
export function onRecordsCopierInstalled(
  listener: (client: CopierClient) => void,
): () => void {
  installListeners.add(listener);
  return () => {
    installListeners.delete(listener);
  };
}

/**
 * Says which copier the workspace this process runs is copied by: the app
 * starts one in a process of its own once the launch's upgrades are done,
 * and stops it at quit. Answers the uninstall.
 */
export function installRecordsCopier(client: CopierClient): () => void {
  installed = client;
  for (const listener of installListeners) {
    listener(client);
  }
  return () => {
    if (installed === client) {
      installed = undefined;
    }
  };
}

/** The copier the app started, for what only it does: a chat trashed, how far it is behind. */
export function installedRecordsCopier(): CopierClient | undefined {
  return installed;
}

/**
 * The local copy of the devices folder of the workspace this process runs,
 * as the device it runs as: the only workspace whose machine folder and
 * `workspace.db` it knows. The app's copier where one was installed;
 * otherwise one in this process (tests, scripts). Undefined for any other
 * workspace or device (tests and scripts that name a folder of their own,
 * or write as another device), which is then read and written where it is.
 */
export function recordsCopyOf({
  device,
  rootDir,
}: {
  device: DeviceId;
  rootDir: string;
}): DevicesCopy | undefined {
  // The installed copier's workspace and device, before the workspace
  // config is published as after.
  if (
    installed?.device === device &&
    path.resolve(installed.folderDir) ===
      path.resolve(workspaceLayout(rootDir).devicesDir)
  ) {
    return installed;
  }
  if (!hasWorkspaceConfig()) {
    return undefined;
  }
  const config = getWorkspaceConfig();
  if (
    path.resolve(config.rootDir) !== path.resolve(rootDir) ||
    device !== config.deviceId
  ) {
    return undefined;
  }
  if (installed?.device === device) {
    return installed;
  }
  const local = localDevicesDir(config.workspaceMachineDir);
  const key = `${path.resolve(rootDir)}\0${local}\0${device}`;
  let copy = copies.get(key);
  if (!copy) {
    copy = new RecordsCopy({
      device,
      folderDir: workspaceLayout(rootDir).devicesDir,
      kinds: DEVICES_KINDS,
      localDir: local,
      onError: (error) => {
        if (process.env.NODE_ENV !== "test") {
          console.warn("Could not copy the workspace's records", error);
        }
      },
      positions: workspacePositions(),
      takenIn: workspaceTakenIn(),
    });
    copies.set(key, copy);
    void copy.start();
  }
  return copy;
}

/**
 * The devices folder of the workspace this process runs, as it reads and
 * writes it: the local copy, with the copy that sends this device's files
 * from it, or, with none (a script naming a workspace of its own), the
 * workspace's own folder.
 */
export function runningDevicesFolder(): {
  copy?: DevicesCopy;
  devicesDir: string;
} {
  const { deviceId, rootDir } = getWorkspaceConfig();
  const copy = recordsCopyOf({ device: deviceId, rootDir });
  return copy
    ? { copy, devicesDir: copy.localDir }
    : { devicesDir: workspaceLayout(rootDir).devicesDir };
}

/**
 * Answers once every copy in this process has sent and taken in all it had
 * waiting; for tests where another device reads what this one wrote.
 */
export async function settleRecordsCopies(): Promise<void> {
  await Promise.all([...copies.values()].map((copy) => copy.settled()));
}

/** Stops every copy in this process and forgets it; for tests that start a workspace over. */
export function closeRecordsCopies(): void {
  for (const copy of copies.values()) {
    copy.close();
  }
  copies.clear();
}
