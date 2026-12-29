import { isOpBatch } from "@/shared/op-batch";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "@/electron-main/lib/get-workspace-folder";
import { movedAddress } from "@/shared/bookmark-address";
import { hostPathOfFileUrl } from "@/shared/file-url";
import {
  isInside,
  pathAfterMove,
  relativeHostPath,
} from "@/shared/window/host-path";
import {
  applyBookmarkOps,
  BOOKMARKS_CHANNEL,
  type BookmarkOp,
  type BookmarkOpBatch,
  type Bookmarks,
  type BookmarksSnapshot,
} from "@/shared/bookmarks";
import {
  addressOnThisComputer,
  type ComputerPlaces,
  DEVICE_FILE_NAME,
  type DeviceId,
  readOtherDevicePlaces,
  watchDevices,
} from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import {
  mainDevicesFolder,
  mainStoreFolders,
} from "@/electron-main/lib/main-place";
import { movedTo, type PathMove } from "@instrument-org/workspace/launch";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { waitingBatches } from "@/electron-main/lib/waiting-batches";
import { whenStartSettled } from "@/electron-main/lib/workspace-run";
import { BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isEqual } from "radashi";

import { logger } from "../lib/electron-logger";
import {
  forgetBookmarkMoves,
  notedBookmarkMoves,
  type NotedMoves,
  noteBookmarkMoves,
} from "./bookmark-moves";
import { createBookmarkStore } from "./bookmark-store";

/** How long until bookmarks that could not be opened, or written where a folder went, are tried again. */
const RETRY_MS = 60_000;

let store: null | ReturnType<typeof createBookmarkStore> = null;

/** The synced store `store` is over, which says whether it has read what the other computers wrote. */
let syncedStore: null | SyncedStore = null;

/** The read of the workspace's bookmarks under way, which a change waits for. */
let opening: Promise<void> | undefined;
let isReading = false;

/** The windows' batches sent before the bookmarks were open, kept until applied. */
const WAITING = waitingBatches<BookmarkOp>(() =>
  path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.waitingOps,
    "bookmarks",
  ),
);

/**
 * Whether the kept batches are being read to apply, after which a batch is
 * no longer kept: one written to the file after the read would be deleted
 * with it unapplied. It waits for the read of the bookmarks instead.
 */
let isTakingWaiting = false;

/** Main's own readers of every change (`watchBookmarks`). */
const mainListeners = new Set<Parameters<typeof watchBookmarks>[0]>();

/** The number of main's own last batch, which it sends as a window does. */
let mainSeq = 0;

/**
 * Where this computer and the workspace's others keep their home folder and
 * the workspace, which a bookmark to a file another computer kept is read
 * through. `areAllKnown` is false while another's `device.json` is not here yet
 * or can't be read.
 */
let places: {
  areAllKnown: boolean;
  here: ComputerPlaces;
  others: ComputerPlaces[];
} = { areAllKnown: true, here: {}, others: [] };

/**
 * The bookmarks as this computer opens them: one to a file another computer
 * kept is at the address of the same file here (`addressOnThisComputer`),
 * so it opens, and the star shows on that file. What is stored stays as the
 * computer that kept it wrote it.
 */
function onThisComputer(snapshot: BookmarksSnapshot): BookmarksSnapshot {
  return places.others.length === 0
    ? snapshot
    : {
        ...snapshot,
        bookmarks: snapshot.bookmarks.map((bookmark) => {
          const url = addressOnThisComputer(bookmark.url, places);
          return url === bookmark.url ? bookmark : { ...bookmark, url };
        }),
      };
}

/**
 * Reads the other computers' places again. When they changed, as when a
 * computer new to the workspace kept bookmarks, tells the windows again and
 * follows what moved in a place not known before.
 */
async function readPlaces(device: DeviceId, rootDir: string): Promise<void> {
  const known = [
    ...(
      await readOtherDevicePlaces({
        device,
        devicesDir: mainDevicesFolder().devicesDir,
      })
    ).values(),
  ];
  const others = known.filter((each) => each !== undefined);
  const read = {
    areAllKnown: others.length === known.length,
    here: { home: os.homedir(), workspace: rootDir },
    others,
  };
  if (!isEqual(read, places)) {
    places = read;
    if (store) {
      tellWindows(store.snapshot());
      void followNotedMoves();
    }
  }
}

