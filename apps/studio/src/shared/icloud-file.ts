/**
 * Where a file in iCloud Drive that is not on this computer yet stands, each
 * told by something the app can read: `waiting` while nothing is at its path,
 * `downloading` while it is there by name only (its dataless flag) and being
 * downloaded, and `offline` for either while this computer has no connection,
 * so nothing can arrive. A file outside iCloud Drive has none of these.
 */
export type ICloudFileState = "downloading" | "offline" | "waiting";

/**
 * The header the computer file channel puts on its answer for a file in
 * iCloud Drive that is not here yet: on a 404 (`waiting` or `offline`), and
 * on a HEAD of a file kept by name only (`downloading` or `offline`).
 */
export const ICLOUD_FILE_HEADER = "X-ICloud-File";

/** The state `ICLOUD_FILE_HEADER` says, or undefined where it says none. */
export function readICloudFileHeader(
  value: null | string,
): ICloudFileState | undefined {
  return value === "downloading" || value === "offline" || value === "waiting"
    ? value
    : undefined;
}

/**
 * How long something in iCloud Drive is waited for before the screen says it
 * hasn't synced, counted from when the screen first found it not here. macOS
 * can't tell a file iCloud Drive hasn't delivered yet from one that doesn't
 * exist, so a long wait is what tells them apart.
 */
export const SYNC_WAIT_MS = 2 * 60 * 1000;
