import { type ICloudFileState } from "@/shared/icloud-file";

import { CLOUD_DOWNLOAD_MAX_BYTES } from "./cloud-download";
import { presenceOf } from "./dataless";
import { getNetworkStatus } from "./network-status";

/**
 * Where a file in iCloud Drive that is not on this computer yet stands
 * (`ICloudFileState`), from its presence (`presenceOf`), or undefined for
 * one that is here, a folder, one that is gone, one in a folder another
 * service syncs, or one kept by name only that is too large to be downloaded
 * before it is read (`CLOUD_DOWNLOAD_MAX_BYTES`). A failure to look says
 * nothing about whether it is on its way, so it answers undefined too.
 */
export async function iCloudFileState(
  hostPath: string,
): Promise<ICloudFileState | undefined> {
  const presence = await presenceOf(hostPath).catch(() => undefined);
  if (
    presence === undefined ||
    presence.kind === "here" ||
    presence.kind === "gone" ||
    presence.service !== "icloud-drive"
  ) {
    return undefined;
  }
  if (presence.kind === "in-cloud" && !downloadsBeforeRead(presence.size)) {
    return undefined;
  }
  if (getNetworkStatus() === "offline") {
    return "offline";
  }
  return presence.kind === "not-arrived" ? "waiting" : "downloading";
}

/** Whether a file kept by name only is downloaded before it is read (`downloadFromCloud`). */
function downloadsBeforeRead(size: number | undefined): boolean {
  return size !== undefined && size <= CLOUD_DOWNLOAD_MAX_BYTES;
}
