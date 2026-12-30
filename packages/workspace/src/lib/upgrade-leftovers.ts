import fs from "node:fs";
import path from "node:path";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import ms from "ms";

/**
 * Where this computer keeps what a 1.x upgrade set aside rather than delete
 * (`WORKSPACE_MACHINE_ENTRIES.upgradeLeftovers`), in the workspace's machine
 * folder: the builds up to 3.1.17 made that upgrade.
 */
export function upgradeLeftoversDir(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.upgradeLeftovers);
}

/**
 * Where that upgrade set aside each old task's own records (`task.db`, logs,
 * screenshots), a folder per chat, in the leftovers.
 */
const TASK_RECORDS_DIR_NAME = "chat-task-records";

/** How long those task records are kept: four weeks from when their folder was made. */
const TASK_RECORDS_KEPT_MS = ms("28 days");

/**
 * Removes the old task records in `leftovers` ({@link TASK_RECORDS_DIR_NAME})
 * once their folder is older than {@link TASK_RECORDS_KEPT_MS}. Each of those
 * tasks is a session in its chat's records, so nothing reads them. Their age
 * is the folder's creation time, which removing what is in it leaves as it
 * was, so a removal cut short carries on at the next launch; its last change
 * where the file system keeps no creation time.
 */
export async function removeOldTaskRecords(
  leftovers: string,
  now = Date.now(),
): Promise<void> {
  const records = path.join(leftovers, TASK_RECORDS_DIR_NAME);
  const stats = await fs.promises.lstat(records).catch(() => undefined);
  const madeAt =
    stats && stats.birthtimeMs > 0 ? stats.birthtimeMs : stats?.mtimeMs;
  if (
    !stats?.isDirectory() ||
    madeAt === undefined ||
    now - madeAt < TASK_RECORDS_KEPT_MS
  ) {
    return;
  }
  await fs.promises.rm(records, { force: true, recursive: true });
}
