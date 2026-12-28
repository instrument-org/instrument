import fs from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { withResolvers } from "radashi";

import { isDatalessAsync } from "./dataless";
import { downloadPercent, requestDownload } from "./mac-native";

/**
 * The largest file downloaded before anyone looks at it. A picture or a
 * document is there by the time its tab comes up; a long video downloads when
 * it is played.
 */
export const CLOUD_DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;

/** How many files download at once, so a chat opening many does not take every disk thread. */
const AT_ONCE = 4;

/**
 * How many reads a service has stopped delivering may go on past the turns
 * they gave back. A read can't be stopped and holds its thread, so with the
 * turns this leaves two of main's eight (`THREAD_POOL_SIZES`) for the files
 * already here.
 */
const STALLED_PAST_TURNS = 2;

let downloading = 0;
/** The files waiting their turn, the first asked for first. */
const waiting: {
  filePath: string;
  refuse: (reason: Error) => void;
  start: () => void;
}[] = [];
/**
 * The files being read, each with whether its read still holds a turn and
 * whether it has stood still for {@link STALLED_MS}.
 */
const reading = new Map<string, { hasTurn: boolean; isStalled: boolean }>();
/**
 * The files being downloaded or waiting their turn, each asked for once
 * however many read it, with how many still want it: one waiting its turn is
 * dropped once none do.
 */
const downloads = new Map<string, { done: Promise<void>; wantedBy: number }>();

/**
 * Downloads a file a cloud service keeps on this computer by name only
 * (`dataless.ts`), so reading it later costs nothing: a tab opened behind
 * another asks for its file this way, and the second or so iCloud takes is
 * spent before the person comes to the tab rather than after. A file
 * already here, one past {@link CLOUD_DOWNLOAD_MAX_BYTES}, or one that is not
 * a file is left alone. Whether it downloaded, which it hasn't once `signal`
 * says it isn't wanted.
 */
export async function downloadFromCloud(
  filePath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const stats = await fs.stat(filePath).catch(() => null);
  if (
    !stats?.isFile() ||
    stats.size > CLOUD_DOWNLOAD_MAX_BYTES ||
    !(await isDatalessAsync(filePath))
  ) {
    return false;
  }
  return download(filePath, signal).then(
    () => true,
    () => false,
  );
}

/**
 * Resolves once a file can be read without its read waiting on a cloud
 * service: at once for one already here, and once it has downloaded, in its
 * turn, for one kept by name only. Every read of a person's file for a window
 * or a page waits for this first, since a read of a file kept by name only
 * holds one of the few threads all files are read on until the service
 * delivers it. One past {@link CLOUD_DOWNLOAD_MAX_BYTES} is asked of the
 * service and takes no turn, which it would keep from every other file for as
 * long as it takes; only where the service refuses is it read like the rest.
 * Rejects as the read would where the file can't be downloaded, where the
 * reads of files that never arrive have every turn (`giveStalledTurnsBack`),
 * and once `signal` says whoever asked has gone, which takes a file nobody
 * else wants out of the line. Whether it had to be downloaded.
 */
export async function downloadToRead(
  filePath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (!(await isDatalessAsync(filePath))) {
    return false;
  }
  const stats = await fs.stat(filePath).catch(() => null);
  if (
    stats !== null &&
    stats.size > CLOUD_DOWNLOAD_MAX_BYTES &&
    (await askPastCapOnce(filePath))
  ) {
    while (await isDatalessAsync(filePath)) {
      await sleep(PROGRESS_EVERY_MS, undefined, { signal });
    }
    return true;
  }
  await download(filePath, signal);
  return true;
}

/**
 * Files past {@link CLOUD_DOWNLOAD_MAX_BYTES} whose download someone asked
 * for by opening them (`downloadOpened`) or a document showing them
 * (`downloadToRead`), until they are here, each with whether the service took
 * the ask.
 */
const openedPastCap = new Map<string, Promise<boolean>>();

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
    !(await isDatalessAsync(filePath))
  ) {
    return downloadFromCloud(filePath);
  }
  await askPastCap(filePath);
  return true;
}

/** Asks the service for a file past the cap. Whether it took the ask. */
async function askPastCap(filePath: string): Promise<boolean> {
  const asked = requestDownload(filePath).then(
    () => true,
    () => false,
  );
  openedPastCap.set(filePath, asked);
  await asked;
  track(filePath);
  return asked;
}

/** `askPastCap`, or its answer for one whose download is under way. */
function askPastCapOnce(filePath: string): Promise<boolean> {
  const asked = followed.has(filePath)
    ? openedPastCap.get(filePath)
    : undefined;
  return asked ?? askPastCap(filePath);
}

/** Whether a file past the cap was asked for (`openedPastCap`), while it is still not here. */
export function isOpenedPastCap(filePath: string): boolean {
  return openedPastCap.has(filePath);
}

/** Forgets that a file past the cap was asked for, once it is here or gone. */
export function forgetOpenedPastCap(filePath: string): void {
  openedPastCap.delete(filePath);
}

/** Downloads a file in its turn, or joins its download under way, for as long as `signal` says it is wanted. */
async function download(filePath: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  let asked = downloads.get(filePath);
  if (!asked) {
    asked = {
      done: readFirstByte(filePath).finally(() => {
        downloads.delete(filePath);
      }),
      wantedBy: 0,
    };
    downloads.set(filePath, asked);
  }
  const { done } = asked;
  asked.wantedBy += 1;
  if (!signal) {
    return done;
  }
  const gone = withResolvers<never>();
  const leave = () => {
    asked.wantedBy -= 1;
    const place = waiting.findIndex((other) => other.filePath === filePath);
    // One already being read stays, since a read can't be stopped.
    if (asked.wantedBy === 0 && place !== -1) {
      waiting.splice(place, 1);
      downloads.delete(filePath);
    }
    gone.reject(signal.reason);
  };
  signal.addEventListener("abort", leave, { once: true });
  try {
    await Promise.race([done, gone.promise]);
  } finally {
    signal.removeEventListener("abort", leave);
  }
}

