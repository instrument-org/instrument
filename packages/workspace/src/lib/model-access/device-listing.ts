import { type DeviceId } from "../../schemas/device-id";
import { whenWorkspaceHasOtherDevice } from "../records/device-file";

/** How long a change waits for the next before a file is written. */
const SETTLE_MS = 5000;

/**
 * Keeps one of this computer's listings in the workspace's devices folder
 * current, written in the local copy, which the copier sends, once another
 * device uses the workspace (`whenWorkspaceHasOtherDevice`), since only
 * another device reads it, and only when the list differs from the file's.
 * Returns what a change calls. Each change waits for the ones behind it,
 * since a launch changes the connections, the models and the default within
 * moments of each other, and each write sends the file to the sync engine
 * again.
 */
export function keepDeviceListing<T>({
  deviceId,
  devicesDir,
  isSame,
  list,
  read,
  settleMs = SETTLE_MS,
  what,
  write,
}: {
  deviceId: DeviceId;
  /** The local copy's devices folder (`runningDevicesFolder`). */
  devicesDir: string;
  isSame: (a: T, b: T) => boolean;
  /** What to list now, or nothing while it isn't known yet, which leaves the file alone. */
  list: () => Promise<T | undefined>;
  read: () => Promise<T | undefined>;
  settleMs?: number | undefined;
  /** What the file lists, for the log. */
  what: string;
  write: (listed: T) => Promise<unknown>;
}): (reason: string) => void {
  let isRead = false;
  let written: T | undefined;
  // One write at a time, so a slow read for one cannot land after the next.
  let queue = Promise.resolve();
  let settling: NodeJS.Timeout | undefined;

  const writeIfChanged = async (reason: string) => {
    try {
      const listed = await list();
      if (listed === undefined) {
        return;
      }
      written ??= await read();
      if (written !== undefined && isSame(written, listed)) {
        return;
      }
      await write(listed);
      written = listed;
    } catch (error) {
      console.warn(`Could not write ${what} (${reason})`, error);
    }
  };

  const update = (reason: string) => {
    clearTimeout(settling);
    if (!isRead) {
      return;
    }
    settling = setTimeout(() => {
      queue = queue.then(() => writeIfChanged(reason));
    }, settleMs);
    settling.unref();
  };

  void whenWorkspaceHasOtherDevice({ device: deviceId, devicesDir }).then(
    (found) => {
      if (found) {
        isRead = true;
        update("other device");
      }
    },
  );
  return update;
}