/** What a window loading before the workspace opens reads. */
const NO_BOOKMARKS: BookmarksSnapshot = {
  acks: {},
  bookmarks: [],
  folders: [],
  loading: true,
};

/**
 * Answers the windows about the bookmarks: all of them, synchronously, for a
 * preload that is loading; and each batch of ops a window sends, answered
 * once it is on disk. Every change, whichever window or device made it,
 * reaches every window. Registered before any window exists; until the
 * workspace opens (`openBookmarks`) there are none.
 */
export function serveBookmarks(): void {
  ipcMain.on(BOOKMARKS_CHANNEL.load, (event) => {
    event.returnValue = store ? onThisComputer(store.snapshot()) : NO_BOOKMARKS;
  });
  ipcMain.handle(BOOKMARKS_CHANNEL.apply, async (_event, batch: unknown) => {
    if (!isOpBatch<BookmarkOp>(batch)) {
      throw new Error("Not a batch of bookmark changes");
    }
    // A window opens before the bookmarks are read, and while the
    // workspace starts, before they are opened: one changed that soon is
    // kept in the machine folder and applied once they are, since a quit
    // during the launch's upgrades ends the app with them never opened.
    const isHeld = store === null && !isTakingWaiting && WAITING.hold(batch);
    await whenStartSettled();
    await opening;
    if (!store) {
      // A held batch stays kept for the next launch that opens them, as
      // after a quit during the upgrades; refusing it would have the
      // window drop a change that launch then brings back.
      if (isHeld) {
        return;
      }
      throw new Error("The bookmarks were changed before the workspace opened");
    }
    if (!isHeld) {
      await store.apply(batch);
    }
  });
}

/**
 * Opens the workspace's bookmarks, once it has a folder: at launch, or once
 * setup's first step places it.
 */
export function openBookmarks(device: DeviceId): Promise<void> {
  // Opened once: a start of the workspace asked for again finds them open or
  // being read.
  if (store || isReading) {
    return opening ?? Promise.resolve();
  }
  isReading = true;
  opening = (async () => {
    try {
      await open(device);
    } catch (error) {
      // This device's own file could not be read. The windows have no
      // bookmarks and take no change to them until it can.
      logger.error("Bookmarks: could not open them, and will try again", error);
      setTimeout(() => void openBookmarks(device), RETRY_MS).unref();
    } finally {
      isReading = false;
    }
  })();
  return opening;
}

async function open(device: DeviceId): Promise<void> {
  const rootDir = getWorkspaceFolder();
  const synced = await openSyncedStore({
    ...mainStoreFolders("bookmarks"),
    device,
    domain: "bookmarks",
    onError: (error) => {
      logger.warn("Bookmarks: could not read another device's changes", error);
    },
  });
  await readPlaces(device, rootDir).catch((error: unknown) => {
    logger.warn(
      "Bookmarks: could not read the other computers' folders",
      error,
    );
  });
  const opened = createBookmarkStore({
    onChange: (snapshot) => {
      tellWindows(snapshot);
      // A computer new to the workspace may be what changed them.
      void readPlaces(device, rootDir).catch(() => undefined);
    },
    store: synced,
  });
  isTakingWaiting = true;
  const waiting = await readWaiting(opened).catch((error: unknown) => {
    logger.error("Bookmarks: could not read the kept changes", error);
  });
  store = opened;
  syncedStore = synced;
  // A window that loaded before the workspace opened read none.
  tellWindows(opened.snapshot());
  if (waiting !== undefined) {
    // Queued before any batch sent from now on, which the store applies after.
    // As one change: a bookmark then has all of its ops or none, where one
    // left with some would read as changed since the rest came.
    await opened.apply(...waiting.batches).then(
      () => {
        WAITING.remove(waiting.files);
      },
      (error: unknown) => {
        logger.error("Bookmarks: could not apply the kept changes", error);
      },
    );
  }
  // A computer whose folder moved says so in its `device.json`, which can
  // arrive after the bookmarks it wrote where the folder went.
  watchDevices({
    devicesDir: mainDevicesFolder().devicesDir,
    isOurs: (name) => name === DEVICE_FILE_NAME,
    onChange: () => void readPlaces(device, rootDir).catch(() => undefined),
    onError: (error) => {
      logger.warn("Bookmarks: could not watch the other computers", error);
    },
    persistent: false,
    platform: process.platform,
  });
  void followNotedMoves();
}

