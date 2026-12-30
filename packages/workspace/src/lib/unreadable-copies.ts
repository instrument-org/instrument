import fs from "node:fs";
import path from "node:path";

/**
 * How many copies of one file are kept, so one damaged at every launch
 * doesn't fill the disk: the first, which has what the person had before
 * anything went wrong, and the latest of the rest.
 */
const COPIES_MOST = 5;

/** What a copy of a file that would not read is named by, before the time it was made. */
const UNREADABLE = ".unreadable-";

/** Whether a copy of `file` as it would not read is beside it. Throws where the folder can't be listed. */
export function hasUnreadableCopy(file: string): boolean {
  return copyTimesOf(file, UNREADABLE).length > 0;
}

/** When each copy of `file` was made, in ms since the epoch, the first one first. */
function copyTimesOf(file: string, mark: string): number[] {
  const start = `${path.basename(file)}${mark}`;
  // oxlint-disable-next-line studio/no-sync-content-read -- a folder in this computer's machine folder or the workspace's identity folder, listed only when a file in it would not read, is missing or is cleared
  const names = fs.readdirSync(path.dirname(file));
  return names
    .filter(
      (name) =>
        name.startsWith(start) && /^\d+$/.test(name.slice(start.length)),
    )
    .map((name) => Number(name.slice(start.length)))
    .toSorted((a, b) => a - b);
}

/**
 * Copies a file that would not read to `<file>.unreadable-<ms>`, on disk
 * before this returns, for the write about to replace it. Answers the copy,
 * or nothing where the file has gone. Throws where it can't be copied (a
 * full disk, a file another program holds), and the caller then leaves the
 * file as it is.
 */
export function copyUnreadable(file: string): string | undefined {
  let bytes: Buffer;
  let mode: number;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- a file in this computer's machine folder or beside the workspace's identity, read only when it would not read as itself, and the write that replaces it waits on the copy
    bytes = fs.readFileSync(file);
    mode = fs.statSync(file).mode & 0o777;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  const latest = copyTimesOf(file, UNREADABLE).at(-1) ?? 0;
  const copy = `${file}${UNREADABLE}${Math.max(Date.now(), latest + 1).toString()}`;
  try {
    fs.writeFileSync(copy, bytes, { flag: "wx", flush: true, mode });
  } catch (error) {
    fs.rmSync(copy, { force: true });
    throw error;
  }
  try {
    removeExtraCopies(file);
  } catch {
    // The copy is made, and the next one made tries to remove them again.
  }
  return copy;
}

/** Removes the copies of `file` past the most that are kept. Throws once it has tried them all, where one would not go. */
export function removeExtraCopies(
  file: string,
  /** What the copies are named by, before the time each was made. */
  mark = UNREADABLE,
): void {
  const errors: unknown[] = [];
  for (const time of copyTimesOf(file, mark).slice(1, 1 - COPIES_MOST)) {
    try {
      fs.rmSync(`${file}${mark}${time.toString()}`, { force: true });
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `Could not remove copies of ${file}`);
  }
}

/** Removes every copy `copyUnreadable` made of a file, for what the person asked to be cleared. */
export function removeUnreadableCopies(file: string): void {
  if (!fs.existsSync(path.dirname(file))) {
    return;
  }
  for (const time of copyTimesOf(file, UNREADABLE)) {
    fs.rmSync(`${file}${UNREADABLE}${time.toString()}`, { force: true });
  }
}
