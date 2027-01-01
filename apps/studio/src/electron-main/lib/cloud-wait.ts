import { type CloudService } from "@instrument-org/workspace/cloud-service";
import {
  type DeviceId,
  DeviceIdSchema,
} from "@instrument-org/workspace/device";
import { localRecordsLayout } from "@instrument-org/workspace/launch";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import ms from "ms";
import fs from "node:fs";

import { publisher } from "@/electron-main/rpc/publisher";
import {
  readCloudWaitSince,
  writeCloudWaitSince,
} from "@/electron-main/stores/workspace/state";
import { changeStateIn } from "./change-state-in";
import { workspaceCloudService } from "./workspace-cloud";

/**
 * The wait for what other computers wrote in a synced Instrument folder just
 * opened here. Its `.instrument/` can arrive well after the folder
 * does, and the sync service says nothing of what is still to come, so an
 * empty list says it is waiting for the service while this lasts.
 */

/** How long it lasts at most, for a folder no other device ever shows up in. */
const LONGEST_MS = ms("1 day");

/** Begins the wait, where a cloud service syncs the workspace's folder. */
export function beginCloudWait(): void {
  if (workspaceCloudService() !== undefined) {
    write(Date.now());
  }
}

/** The same for a workspace a restart opens, whose machine folder is `machineDir`; the wait shows only where a cloud service syncs its folder. */
export function beginCloudWaitIn(machineDir: string): void {
  changeStateIn(machineDir, (state) => ({
    ...state,
    cloudWaitSince: Date.now(),
  }));
}

/** The service whose files are still waited for, or null. */
export function cloudWaitedFor(): CloudService | null {
  const since = readCloudWaitSince();
  return since === null || Date.now() - since >= LONGEST_MS
    ? null
    : (workspaceCloudService() ?? null);
}

/** When the wait is over at the latest (epoch ms), or undefined with none on: until then the copier makes no folder that may still arrive. */
export function cloudWaitUntil(): number | undefined {
  const since = readCloudWaitSince();
  return since === null || cloudWaitedFor() === null
    ? undefined
    : since + LONGEST_MS;
}

/**
 * Ends the wait once another device's folder is in the local records and a
 * look through the whole workspace folder after that finds nothing arriving,
 * or once it has lasted its longest.
 */
export function followCloudWait({
  client,
  deviceId,
  machineDir,
}: {
  client: Pick<CopierClient, "onStatus">;
  deviceId: DeviceId;
  machineDir: string;
}): void {
  const { devicesDir } = localRecordsLayout(machineDir);
  // When everything was first here. The copier stamps `syncedAt` again only
  // after a whole look that still finds it so.
  let firstMatch: number | undefined;
  client.onStatus((status) => {
    if (readCloudWaitSince() === null) {
      return;
    }
    if (cloudWaitedFor() === null) {
      write(null);
      return;
    }
    const isAllHere =
      status.lookedOnce &&
      !status.folderMissing &&
      !status.heldUp &&
      status.arriving.length === 0 &&
      status.downloads === 0 &&
      status.toSend === 0;
    if (!isAllHere || !hasOtherDevice(devicesDir, deviceId)) {
      firstMatch = undefined;
    } else if (firstMatch === undefined) {
      firstMatch = status.syncedAt;
    } else if (status.syncedAt !== firstMatch) {
      write(null);
    }
  });
}

function write(since: null | number): void {
  writeCloudWaitSince(since);
  publisher.publish("workspace.cloud-wait-changed", null);
}

/** Whether the devices folder has any device's but this one's, in use or not. */
function hasOtherDevice(devicesDir: string, own: DeviceId): boolean {
  let names: string[];
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- the local copy, in the machine folder, which nothing syncs
    names = fs.readdirSync(devicesDir);
    // oxlint-disable-next-line studio/no-read-error-as-missing -- only goes on waiting
  } catch {
    return false;
  }
  return names.some(
    (name) => name !== own && DeviceIdSchema.safeParse(name).success,
  );
}