/**
 * The batches windows sent before the bookmarks were open, this launch's and
 * those an earlier launch quit before applying, in the order they came, to
 * apply and then delete. Each is applied as the window sent it, so its acks
 * reach a window of this launch that is waiting on one. An op on a bookmark
 * or folder changed since the batch came, on another device or by a build
 * that reads no such file, is passed over, as the newer change wins, and so
 * is a folder's removal where anything in it changed since, which also makes
 * a batch applied twice change nothing the second time.
 */
async function readWaiting(
  opened: ReturnType<typeof createBookmarkStore>,
): Promise<{ batches: BookmarkOpBatch[]; files: string[] }> {
  const { files, held } = await WAITING.read();
  const found = opened.snapshot();
  return {
    batches: held.map(({ at, batch }) => ({
      ...batch,
      ops: batch.ops.filter((op) =>
        [bookmarkOpTarget(op), ...goneWith(op, found)].every(
          (id) => (opened.changedAt(id) ?? 0) <= at,
        ),
      ),
    })),
    files,
  };
}

/** What of `bookmarks` a removal takes away, a folder's with everything in it; nothing for any other op. */
function goneWith(op: BookmarkOp, bookmarks: Bookmarks): string[] {
  if (op.type !== "remove") {
    return [];
  }
  const left = applyBookmarkOps(bookmarks, [op]);
  const kept = new Set(
    [...left.bookmarks, ...left.folders].map(({ id }) => id),
  );
  return [...bookmarks.bookmarks, ...bookmarks.folders].flatMap(({ id }) =>
    kept.has(id) ? [] : [id],
  );
}

function bookmarkOpTarget(op: BookmarkOp): string {
  switch (op.type) {
    case "add": {
      return op.bookmark.id;
    }
    case "addFolder": {
      return op.folder.id;
    }
    case "move":
    case "remove":
    case "rename":
    case "setUrl": {
      return op.id;
    }
  }
}

/** The write of the bookmarks where moved folders went, one after another. */
let following: Promise<void> = Promise.resolve();

/**
 * Writes the bookmarks to files and folders in `from` where they are now that
 * the app renamed or moved it to `to`, once they are open and up to date with
 * the other computers'. Answers once written, or put off to be tried again.
 */
export function moveBookmarks(move: PathMove): Promise<void> {
  noteBookmarkMoves(workspaceMachineDir(), [move], { madeAt: Date.now() });
  return followNotedMoves();
}

function followNotedMoves(): Promise<void> {
  following = following.then(async () => {
    try {
      await followMovesNow();
    } catch (error) {
      logger.warn(
        "Bookmarks: could not write where a folder went, and will try again",
        error,
      );
      setTimeout(() => void followNotedMoves(), RETRY_MS).unref();
    }
  });
  return following;
}

async function followMovesNow(): Promise<void> {
  const machineDir = workspaceMachineDir();
  const noted = notedBookmarkMoves(machineDir);
  if (noted.length === 0 || !store || !syncedStore) {
    return;
  }
  // A bookmark is written whole, so over an older one than another computer
  // wrote it would take back what was changed there.
  await syncedStore.caughtUp();
  const { changedAt } = store;
  let waiting = -1;
  await store.applyMade(({ bookmarks }) => {
    const ops = bookmarks.flatMap(({ id, url }): BookmarkOp[] => {
      const moved = addressAfterMove(url, (hostPath) =>
        pathAfterNoted(hostPath, noted, changedAt(id)),
      );
      return moved === url ? [] : [{ id, type: "setUrl", url: moved }];
    });
    // Asked of the places the addresses above were read through.
    waiting = noted.findIndex((each) =>
      bookmarks.some(({ url }) => isPlaceUnknown(url, each)),
    );
    return ops.length > 0 ? batchFromMain(ops) : undefined;
  });
  forgetBookmarkMoves(machineDir, waiting === -1 ? noted.length : waiting);
}

/**
 * Where a path in a bookmark last changed at `changedAt` is after the noted
 * moves, each followed in turn, so a name given to something else since
 * takes no bookmark with it. One kept after a rename, with something by the
 * old name there, names that.
 */
