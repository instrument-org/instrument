import {
  type CloudFileChecks,
  type FilePresence,
  filePresence,
  filePresenceSync,
  keptByNameOnly,
} from "@instrument-org/workspace/workspace-files";
import fs from "node:fs";

import { isDataless as hasDatalessFlag } from "./mac-native";
import { cloudServiceHere } from "./workspace-folder-check";

/**
 * Whether a file is on this computer by name only, its contents kept by a
 * cloud service (iCloud Drive, Desktop and Documents in iCloud, or another
 * service on the system's file provider) until something reads it, which
 * downloads it. Told by the file's own flag rather than by where it is, and
 * read without downloading it. Only macOS marks files so; anywhere else, and
 * whenever the flag can't be read, the answer is no.
 */
export function isDataless(file: string): boolean {
  if (process.platform !== "darwin") {
    return false;
  }
  try {
    return isDatalessWith(file, fs.statSync(file));
  } catch {
    return false;
  }
}

/**
 * {@link isDataless}, looked at off the calling thread: a disk that stopped
 * answering (a network share whose server is gone) holds a stat for good.
 */
export async function isDatalessAsync(file: string): Promise<boolean> {
  if (process.platform !== "darwin") {
    return false;
  }
  const stats = await fs.promises.stat(file).catch(() => undefined);
  return stats !== undefined && isDatalessWith(file, stats);
}

/**
 * {@link isDataless} for a file already stat-ed: a file with contents and no
 * blocks on disk is the only kind that can be one, so most files are
 * answered without reading its flags.
 */
function isDatalessWith(file: string, stats: fs.Stats): boolean {
  return keptByNameOnly(stats) && hasDatalessFlag(file);
}

/**
 * This computer's way of telling where a file is (`filePresence`): the cloud
 * service syncing its folder (`cloudServiceHere`) and its dataless flag.
 * Handed to the workspace too, so the app and the agent answer alike.
 */
export const CLOUD_FILE_CHECKS: CloudFileChecks = {
  cloudServiceOf: (file) => cloudServiceHere(file),
  isDataless: isDatalessWith,
};

/** Where a file of the person's is (`FilePresence`), on this computer. */
export function presenceOf(file: string): Promise<FilePresence> {
  return filePresence(file, CLOUD_FILE_CHECKS);
}

/** {@link presenceOf} on the calling thread, for a launch step. */
export function presenceOfSync(file: string): FilePresence {
  return filePresenceSync(file, CLOUD_FILE_CHECKS);
}
