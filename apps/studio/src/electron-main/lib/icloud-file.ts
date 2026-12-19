import fs from "node:fs/promises";

import { type ICloudFileState } from "@/shared/icloud-file";

import { CLOUD_DOWNLOAD_MAX_BYTES } from "./cloud-download";
import { isDataless } from "./dataless";
import { getNetworkStatus } from "./network-status";
import { cloudServiceHere } from "./workspace-folder-check";

/**
 * Where a file in iCloud Drive that is not on this computer yet stands
 * (`ICloudFileState`), or undefined for one that is here, a folder, one
 * outside iCloud Drive (`~/Library/Mobile Documents`, or Desktop and
 * Documents while iCloud syncs them), or one kept by name only that is too
 * large to be downloaded before it is read (`CLOUD_DOWNLOAD_MAX_BYTES`).
 */
export async function iCloudFileState(
  hostPath: string,
): Promise<ICloudFileState | undefined> {
  const stats = await fs.stat(hostPath).catch((error: unknown) =>
    // Anything but its absence says nothing about whether it is on its way.
    error instanceof Error && "code" in error && error.code === "ENOENT"
      ? null
      : undefined,
  );
  if (stats === undefined) {
    return undefined;
  }
  // The flag is read first, since it answers most files without a look at
  // where they are.
  const isNotHere =
    stats === null ||
    (stats.isFile() &&
      stats.size <= CLOUD_DOWNLOAD_MAX_BYTES &&
      isDataless(hostPath));
  if (!isNotHere || cloudServiceHere(hostPath) !== "icloud-drive") {
    return undefined;
  }
  if (getNetworkStatus() === "offline") {
    return "offline";
  }
  return stats === null ? "waiting" : "downloading";
}