function pathAfterNoted(
  hostPath: string,
  noted: readonly NotedMoves[],
  changedAt = 0,
): string {
  let at = hostPath;
  for (const { madeAt, moves } of noted) {
    if (madeAt === undefined) {
      at = movedTo(at, moves);
    } else if (changedAt <= madeAt || !fs.existsSync(at)) {
      at = moves.reduce(pathAfterMove, at);
    }
  }
  return at;
}

/**
 * Whether a bookmark may name something `noted` moved in the Instrument
 * folder of a computer whose place for it is not known yet: a path to
 * nothing on this computer, with what moved in it. The note waits for that computer's `device.json`.
 */
function isPlaceUnknown(url: string, { madeAt, moves }: NotedMoves): boolean {
  const { workspace } = places.here;
  const hostPath = hostPathOfFileUrl(url);
  if (
    places.areAllKnown ||
    madeAt === undefined ||
    workspace === undefined ||
    hostPath === undefined ||
    isInside(hostPath, workspace) ||
    addressOnThisComputer(url, places) !== url ||
    fs.existsSync(hostPath)
  ) {
    return false;
  }
  const spelled = `${hostPath.replaceAll("\\", "/")}/`;
  return moves.some(({ from }) => {
    const inWorkspace = relativeHostPath(workspace, from);
    return inWorkspace !== null && spelled.includes(`/${inWorkspace}/`);
  });
}

/**
 * A bookmark's stored address where `where` says its file is now. One another
 * computer wrote names the file in that computer's Instrument folder, so it
 * is read as this computer's own first, and written as this computer's once
 * the file moved in the folder both share, which every computer reads through
 * this one's `device.json`. The home folder is no such pair: a file moved in
 * this one's has not moved in the other's.
 */
function addressAfterMove(
  url: string,
  where: (hostPath: string) => string,
): string {
  const moved = movedAddress(url, where);
  if (moved !== url) {
    return moved;
  }
  const here = addressOnThisComputer(url, {
    here: { workspace: places.here.workspace },
    others: places.others.map(({ workspace }) => ({ workspace })),
  });
  const movedHere = movedAddress(here, where);
  return movedHere === here ? url : movedHere;
}

function tellWindows(stored: BookmarksSnapshot) {
  const snapshot = onThisComputer(stored);
  for (const listener of mainListeners) {
    listener(snapshot, (id) => store?.changedAt(id));
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(BOOKMARKS_CHANNEL.changed, snapshot);
    }
  }
}

/**
 * The bookmarks as main reads them for itself, once the workspace's are
 * read, with when each bookmark or folder last changed, in ms.
 */
export async function readBookmarks(): Promise<{
  bookmarks: Bookmarks;
  changedAt: (id: string) => number | undefined;
}> {
  await opening;
  if (!store) {
    throw new Error("Bookmarks are not available yet");
  }
  const { bookmarks, folders } = onThisComputer(store.snapshot());
  return { bookmarks: { bookmarks, folders }, changedAt: store.changedAt };
}

/**
 * Changes the bookmarks from main, as a batch a window sends is applied:
 * written through, then told to every window. Answers once on disk.
 */
export async function applyBookmarkOpsFromMain(
  ops: BookmarkOp[],
): Promise<void> {
  await opening;
  if (!store) {
    throw new Error("Bookmarks are not available yet");
  }
  await applyInMain(store, ops);
}

async function applyInMain(
  opened: NonNullable<typeof store>,
  ops: BookmarkOp[],
): Promise<void> {
  await opened.apply(batchFromMain(ops));
}

function batchFromMain(ops: BookmarkOp[]): BookmarkOpBatch {
  mainSeq += 1;
  return { client: "main", ops, seq: mainSeq };
}

/** Every bookmarked address as this computer opens it; none until the workspace's bookmarks are read. */
export function bookmarkedUrls(): string[] {
  return store
    ? onThisComputer(store.snapshot()).bookmarks.map(({ url }) => url)
    : [];
}

/**
 * Hears every change to the bookmarks, from anywhere, as the windows do,
 * with when each bookmark or folder last changed; returns the stop.
 */
export function watchBookmarks(
  listener: (
    snapshot: BookmarksSnapshot,
    changedAt: (id: string) => number | undefined,
  ) => void,
): () => void {
  mainListeners.add(listener);
  return () => {
    mainListeners.delete(listener);
  };
}
