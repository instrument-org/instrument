import {
  CLOUD_SERVICE_NAMES,
  type CloudService,
  CloudServiceSchema,
} from "@instrument-org/workspace/client";

/**
 * Where a file a named cloud service syncs (any but `other`) that is not on
 * this computer yet stands, each told by something the app can read:
 * `waiting` while nothing is at its path, `downloading` while it is there by
 * name only (its dataless flag) and its download has been asked for,
 * `in-cloud` while it is there by name only, too large to download before it
 * is opened, and nothing has asked for it, and `offline` for any of these
 * while this computer has no connection, so nothing can arrive. A file
 * outside such a folder has none of these.
 */
export type ICloudFileState =
  | "downloading"
  | "in-cloud"
  | "offline"
  | "waiting";

/** A cloud service the app names in what it says of a file on its way: any but `other`. */
export type NamedCloudService = Exclude<CloudService, "other">;

/**
 * What this computer has to be for a service's files to sync, as a sentence
 * ends: online, and signed in to iCloud for iCloud Drive, else to the service
 * itself. Syncthing has no account to sign in to.
 */
export function onlineForSync(service: NamedCloudService | undefined): string {
  if (service === undefined || service === "syncthing") {
    return "online";
  }
  return `online and signed in to ${service === "icloud-drive" ? "iCloud" : CLOUD_SERVICE_NAMES[service]}`;
}

/**
 * The header the computer file channel puts on its answer for a file a named
 * cloud service syncs that is not here yet: on a 404 (`waiting` or
 * `offline`), and on a HEAD of a file kept by name only (`downloading`,
 * `in-cloud` or `offline`).
 */
export const ICLOUD_FILE_HEADER = "X-ICloud-File";

/** The header beside `ICLOUD_FILE_HEADER` naming the service the file is on its way from. */
export const CLOUD_SERVICE_HEADER = "X-Cloud-Service";

/** The state `ICLOUD_FILE_HEADER` says, or undefined where it says none. */
export function readICloudFileHeader(
  value: null | string,
): ICloudFileState | undefined {
  return value === "downloading" ||
    value === "in-cloud" ||
    value === "offline" ||
    value === "waiting"
    ? value
    : undefined;
}

/**
 * The service `CLOUD_SERVICE_HEADER` names, or iCloud Drive where it names
 * none: an answer from before the header was sent was about iCloud Drive.
 */
export function readCloudServiceHeader(
  value: null | string,
): NamedCloudService {
  const service = CloudServiceSchema.safeParse(value);
  return service.success && service.data !== "other"
    ? service.data
    : "icloud-drive";
}

/**
 * How long something in iCloud Drive is waited for before the screen says it
 * hasn't synced, counted from when the screen first found it not here. macOS
 * can't tell a file iCloud Drive hasn't delivered yet from one that doesn't
 * exist, so a long wait is what tells them apart.
 */
export const SYNC_WAIT_MS = 2 * 60 * 1000;
