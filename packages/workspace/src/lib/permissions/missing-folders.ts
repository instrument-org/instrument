import { type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/** How long a page waits on a disk before it shows a folder as it would one that is there. */
const ANSWER_MS = 1000;

/** What a look at a path found: nothing there, what is there, or no telling (refused, a disk error). */
type Found = "gone" | "unknown" | Stats;

/**
 * Each look still going, by its path, so a disk that never answers holds
 * one of the file system's threads however often the page asks.
 */
const looking = new Map<string, Promise<Found>>();

/**
 * The ones of `folders` with nothing at their path: moved, renamed or
 * deleted since. One whose disk is unplugged, that the app may not look at,
 * or whose disk has not answered in {@link ANSWER_MS} is not among them.
 */
export async function missingFolders(
  folders: string[],
  {
    platform = process.platform,
    stat = (at: string) => fs.stat(at),
  }: {
    platform?: NodeJS.Platform;
    stat?: (at: string) => Promise<Stats>;
  } = {},
): Promise<string[]> {
  const look = (at: string) => {
    const underway =
      looking.get(at) ??
      lookAt(at, stat).finally(() => {
        looking.delete(at);
      });
    looking.set(at, underway);
    return underway;
  };
  const isMissing = async (folder: string) => {
    const disk = diskOf(folder, platform);
    return (
      (disk === undefined || (await isPluggedIn(disk, look))) &&
      (await look(folder)) === "gone"
    );
  };
  const missing = await Promise.all(
    folders.map((folder) => inTime(isMissing(folder))),
  );
  return folders.filter((_, index) => missing[index]);
}

async function lookAt(
  at: string,
  stat: (at: string) => Promise<Stats>,
): Promise<Found> {
  try {
    return await stat(at);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : "";
    return code === "ENOENT" || code === "ENOTDIR" ? "gone" : "unknown";
  }
}

/** What `answer` says, or false once {@link ANSWER_MS} have passed first. */
async function inTime(answer: Promise<boolean>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      resolve(false);
    }, ANSWER_MS);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Where the disk `folder` is on is mounted, for a disk a person can unplug; on Windows, any drive or share. */
function diskOf(folder: string, platform: NodeJS.Platform): string | undefined {
  if (platform === "win32") {
    return path.win32.parse(folder).root;
  }
  const mounts =
    platform === "darwin"
      ? /^\/Volumes\/[^/]+/
      : /^\/(?:media\/[^/]+|run\/media\/[^/]+|mnt)\/[^/]+/;
  return mounts.exec(folder)?.[0];
}

/**
 * Whether a disk is at `disk`. A folder left where one was mounted is on the
 * same device as the folder around it.
 */
async function isPluggedIn(
  disk: string,
  look: (at: string) => Promise<Found>,
): Promise<boolean> {
  const [at, around] = await Promise.all([
    look(disk),
    look(path.dirname(disk)),
  ]);
  if (typeof at === "string") {
    return false;
  }
  // A Windows drive is its own parent.
  return (
    path.dirname(disk) === disk ||
    typeof around === "string" ||
    at.dev !== around.dev
  );
}
