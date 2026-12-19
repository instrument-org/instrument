import fs from "node:fs/promises";

import { isDataless } from "./dataless";
import { requestDownload } from "./mac-native";

/**
 * The largest file downloaded before anyone looks at it. A picture or a
 * document is there by the time its tab comes up; a long video downloads when
 * it is played.
 */
export const CLOUD_DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;

/** How many files download at once, so a chat opening many does not take every disk thread. */
const AT_ONCE = 4;

let downloading = 0;
const waiting: (() => void)[] = [];
const asked = new Map<string, Promise<boolean>>();

/**
 * Downloads a file a cloud service keeps on this computer by name only
 * (`dataless.ts`), so reading it later costs nothing: a tab opened behind
 * another asks for its file this way, and the second or so iCloud takes is
 * spent before the person comes to the tab rather than after. Reading the
 * first byte is what makes the service download the whole file. A file
 * already here, one past {@link CLOUD_DOWNLOAD_MAX_BYTES}, or one that is not
 * a file is left alone. Whether it downloaded.
 */
export function downloadFromCloud(filePath: string): Promise<boolean> {
  const running = asked.get(filePath);
  if (running) {
    return running;
  }
  const download = downloadIfDataless(filePath).finally(() => {
    asked.delete(filePath);
  });
  asked.set(filePath, download);
  return download;
}

/**
 * Files past {@link CLOUD_DOWNLOAD_MAX_BYTES} whose download someone asked
 * for by opening them (`downloadOpened`), until they are here.
 */
const openedPastCap = new Set<string>();

/**
 * Asks for a file kept by name only that someone opened, as
 * `downloadFromCloud` does, and for one past
 * {@link CLOUD_DOWNLOAD_MAX_BYTES} too: that one through the service
 * (`requestDownload`), so the screen waiting on it can say it is
 * downloading, without a read holding one of the turns until it is here.
 */
export async function downloadOpened(filePath: string): Promise<boolean> {
  const stats = await fs.stat(filePath).catch(() => null);
  if (
    stats?.isFile() !== true ||
    stats.size <= CLOUD_DOWNLOAD_MAX_BYTES ||
    !isDataless(filePath)
  ) {
    return downloadFromCloud(filePath);
  }
  openedPastCap.add(filePath);
  await requestDownload(filePath).catch(() => undefined);
  return true;
}

/** Whether a file past the cap was opened and asked for (`downloadOpened`), while it is still not here. */
export function isOpenedPastCap(filePath: string): boolean {
  return openedPastCap.has(filePath);
}

/** Forgets that a file past the cap was asked for, once it is here or gone. */
export function forgetOpenedPastCap(filePath: string): void {
  openedPastCap.delete(filePath);
}

async function downloadIfDataless(filePath: string): Promise<boolean> {
  const stats = await fs.stat(filePath).catch(() => null);
  if (
    !stats?.isFile() ||
    stats.size > CLOUD_DOWNLOAD_MAX_BYTES ||
    !isDataless(filePath)
  ) {
    return false;
  }
  await takeTurn();
  try {
    const handle = await fs.open(filePath, "r");
    try {
      await handle.read(Buffer.alloc(1), 0, 1, 0);
    } finally {
      await handle.close();
    }
    return true;
  } catch {
    return false;
  } finally {
    endTurn();
  }
}

async function takeTurn() {
  if (downloading < AT_ONCE) {
    downloading += 1;
    return;
  }
  // The turn is handed over by `endTurn`, which leaves the count as it is.
  await new Promise<void>((resolve) => {
    waiting.push(resolve);
  });
}

function endTurn() {
  const next = waiting.shift();
  if (next) {
    next();
  } else {
    downloading -= 1;
  }
}
