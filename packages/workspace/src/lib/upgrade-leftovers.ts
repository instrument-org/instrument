import fs from "node:fs";
import path from "node:path";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import ms from "ms";

import { nameBehindPlaceholder } from "./workspace-files";

/**
 * Where this computer keeps what the 1.x upgrade set aside rather than
 * delete (`WORKSPACE_MACHINE_ENTRIES.upgradeLeftovers`), in the workspace's
 * machine folder.
 */
export function upgradeLeftoversDir(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.upgradeLeftovers);
}

/**
 * Beside the leftovers: each file an earlier build set aside in the
 * workspace's `.instrument/.pre-chats/` that the sync service kept by name
 * only, so it stays there, by its path under it, one per line.
 */
export const LEFT_IN_WORKSPACE_FILE_NAME = "left-in-workspace-folder.txt";

/**
 * Where splitting a chat's records set aside each old task's own records
 * (`task.db`, logs, screenshots), a folder per chat, under what the
 * migrations set aside (`split-chat-records.ts`).
 */
export const TASK_RECORDS_SET_ASIDE_DIR_NAME = "chat-task-records";

/**
 * How long the task records set aside are kept: four weeks from when their
 * folder was made, so the ones a 1.x upgrade sets aside stay for a while
 * after it.
 */
const TASK_RECORDS_KEPT_MS = ms("28 days");

/**
 * Removes the task records splitting a chat's records set aside
 * ({@link TASK_RECORDS_SET_ASIDE_DIR_NAME}) under `dir`, once their folder
 * is older than {@link TASK_RECORDS_KEPT_MS}. Each of those tasks is a
 * session in its chat's records, so nothing reads them. Their age is the
 * folder's creation time, which removing what is in it leaves as it was,
 * so a removal cut short carries on at the next launch; its last change
 * where the file system keeps no creation time. A chat's folder at a time,
 * each through `inFolder`, as {@link moveUpgradeLeftovers} does. Answers how
 * many chats' records it removed.
 */
export async function removeOldTaskRecords({
  dir,
  inFolder,
  now = Date.now(),
}: {
  dir: string;
  /** Runs an operation on a path under `dir`, throwing where it is held up. */
  inFolder: <T>(file: string, operation: () => Promise<T>) => Promise<T>;
  now?: number;
}): Promise<number> {
  const records = path.join(dir, TASK_RECORDS_SET_ASIDE_DIR_NAME);
  const stats = await inFolder(records, () =>
    fs.promises.lstat(records).catch(() => undefined),
  );
  const madeAt =
    stats && stats.birthtimeMs > 0 ? stats.birthtimeMs : stats?.mtimeMs;
  if (
    !stats?.isDirectory() ||
    madeAt === undefined ||
    now - madeAt < TASK_RECORDS_KEPT_MS
  ) {
    return 0;
  }
  const chats = await inFolder(records, () => fs.promises.readdir(records));
  for (const chat of chats) {
    const entry = path.join(records, chat);
    await inFolder(entry, () =>
      fs.promises.rm(entry, { force: true, recursive: true }),
    );
  }
  await inFolder(records, () =>
    fs.promises.rm(records, { force: true, recursive: true }),
  );
  return chats.length;
}

/**
 * Moves what an earlier build set aside in the workspace's
 * `.instrument/.pre-chats/` (`from`) into the machine folder's leftovers
 * (`to`), a file at a time: each copied, cloned where the volume can, then
 * removed from the folder, and each folder removed once empty. A file of a
 * name the leftovers already hold is kept beside it under a numbered name,
 * unless the two are the same. A file the
 * sync service keeps by name only (or as an iCloud Drive placeholder) is
 * never read: it stays where it is and is
 * listed in {@link LEFT_IN_WORKSPACE_FILE_NAME}. Every operation on the
 * workspace folder goes through `inFolder`, which gives it a time limit;
 * one that throws ends the move, which the next launch carries on.
 */
export async function moveUpgradeLeftovers({
  from,
  inFolder,
  isKeptByNameOnly,
  to,
}: {
  from: string;
  /** Runs an operation on a path in the workspace folder, throwing where it is held up. */
  inFolder: <T>(file: string, operation: () => Promise<T>) => Promise<T>;
  isKeptByNameOnly: (file: string, stats: fs.Stats) => boolean;
  to: string;
}): Promise<{ left: string[]; moved: number }> {
  const done = { left: [] as string[], moved: 0 };
  const there = await inFolder(from, () =>
    fs.promises.lstat(from).catch(() => undefined),
  );
  if (!there?.isDirectory()) {
    return done;
  }
  const walk = async (under: string) => {
    const dir = path.join(from, under);
    const entries = await inFolder(dir, () =>
      fs.promises.readdir(dir, { withFileTypes: true }),
    );
    for (const entry of entries) {
      const name = path.join(under, entry.name);
      const source = path.join(from, name);
      if (entry.isDirectory()) {
        await walk(name);
        continue;
      }
      const behind = nameBehindPlaceholder(entry.name);
      if (behind !== undefined) {
        done.left.push(path.join(under, behind));
        continue;
      }
      const stats = await inFolder(source, () => fs.promises.lstat(source));
      if (!stats.isFile() || isKeptByNameOnly(source, stats)) {
        done.left.push(name);
        continue;
      }
      const target = path.join(to, name);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const temporary = `${target}.${process.pid.toString()}.tmp`;
      try {
        await inFolder(source, () =>
          fs.promises.copyFile(
            source,
            temporary,
            fs.constants.COPYFILE_FICLONE,
          ),
        );
        await placeBeside(temporary, target);
      } finally {
        await fs.promises.rm(temporary, { force: true });
      }
      await inFolder(source, () => fs.promises.rm(source));
      done.moved += 1;
    }
    // Left where a file in it stays.
    await inFolder(dir, () => fs.promises.rmdir(dir)).catch(
      (error: unknown) => {
        if (!isNotEmpty(error)) {
          throw error;
        }
      },
    );
  };
  await walk("");
  const list = path.join(to, LEFT_IN_WORKSPACE_FILE_NAME);
  if (done.left.length > 0) {
    await fs.promises.mkdir(to, { recursive: true });
    await fs.promises.writeFile(list, `${done.left.join("\n")}\n`);
  } else {
    await fs.promises.rm(list, { force: true });
  }
  return done;
}

/**
 * Puts `temporary` at `target`, never over a file there: one with the same
 * bytes (a move cut short, copying again) is kept, and a different one is
 * kept beside the new under `<name> 2`, `<name> 3`, ….
 */
async function placeBeside(temporary: string, target: string): Promise<void> {
  const { dir, ext, name } = path.parse(target);
  for (let n = 1; ; n++) {
    const at =
      n === 1 ? target : path.join(dir, `${name} ${n.toString()}${ext}`);
    try {
      await fs.promises.link(temporary, at);
      return;
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      ) {
        throw error;
      }
    }
    const [mine, there] = await Promise.all([
      fs.promises.readFile(temporary),
      fs.promises.readFile(at),
    ]);
    if (mine.equals(there)) {
      return;
    }
  }
}

function isNotEmpty(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOTEMPTY" || error.code === "EEXIST")
  );
}
