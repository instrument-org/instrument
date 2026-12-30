import {
  type ICloudFileState,
  type NamedCloudService,
} from "@/shared/icloud-file";

import {
  CLOUD_DOWNLOAD_MAX_BYTES,
  forgetOpenedPastCap,
  isOpenedPastCap,
} from "./cloud-download";
import { presenceOf } from "./dataless";
import { getNetworkStatus } from "./network-status";

/**
 * Where a file a named cloud service syncs that is not on this computer yet
 * stands (`ICloudFileState`), and the service, from its presence
 * (`presenceOf`); undefined for one that is here, a folder, one that is gone,
 * or one in a folder a service the app has no name for syncs (`other`),
 * which is said of as any other file is. A file kept by name only too large
 * to be downloaded before it is opened (`CLOUD_DOWNLOAD_MAX_BYTES`) is
 * `in-cloud` until someone opens it (`downloadOpened`) or a document that
 * shows it (`downloadToRead`). A failure to look says nothing about whether it is on its way, so it answers undefined too.
 */
export async function iCloudFileState(
  hostPath: string,
): Promise<{ service: NamedCloudService; state: ICloudFileState } | undefined> {
  const presence = await presenceOf(hostPath).catch(() => undefined);
  if (
    presence === undefined ||
    presence.kind === "here" ||
    presence.kind === "gone"
  ) {
    forgetOpenedPastCap(hostPath);
    return undefined;
  }
  const { service } = presence;
  if (service === undefined || service === "other") {
    return undefined;
  }
  const isWaitingToOpen =
    presence.kind === "in-cloud" &&
    !downloadsBeforeRead(presence.size) &&
    !isOpenedPastCap(hostPath);
  if (getNetworkStatus() === "offline") {
    return { service, state: "offline" };
  }
  if (isWaitingToOpen) {
    return { service, state: "in-cloud" };
  }
  return {
    service,
    state: presence.kind === "not-arrived" ? "waiting" : "downloading",
  };
}

/** Whether a file kept by name only is downloaded before it is read (`downloadFromCloud`). */
function downloadsBeforeRead(size: number | undefined): boolean {
  return size !== undefined && size <= CLOUD_DOWNLOAD_MAX_BYTES;
}
