import {
  diskSizeText,
  diskSpaceOf,
} from "@instrument-org/workspace/disk-space";

import { type CloudService } from "@instrument-org/workspace/cloud-service";
import { logger } from "./electron-logger";
import { getWorkspaceFolder } from "./get-workspace-folder";
import { cloudServiceHere } from "./workspace-folder-check";

/**
 * Where the open workspace's folder is, for problem reports: the cloud
 * service that syncs it, which can hold back every read of its records,
 * and the room on its disk, whose running low is what has a service take
 * files off it.
 */

let asked: { folder: string; service: CloudService | undefined } | undefined;

/**
 * The cloud service that syncs the open workspace's folder (`cloudServiceOf`),
 * asked once per folder. Throws before a workspace is placed.
 */
export function workspaceCloudService(): CloudService | undefined {
  const folder = getWorkspaceFolder();
  if (asked?.folder !== folder) {
    asked = { folder, service: cloudServiceHere(folder) };
  }
  return asked.service;
}

/** Logs which cloud service syncs the workspace's folder and its disk's free space, once a launch. */
export async function logWorkspacePlace(): Promise<void> {
  try {
    const service = workspaceCloudService() ?? "none";
    const [disk] = await diskSpaceOf([getWorkspaceFolder()]);
    logger.info(
      `Workspace folder synced by: ${service}; disk: ${
        disk === undefined
          ? "unmeasured"
          : `${diskSizeText(disk.free)} free of ${diskSizeText(disk.total)}`
      }`,
    );
  } catch (error) {
    logger.warn("Could not describe the workspace folder", error);
  }
}
