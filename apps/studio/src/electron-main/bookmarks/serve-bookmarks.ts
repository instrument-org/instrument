import { isOpBatch } from "@/shared/op-batch";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "@/electron-main/lib/get-workspace-folder";
import {
  BOOKMARKS_CHANNEL,
  type BookmarkOp,
  type BookmarkOpBatch,
  type Bookmarks,
  type BookmarksSnapshot,
} from "@/shared/bookmarks";
import {
  addressOnThisComputer,
  type ComputerPlaces,
  type DeviceId,
  openSyncedStore,
  readOtherDevicePlaces,
} from "@instrument-org/workspace/electron";
import {
  mainDevicesFolder,
  mainStoreFolders,
} from "@/electron-main/lib/main-place";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { waitingBatches } from "@/electron-main/lib/waiting-batches";
import { whenStartSettled } from "@/electron-main/lib/workspace-run";
import { BrowserWindow, ipcMain } from "electron";
import os from "node:os";
import path from "node:path";
import { isEqual } from "radashi";

import { logger } from "../lib/electron-logger";
import { createBookmarkStore, importBookmarksFile } from "./bookmark-store";

/** How long until bookmarks that could not be opened are tried again. */
const RETRY_MS = 60_000;

let store: null | ReturnType<typeof createBookmarkStore> = null;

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
 * through.
 */
let places: { here: ComputerPlaces; others: ComputerPlaces[] } = {
  here: {},
  others: [],
};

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
 * Reads the other computers' places again, and tells the windows again when
 * they changed, as when a computer new to the workspace kept bookmarks.
 */
async function readPlaces(device: DeviceId, rootDir: string): Promise<void> {
  const others = [
    ...(
      await readOtherDevicePlaces({
        device,
        devicesDir: mainDevicesFolder().devicesDir,
      })
    ).values(),
  ];
  const read = { here: { home: os.homedir(), workspace: rootDir }, others };
  if (!isEqual(read, places)) {
    places = read;
    if (store) {
      tellWindows(store.snapshot());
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
 * setup's first step places it. A `bookmarks.json` an earlier build left is
 * taken in first.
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
  const layout = workspaceLayout(rootDir);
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
  try {
    const imported = await importBookmarksFile(
      path.join(layout.dataDir, "bookmarks.json"),
      synced,
    );
    if (imported !== undefined) {
      logger.info(
        `Bookmarks: took in ${imported.toString()} from bookmarks.json`,
      );
    }
  } catch (error) {
    logger.error("Bookmarks: could not take in bookmarks.json", error);
  }
  isTakingWaiting = true;
  const waiting = await readWaiting(opened).catch((error: unknown) => {
    logger.error("Bookmarks: could not read the kept changes", error);
  });
  store = opened;
  // A window that loaded before the workspace opened read none.
  tellWindows(opened.snapshot());
  if (waiting !== undefined) {
    // Queued before any batch sent from now on, which the store applies after.
    await Promise.all(waiting.batches.map((batch) => opened.apply(batch))).then(
      () => {
        WAITING.remove(waiting.files);
      },
      (error: unknown) => {
        logger.error("Bookmarks: could not apply the kept changes", error);
      },
    );
  }
}

/**
 * The batches windows sent before the bookmarks were open, this launch's and
 * those an earlier launch quit before applying, in the order they came, to
 * apply and then delete. Each is applied as the window sent it, so its acks
 * reach a window of this launch that is waiting on one. An op on a bookmark
 * or folder changed since the batch came, on another device or by a build
 * that reads no such file, is passed over, as the newer change wins, which also makes
 * a batch applied twice change nothing the second time.
 */
async function readWaiting(
  opened: ReturnType<typeof createBookmarkStore>,
): Promise<{ batches: BookmarkOpBatch[]; files: string[] }> {
  const { files, held } = await WAITING.read();
  return {
    batches: held.map(({ at, batch }) => ({
      ...batch,
      ops: batch.ops.filter(
        (op) => (opened.changedAt(bookmarkOpTarget(op)) ?? 0) <= at,
      ),
    })),
    files,
  };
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
  mainSeq += 1;
  await store.apply({ client: "main", ops, seq: mainSeq });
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
