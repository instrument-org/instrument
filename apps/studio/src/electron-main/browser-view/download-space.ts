import type { DownloadItem } from "electron";

import fs from "node:fs/promises";

/** How often a disk with too little space for a download is looked at again. */
export const SPACE_CHECK_MS = 5000;

// A disk that ran out while a file was written keeps up to about a megabyte.
// Also what a download whose size its server never said is taken to need.
const NEARLY_FULL_BYTES = 10_000_000;

const needing = new WeakSet<DownloadItem>();

/** Whether the download is stopped by a full disk that has not had room for the rest of it since. */
export function needsSpace(item: DownloadItem): boolean {
  return needing.has(item);
}

/**
 * Looks at the disk of a download each time it is interrupted, since Electron
 * says a full disk and a dropped connection the same way. Only a disk with
 * next to nothing free stopped it: macOS counts space it would clear for a
 * write as taken, so less free than the bytes still to come proves nothing.
 * From then on the disk is looked at again every {@link SPACE_CHECK_MS}, and
 * the download resumes as soon as there is room for the rest. The tries on
 * the dropped download's own schedule (`download-resume.ts`) go on meanwhile.
 * `folder` is where the file is being written, and `onChange` hears when
 * {@link needsSpace} answers otherwise.
 */
export function watchSpace(
  item: DownloadItem,
  { folder, onChange }: { folder: () => string; onChange: () => void },
) {
  // The interruption being looked into, until the download goes on or ends.
  let current: symbol | undefined;
  let timer: NodeJS.Timeout | undefined;
  const look = async (interruption: symbol) => {
    const free = await freeSpaceIn(folder());
    if (current !== interruption) {
      return;
    }
    const wasShort = needing.has(item);
    const needed = bytesToCome(item);
    const isShort =
      free < (wasShort ? needed : Math.min(needed, NEARLY_FULL_BYTES));
    if (isShort) {
      needing.add(item);
      timer = setTimeout(() => void look(interruption), SPACE_CHECK_MS);
    } else {
      needing.delete(item);
    }
    if (wasShort && !isShort && !item.isPaused() && item.canResume()) {
      item.resume();
    } else if (isShort !== wasShort) {
      onChange();
    }
  };
  const stop = () => {
    current = undefined;
    clearTimeout(timer);
    needing.delete(item);
  };
  item.on("updated", (_event, state) => {
    if (state !== "interrupted") {
      stop();
    } else if (current === undefined) {
      current = Symbol("interruption");
      void look(current);
    }
  });
  item.once("done", stop);
}

function bytesToCome(item: DownloadItem): number {
  const total = item.getTotalBytes();
  return total > 0 ? total - item.getReceivedBytes() : NEARLY_FULL_BYTES;
}

/** The free bytes on a folder's disk, without end where the disk does not say. */
async function freeSpaceIn(folder: string): Promise<number> {
  try {
    const { bavail, blocks, bsize } = await fs.statfs(folder);
    // Some network and virtual disks say nothing of their size.
    return blocks > 0 ? bavail * bsize : Infinity;
  } catch {
    return Infinity;
  }
}
