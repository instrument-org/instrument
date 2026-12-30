import fs from "node:fs/promises";
import path from "node:path";

/**
 * Whether the files on the downloads list are still where they were saved,
 * as the last look found them, by each download's id. A look is a stat off
 * the main thread, since a file can be on a disk that stopped answering (a
 * network share whose server is gone), which holds a stat for good and
 * nothing cancels.
 */
const found = new Map<string, boolean>();

/** How long a look is waited for before the last known answers do. */
const ANSWER_MS = 500;

/** The one look under way on a disk, which every ask about a file there joins. */
interface DiskLook {
  /** Whether it outlasted {@link ANSWER_MS}, after which nothing waits on it. */
  isLate: boolean;
  /** The files still to look at, by download id. */
  left: Map<string, string>;
  over: Promise<void>;
}

const looks = new Map<string, DiskLook>();

/** A finished download's file. */
export interface DownloadFile {
  id: string;
  path: string;
}

/** Whether a download's file was there when last looked for; there until a look says otherwise. */
export function isDownloadFileThere(id: string): boolean {
  return found.get(id) ?? true;
}

/** Records that a download's file was just taken away. */
export function noteDownloadFileGone(id: string): void {
  found.set(id, false);
}

/**
 * Looks for each file and resolves once all have been looked for, or after
 * {@link ANSWER_MS}. The files on one disk are looked at one at a time, and
 * an ask that finds a look under way there joins it, so a disk that never
 * answers holds one file thread however often it is asked about, and makes
 * only the first ask wait. `onChange` hears when a look found a file gone or
 * back, one that outlasted its asker included.
 */
export async function lookForDownloadFiles(
  files: readonly DownloadFile[],
  onChange: () => void,
): Promise<void> {
  const asked = new Set(files.map((file) => lookFor(file, onChange)));
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<"late">((resolve) => {
    timer = setTimeout(() => {
      resolve("late");
    }, ANSWER_MS);
  });
  await Promise.all(
    [...asked].map(async (look) => {
      if (
        !look.isLate &&
        (await Promise.race([look.over, timedOut])) === "late"
      ) {
        look.isLate = true;
      }
    }),
  );
  clearTimeout(timer);
}

/** The look on a file's disk that finds it: the one under way, or a new one. */
function lookFor(file: DownloadFile, onChange: () => void): DiskLook {
  const disk = diskOf(file.path);
  const underway = looks.get(disk);
  if (underway) {
    underway.left.set(file.id, file.path);
    return underway;
  }
  const left = new Map([[file.id, file.path]]);
  const look = {
    isLate: false,
    left,
    over: lookThrough(disk, left, onChange),
  };
  looks.set(disk, look);
  return look;
}

async function lookThrough(
  disk: string,
  left: Map<string, string>,
  onChange: () => void,
) {
  let isChanged = false;
  // A file asked about meanwhile joins the end of `left` and is looked at too.
  for (const [id, file] of left) {
    left.delete(id);
    const isThere = await isAt(file);
    if (isThere !== undefined && isThere !== isDownloadFileThere(id)) {
      isChanged = true;
      found.set(id, isThere);
    }
  }
  looks.delete(disk);
  if (isChanged) {
    onChange();
  }
}

/** Whether a file is at its path, or undefined where the look itself failed, which says nothing of it. */
async function isAt(file: string): Promise<boolean | undefined> {
  try {
    await fs.stat(file);
    return true;
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : "";
    return code === "ENOENT" || code === "ENOTDIR" ? false : undefined;
  }
}

/**
 * The disk a path names, told without asking it: a drive or share on Windows,
 * and where a Mac or Linux mounts a disk. A file anywhere else goes by its
 * folder, which may be a mount of its own.
 */
function diskOf(file: string): string {
  const { dir, root } = path.parse(file);
  return process.platform === "win32"
    ? root.toLowerCase()
    : (/^\/(?:Volumes|media|mnt|run\/media)\/[^/]+/u.exec(file)?.[0] ?? dir);
}
