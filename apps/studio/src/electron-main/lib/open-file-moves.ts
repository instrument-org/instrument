import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { pathOfWindowsFileId } from "../windows/windows-file-id";
import { pathOfFileId } from "./mac-native";

/** The number a disk gives a file for as long as it exists, whatever it is named and wherever on that disk it is. */
interface FileId {
  dev: bigint;
  /** Whole, since a Windows disk's are past what a number holds exactly. */
  ino: bigint;
}

/** How many files' ids are remembered, oldest forgotten first. */
const REMEMBERED = 1000;

/**
 * How long a file has to stay away from its path before it counts as moved.
 * Some programs save by renaming the file aside and writing a new one in its
 * place, and the one set aside is not where the file went.
 */
const STAYS_AWAY_MS = 300;

/** The id of each file a viewer has open or had open this launch, by the path it was read at. */
const ids = new Map<string, FileId>();

/** The id of the file at a path. */
export async function fileIdAt(file: string): Promise<FileId | undefined> {
  const stats = await fs.stat(file, { bigint: true }).catch(() => undefined);
  return stats?.isFile() ? { dev: stats.dev, ino: stats.ino } : undefined;
}

/** Remembers which file is at a path a viewer has open. */
export async function watchFileId(file: string): Promise<void> {
  const id = await fileIdAt(file);
  if (id) {
    rememberFileId(file, id);
  }
}

function rememberFileId(file: string, { dev, ino }: FileId): void {
  ids.delete(file);
  ids.set(file, { dev, ino });
  if (ids.size > REMEMBERED) {
    const [oldest] = ids.keys();
    if (oldest !== undefined) {
      ids.delete(oldest);
    }
  }
}

/**
 * Takes a file the app has just replaced with its own save for the same file:
 * the new one has an id of its own, and every path the old one was read at,
 * before a move or after it, is remembered by it.
 */
export function rememberReplaced(replaced: FileId, by: FileId): void {
  for (const [file, id] of ids) {
    if (id.ino === replaced.ino && id.dev === replaced.dev) {
      ids.set(file, { dev: by.dev, ino: by.ino });
    }
  }
}

/**
 * Where the file a viewer has open is now, once nothing is at its path: the
 * same file by its id, never one that only shares its name. Undefined for a
 * file still there, deleted, in the Trash, moved to another disk, or never
 * open this launch, and on Linux, which has no way to ask.
 */
export async function whereFileMoved(
  file: string,
  {
    pathOf = pathOfFileIdHere,
    staysAwayMs = STAYS_AWAY_MS,
  }: { pathOf?: PathOfId; staysAwayMs?: number } = {},
): Promise<string | undefined> {
  if (!ids.has(file) || !(await isAway(file))) {
    return undefined;
  }
  await sleep(staysAwayMs);
  if (!(await isAway(file))) {
    return undefined;
  }
  // A save the app makes while this looks gives the file a new id
  // (`rememberReplaced`), and the one looked for is no file's any more.
  let id: FileId | undefined;
  let moved: string | undefined;
  while (moved === undefined && id !== ids.get(file)) {
    id = ids.get(file);
    moved = id && (await pathOfId(id, path.dirname(file), pathOf));
  }
  return moved;
}

/** Asks the disk a folder is on where the file with an id is now. */
type PathOfId = (
  folder: string,
  fileId: string,
) => Promise<string | undefined> | string | undefined;

/**
 * Where the file or folder with an id is now, on the disk `folder` is on, as
 * this system answers. Undefined for one in the Trash or deleted.
 */
export async function pathOfFileIdHere(
  folder: string,
  fileId: string,
): Promise<string | undefined> {
  const found =
    process.platform === "win32"
      ? pathOfWindowsFileId(folder, fileId)
      : await pathOfFileId(folder, fileId);
  return found === undefined || isInTrash(found) ? undefined : found;
}

/** Where the file with an id is, outside the Trash; `folder` is one on its disk, or was. */
async function pathOfId(
  id: FileId,
  folder: string,
  pathOf: PathOfId,
): Promise<string | undefined> {
  const beside = await folderThereOn(id.dev, folder);
  const found =
    beside === undefined ? undefined : await pathOf(beside, String(id.ino));
  if (found === undefined || isInTrash(found)) {
    return undefined;
  }
  const there = await fileIdAt(found);
  if (there?.ino !== id.ino || there.dev !== id.dev) {
    return undefined;
  }
  // Known at its new path before anything reads it there, for a file moved
  // again at once.
  rememberFileId(found, there);
  return found;
}

/** Whether nothing is at a path; a failure to look is not an answer. */
async function isAway(file: string): Promise<boolean> {
  try {
    await fs.stat(file);
    return false;
  } catch (error) {
    return (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    );
  }
}

/** The nearest folder still there, from `folder` up, where it is on the disk `dev`. */
async function folderThereOn(
  dev: bigint,
  folder: string,
): Promise<string | undefined> {
  for (let at = folder; ; at = path.dirname(at)) {
    const stats = await fs.stat(at, { bigint: true }).catch(() => undefined);
    if (stats) {
      return stats.dev === dev ? at : undefined;
    }
    if (path.dirname(at) === at) {
      return undefined;
    }
  }
}

/** Whether a path is in a Trash: the account's, iCloud Drive's or another disk's, or the Recycle Bin. */
function isInTrash(file: string): boolean {
  return file
    .split(path.sep)
    .some((name) => /^(?:\.Trash|\.Trashes|\$Recycle\.Bin)$/i.test(name));
}