/** Reads a file's first byte in its turn, which is what makes its service download the whole file. */
async function readFirstByte(filePath: string): Promise<void> {
  await takeTurn(filePath);
  const read = { hasTurn: true, isStalled: false };
  reading.set(filePath, read);
  track(filePath);
  try {
    const handle = await fs.open(filePath, "r");
    try {
      await handle.read(Buffer.alloc(1), 0, 1, 0);
    } finally {
      await handle.close();
    }
  } finally {
    reading.delete(filePath);
    if (read.hasTurn) {
      endTurn();
    }
    // Its place past the turns is free for another that stands still.
    giveStalledTurnsBack();
    untrack(filePath);
  }
}

async function takeTurn(filePath: string) {
  if (downloading < AT_ONCE) {
    downloading += 1;
    return;
  }
  if (isEveryTurnStalled()) {
    throw noTurnLeft();
  }
  // The turn is handed over by `endTurn`, which leaves the count as it is.
  await new Promise<void>((start, refuse) => {
    waiting.push({ filePath, refuse, start });
  });
}

function endTurn() {
  const next = waiting.shift();
  if (next) {
    next.start();
  } else {
    downloading -= 1;
  }
}

/**
 * Gives the turns of reads that stand still to the files waiting, for as
 * many as {@link STALLED_PAST_TURNS} allows. With every turn left held by
 * one, nothing would ever start the files in line, so they are refused.
 */
function giveStalledTurnsBack() {
  for (const read of reading.values()) {
    const past = [...reading.values()].filter((other) => !other.hasTurn);
    if (read.isStalled && read.hasTurn && past.length < STALLED_PAST_TURNS) {
      read.hasTurn = false;
      endTurn();
    }
  }
  if (isEveryTurnStalled()) {
    for (const { refuse } of waiting.splice(0)) {
      refuse(noTurnLeft());
    }
  }
}

function isEveryTurnStalled() {
  const held = [...reading.values()].filter(({ hasTurn }) => hasTurn);
  return held.length >= AT_ONCE && held.every(({ isStalled }) => isStalled);
}

function noTurnLeft() {
  return new Error("Files that never arrive hold every download's turn");
}

/** How often the system is asked how far each download has got, while any is under way. */
const PROGRESS_EVERY_MS = 500;
/** How long a download may stand still before it is no longer followed and its turn goes to another file: one the service never makes. */
const STALLED_MS = 5 * 60 * 1000;

/** A download under way and how much of the file is here, 0 to 100. */
export interface CloudDownload {
  path: string;
  percent: number;
  /** The file's whole size in bytes, which a file not yet here still reports. */
  size?: number;
  startedAt: number;
}

/** The downloads under way, each with when it started and when its percent last moved. */
const followed = new Map<
  string,
  { movedAt: number; percent?: number; size?: number; startedAt: number }
>();
const progressListeners = new Set<() => void>();
let isFollowing = false;

/**
 * The downloads under way whose progress the system has said, the files
 * `downloadFromCloud` reads and the ones `downloadOpened` asked the service
 * for. Only iCloud says how far one has got (`downloadPercent`), so a file
 * another service keeps is never listed.
 */
export function cloudDownloads(): CloudDownload[] {
  return [...followed].flatMap(([path, { percent, size, startedAt }]) =>
    percent === undefined ? [] : [{ path, percent, size, startedAt }],
  );
}

/** Calls `listener` whenever `cloudDownloads` changes; returns how to stop. */
export function onCloudDownloadsChange(listener: () => void): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

function changed() {
  for (const listener of progressListeners) {
    listener();
  }
}

function track(filePath: string) {
  if (!followed.has(filePath)) {
    const now = Date.now();
    followed.set(filePath, { movedAt: now, startedAt: now });
  }
  if (!isFollowing) {
    isFollowing = true;
    void follow();
  }
}

function untrack(filePath: string) {
  const was = followed.get(filePath);
  followed.delete(filePath);
  if (was?.percent !== undefined) {
    changed();
  }
}

/** Asks how far each download has got until none is under way. */
async function follow() {
  while (followed.size > 0) {
    // Waiting first lets the read or the request each file was tracked for
    // begin before Spotlight is asked about it.
    await new Promise((resolve) => setTimeout(resolve, PROGRESS_EVERY_MS));
    const moves = await Promise.all(
      [...followed.keys()].map(async (filePath) => {
        // One asked for past the cap is done once it is here, which nothing
        // else here waits on.
        if (!(await isDatalessAsync(filePath))) {
          forgetOpenedPastCap(filePath);
          untrack(filePath);
          return false;
        }
        const said = await downloadPercent(filePath);
        // Never past the whole file, whatever the system says: the screen
        // works out the bytes here from it.
        const percent = said === undefined ? undefined : Math.min(said, 100);
        const entry = followed.get(filePath);
        if (!entry) {
          return false;
        }
        if (percent !== undefined && percent !== entry.percent) {
          entry.size ??= await fs.stat(filePath).then(
            (stats) => stats.size,
            () => undefined,
          );
          entry.percent = percent;
          entry.movedAt = Date.now();
          return true;
        }
        if (Date.now() - entry.movedAt > STALLED_MS) {
          untrack(filePath);
          const read = reading.get(filePath);
          if (read) {
            read.isStalled = true;
            giveStalledTurnsBack();
          }
        }
        return false;
      }),
    );
    if (moves.includes(true)) {
      changed();
    }
  }
  isFollowing = false;
}
