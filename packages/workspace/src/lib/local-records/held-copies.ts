import path from "node:path";

import { type DeviceId } from "../records/device-id";
import { hasWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import { workspaceLayout } from "../workspace-layout";
import { type RecordsCopier } from "./copier-client";
import { DEVICES_KINDS } from "./device-files";
import { localRecordsLayout } from "./local-layout";
import { type DevicesCopy, RecordsCopy } from "./records-copy";
import { workspacePositions, workspaceTakenIn } from "./sent-positions";
import { watchGroups } from "./watch-groups";

/** The local copy's devices folder, in a workspace's machine folder. */
export function localDevicesDir(machineDir: string): string {
  return localRecordsLayout(machineDir).devicesDir;
}

/** The copier of the workspace this process runs (`installRecordsCopier`). */
let installed: RecordsCopier | undefined;

/** Whether this process is the workspace's host (`refuseRecordsCopiesHere`). */
let copiesRefused = false;

/**
 * Says this process is the workspace's host, where the copier main started
 * is the one sender of what the workspace writes: with none installed,
 * `recordsCopyOf` throws rather than building a copy of its own, which
 * would send beside the copier and duplicate or tear its lines.
 */
export function refuseRecordsCopiesHere(): void {
  copiesRefused = true;
}

const REFUSED =
  "The workspace's host has no records copier installed, and copies only through the one main started";

/** One copy per workspace and device in the process, started on first use, with its watch's stop. */
const copies = new Map<string, { copy: RecordsCopy; stopWatch: () => void }>();

/**
 * Says which copier the workspace this process runs is copied by: the app
 * starts one in a process of its own once the launch's upgrades of the
 * workspace folder are done, before anything opens a synced store, and
 * stops it at quit. In the workspace's host, the one that reaches main's
 * (`copier-from-main.ts`). Answers the uninstall.
 */
export function installRecordsCopier(client: RecordsCopier): () => void {
  installed = client;
  return () => {
    if (installed === client) {
      installed = undefined;
    }
  };
}

/** The copier installed, for what only it does: a chat trashed, how far it is behind. */
export function installedRecordsCopier(): RecordsCopier | undefined {
  return installed;
}

/**
 * The local copy of the devices folder of the workspace this process runs,
 * as the device it runs as: the only workspace whose machine folder and
 * `workspace.db` it knows. The app's copier, for its workspace and device;
 * with none installed, one in this process (tests, scripts), except in the
 * workspace's host, where it throws for any place (`refuseRecordsCopiesHere`).
 * Undefined for any other workspace or device (tests and scripts that name a
 * folder of their own, or write as another device), which is then read and
 * written where it is.
 */
export function recordsCopyOf({
  device,
  rootDir,
}: {
  device: DeviceId;
  rootDir: string;
}): DevicesCopy | undefined {
  if (
    installed?.device === device &&
    path.resolve(installed.folderDir) ===
      path.resolve(workspaceLayout(rootDir).devicesDir)
  ) {
    return installed;
  }
  // The host runs no workspace but the one main's copier copies, and until
  // its start installs that copier it has no config either, so a place read
  // where it is would write the workspace folder beside the copier.
  if (copiesRefused && !installed) {
    throw new Error(REFUSED);
  }
  if (!hasWorkspaceConfig()) {
    return undefined;
  }
  const places = workspacePlaces();
  if (
    path.resolve(places.rootDir) !== path.resolve(rootDir) ||
    device !== places.deviceId
  ) {
    return undefined;
  }
  const local = localDevicesDir(places.workspaceMachineDir);
  const key = `${path.resolve(rootDir)}\0${local}\0${device}`;
  let held = copies.get(key);
  if (!held) {
    if (copiesRefused) {
      throw new Error(REFUSED);
    }
    const copy = new RecordsCopy({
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
    // Sends what this device writes in the local copy, as the copier does.
    const stopWatch = watchGroups(local, (groups) => {
      for (const group of groups) {
        void copy.sendGroup(group).catch(() => undefined);
      }
    });
    held = { copy, stopWatch };
    copies.set(key, held);
    void copy.start();
  }
  return held.copy;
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
  const { deviceId, rootDir } = workspacePlaces();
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
  await Promise.all([...copies.values()].map(({ copy }) => copy.settled()));
}

/** Stops every copy in this process and forgets it; for tests that start a workspace over. */
export function closeRecordsCopies(): void {
  for (const { copy, stopWatch } of copies.values()) {
    stopWatch();
    copy.close();
  }
  copies.clear();
}
