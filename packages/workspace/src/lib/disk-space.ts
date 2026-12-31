import fs from "node:fs/promises";
import path from "node:path";

import { type DiskSpace } from "../schemas/disk-space";
import { shellPath } from "./shell-path";

/**
 * How much room the disks the app writes to have, and when one counts as
 * low, for both what a chat is told (`chat-disk-space.ts`) and the app's
 * Help page. Nothing here reads a chat, so the app takes it without the rest of
 * the package.
 */

export { type DiskSpace } from "../schemas/disk-space";
export { isStorageFullError } from "./is-storage-full-error";

const GB = 1024 ** 3;

/**
 * Whether a disk is low on space: under 5 GB free, or 5% of a disk smaller
 * than 100 GB. One already counted low (`wasLow`) stays low until it has
 * twice that free, so one hovering at the line is not told each way in turn.
 */
export function isLowOnSpace(disk: DiskSpace, wasLow: boolean): boolean {
  const line = lowLine(disk);
  return disk.free < (wasLow ? 2 * line : line);
}

/**
 * Whether a disk is as good as full, so that saving fails: under a fiftieth
 * of what counts as low, about 100 MB. One already counted full stays full
 * until it has that much more free than it had then (`fullWith`), since a
 * system can refuse every write with space still shown as free: macOS did at
 * 21 MB on a 1 GB disk.
 */
export function isOutOfSpace(disk: DiskSpace, fullWith?: number): boolean {
  return disk.free < (fullWith ?? 0) + lowLine(disk) / 50;
}

/**
 * Whether a low disk is close enough to full to interrupt someone over: under
 * a fifth of what counts as low, so 1 GB, or 1% of a disk smaller than 100 GB.
 * What is left is still enough for a chat to look for what to delete.
 */
export function isNearlyOutOfSpace(disk: DiskSpace): boolean {
  return disk.free < lowLine(disk) / 5;
}

/**
 * Whether a disk is on its way to being full: under 50 GB free, or 10% of a
 * disk smaller than 500 GB, having lost at least as much in the last month as
 * it has left (`monthAgo` is what it had free then). One already counted so
 * (`wasFilling`) stays so until it is clear of both by half again, so space
 * the system takes and gives back doesn't turn it on and off.
 */
export function isFillingUp(
  disk: DiskSpace,
  { monthAgo, wasFilling }: { monthAgo: number; wasFilling: boolean },
): boolean {
  const slack = wasFilling ? 1.5 : 1;
  const line = Math.min(50 * GB, disk.total * 0.1);
  return (
    disk.free < line * slack && (monthAgo - disk.free) * slack >= disk.free
  );
}

/**
 * The drive a disk is on Windows, as people write it (`C:`), read from its
 * folder's shell spelling (`/c/Users/sam`). Undefined on other systems, and
 * for a network folder.
 */
export function driveOf(
  disk: Pick<DiskSpace, "folder">,
  platform: string = process.platform,
): string | undefined {
  const letter =
    platform === "win32"
      ? /^\/([a-z])(?:\/|$)/.exec(disk.folder)?.[1]
      : undefined;
  return letter && `${letter.toUpperCase()}:`;
}

function lowLine(disk: DiskSpace): number {
  return Math.min(5 * GB, disk.total * 0.05);
}

/** A size as a person reads it: megabytes under a gigabyte, a decimal place under ten gigabytes or a terabyte. */
export function diskSizeText(bytes: number): string {
  if (bytes < GB) {
    return `${Math.round(bytes / 1024 ** 2)} MB`;
  }
  if (bytes < 10 * GB) {
    return `${(bytes / GB).toFixed(1)} GB`;
  }
  if (bytes < 1024 * GB) {
    return `${Math.round(bytes / GB)} GB`;
  }
  return `${(bytes / (1024 * GB)).toFixed(1)} TB`;
}

/**
 * The space on the disk holding each folder, one entry per disk, named by
 * the first of the folders on it. A folder not made yet is measured at its
 * nearest parent that is there; one that cannot be measured is left out.
 */
export async function diskSpaceOf(
  folders: readonly string[],
): Promise<DiskSpace[]> {
  const seen = new Set<number>();
  const disks: DiskSpace[] = [];
  for (const folder of folders) {
    const measured = await measure(folder).catch(() => undefined);
    if (measured === undefined || seen.has(measured.device)) {
      continue;
    }
    seen.add(measured.device);
    disks.push({
      folder: shellPath(folder),
      free: measured.free,
      total: measured.total,
    });
  }
  return disks;
}

async function measure(
  folder: string,
): Promise<{ device: number; free: number; total: number } | undefined> {
  let at = folder;
  for (;;) {
    try {
      const [stats, space] = await Promise.all([fs.stat(at), fs.statfs(at)]);
      const total = space.blocks * space.bsize;
      // A file system that reports no size (some network and virtual ones)
      // has nothing to say.
      return total > 0
        ? { device: stats.dev, free: space.bavail * space.bsize, total }
        : undefined;
    } catch (error) {
      const parent = path.dirname(at);
      if (
        parent === at ||
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      ) {
        throw error;
      }
      at = parent;
    }
  }
}
