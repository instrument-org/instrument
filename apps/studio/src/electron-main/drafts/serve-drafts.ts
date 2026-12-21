import { isOpBatch } from "@/shared/op-batch";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
  workspaceWindowDir,
} from "@/electron-main/lib/get-workspace-folder";
import { onPrivateSessionEnd } from "@/electron-main/lib/private-session";
import { isPrivateContents } from "@/electron-main/windows/app-window-ids";
import {
  DRAFTS_CHANNEL,
  type DraftOp,
  type DraftsSnapshot,
  type DraftStageRequest,
  type DraftUnstageRequest,
} from "@/shared/drafts";
import {
  type DeviceId,
  privateDraftsDirIn,
  runningDevicesFolder,
  whenWorkspaceHasPhone,
} from "@instrument-org/workspace/electron";
import { BrowserWindow, ipcMain, shell } from "electron";
import fs from "node:fs";

import { logger } from "../lib/electron-logger";
import { createDraftStore } from "./draft-store";
import { createNewTabDrafts } from "./new-tab-drafts";

/** What a window loading before the workspace opens reads. */
const NO_DRAFTS: DraftsSnapshot = { acks: {}, drafts: [], loading: true };

type DraftStore = ReturnType<typeof createDraftStore>;

let STORE: null | DraftStore = null;

/** This computer's device id, once the workspace's drafts are open. */
let DEVICE_ID: DeviceId | undefined;

/**
 * The private windows' drafts, in the machine folder's `private/drafts/`
 * and never the workspace's: made as a private window first reads them, and
 * deleted with the private session.
 */
let PRIVATE: null | {
  isLoaded: boolean;
  stopWatching: () => void;
  store: DraftStore;
} = null;

/** Which drafts were started in a new tab here, opened with the store. */
let NEW_TAB_DRAFTS: null | ReturnType<typeof createNewTabDrafts> = null;

/** Whether the store's first read of the folder is over, read or failed. */
let isLoaded = false;

/** The store's snapshot, saying so while its first read is under way. */
function shown(snapshot: DraftsSnapshot): DraftsSnapshot {
  return isLoaded ? snapshot : { ...snapshot, loading: true };
}

/** Main's own readers of the drafts, told of each change as the windows are. */
const listeners = new Set<(snapshot: DraftsSnapshot) => void>();

/** The batches main sends as a writer of its own, numbered as a window's are. */
const MAIN_CLIENT = "main";
let mainSeq = 0;

function getStore() {
  if (!STORE) {
    throw new Error("The drafts were changed before the workspace opened");
  }
  return STORE;
}

/**
 * Opens the drafts in the workspace's `.instrument/drafts/` and watches them, once the
 * workspace has a folder: at launch, or once setup's first step places it.
 */
export function openDrafts(deviceId: DeviceId) {
  if (STORE) {
    return;
  }
  DEVICE_ID = deviceId;
  STORE = createDraftStore({
    deviceId,
    moveToTrash: (target) => shell.trashItem(target),
    onChange: (snapshot) => {
      tell(shown(snapshot));
    },
    rootDir: getWorkspaceFolder(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const store = STORE;
  const newTabDrafts = createNewTabDrafts({ windowDir: workspaceWindowDir() });
  NEW_TAB_DRAFTS = newTabDrafts;
  // A window that loaded before the drafts were read has none, and waits
  // for this. A read that failed is over too: there is nothing more to wait for.
  void store
    .load()
    .then(() => {
      // Off the launch: nothing waits for what closed tabs left.
      store
        .discard(newTabDrafts.lost(store.snapshot().drafts))
        .catch(couldNotRead);
    })
    .catch(couldNotRead)
    .finally(() => {
      isLoaded = true;
      tell(store.snapshot());
    });
  store.watch(
    () => {
      store.reconcile().catch(couldNotRead);
    },
    {
      hasPhone: (signal) =>
        whenWorkspaceHasPhone({
          devicesDir: runningDevicesFolder().devicesDir,
          signal,
        }),
    },
  );
}

function couldNotRead(error: unknown) {
  logger.error("Could not read the drafts folder", error);
}

/**
 * The private windows' drafts, opened if they are not: none before the
 * workspace's own are open. Nothing in them is kept, so a file taken out of
 * one is deleted rather than moved to the Trash.
 */
function privateDrafts(): DraftStore | undefined {
  if (PRIVATE) {
    return PRIVATE.store;
  }
  if (DEVICE_ID === undefined) {
    return undefined;
  }
  const store = createDraftStore({
    deviceId: DEVICE_ID,
    draftsDir: privateDraftsDirIn(workspaceMachineDir()),
    moveToTrash: (target) =>
      fs.promises.rm(target, { force: true, recursive: true }),
    onChange: (snapshot) => {
      tellPrivateWindows(PRIVATE?.isLoaded ? snapshot : loading(snapshot));
    },
    rootDir: getWorkspaceFolder(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const opened = {
    isLoaded: false,
    stopWatching: store.watch(() => {
      store.reconcile().catch(couldNotRead);
    }),
    store,
  };
  PRIVATE = opened;
  void store
    .load()
    .catch(couldNotRead)
    .finally(() => {
      opened.isLoaded = true;
      tellPrivateWindows(store.snapshot());
    });
  return store;
}

function loading(snapshot: DraftsSnapshot): DraftsSnapshot {
  return { ...snapshot, loading: true };
}

/** The private drafts' snapshot, as a private window loading reads it. */
function privateSnapshot(): DraftsSnapshot {
  const store = privateDrafts();
  if (!store || !PRIVATE) {
    return NO_DRAFTS;
  }
  return PRIVATE.isLoaded ? store.snapshot() : loading(store.snapshot());
}

/** Closes the private drafts and deletes their folder, as the private session ends. */
async function closePrivateDrafts(): Promise<void> {
  const closing = PRIVATE;
  PRIVATE = null;
  closing?.stopWatching();
  await fs.promises.rm(privateDraftsDirIn(workspaceMachineDir()), {
    force: true,
    recursive: true,
  });
}

/** Whether a draft is one of the private windows'. */
function isPrivateDraft(id: string): boolean {
  return (
    PRIVATE?.store.snapshot().drafts.some((draft) => draft.id === id) ?? false
  );
}

/** The store a draft is in: the private windows' or the workspace's. */
function storeOfDraft(id: string): DraftStore {
  return (isPrivateDraft(id) ? PRIVATE?.store : undefined) ?? getStore();
}

/** The store a window's drafts are in: the private windows' for a private one. */
function storeOfWindow(webContentsId: number): DraftStore {
  if (!isPrivateContents(webContentsId)) {
    return getStore();
  }
  const store = privateDrafts();
  if (!store) {
    throw new Error("The drafts were changed before the workspace opened");
  }
  return store;
}

/**
 * Hears the drafts as they are now and at each change, until the answer is
 * called: what main's own work on the drafts reads, as a window does.
 */
export function watchDrafts(
  listener: (snapshot: DraftsSnapshot) => void,
): () => void {
  listeners.add(listener);
  if (STORE) {
    listener(shown(STORE.snapshot()));
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Changes the drafts from main, as a window's batch of ops would: an op on a
 * private window's draft in the private drafts, the rest in the workspace's.
 */
export function applyDraftOpsInMain(ops: DraftOp[]): void {
  const isPrivate = (op: DraftOp) =>
    isPrivateDraft(op.type === "create" ? op.draft.id : op.id);
  const privateOps = ops.filter((op) => isPrivate(op));
  const workspaceOps = ops.filter((op) => !isPrivate(op));
  if (privateOps.length > 0 && PRIVATE) {
    mainSeq += 1;
    PRIVATE.store.apply({ client: MAIN_CLIENT, ops: privateOps, seq: mainSeq });
  }
  if (workspaceOps.length > 0) {
    mainSeq += 1;
    getStore().apply({ client: MAIN_CLIENT, ops: workspaceOps, seq: mainSeq });
  }
}

/**
 * Leaves for good the drafts named in closed tabs the person cleared from
 * their history: clearing what can be reopened is not throwing a draft away.
 */
export function keepDraftsNamedIn(value: unknown): void {
  NEW_TAB_DRAFTS?.keepNamedIn(value);
}

function tell(snapshot: DraftsSnapshot) {
  tellWindows(snapshot);
  for (const listener of listeners) {
    listener(snapshot);
  }
}

/** Tells every window but the private ones, which have drafts of their own. */
function tellWindows(snapshot: DraftsSnapshot) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !isPrivateContents(window.webContents.id)) {
      window.webContents.send(DRAFTS_CHANNEL.changed, snapshot);
    }
  }
}

function tellPrivateWindows(snapshot: DraftsSnapshot) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && isPrivateContents(window.webContents.id)) {
      window.webContents.send(DRAFTS_CHANNEL.changed, snapshot);
    }
  }
}

/**
 * Moves files main wrote (the Photos picker's copies) into a draft's own
 * folder, where they go with its message; answers where each went.
 */
export function stageFilesIntoDraft(
  draftId: string,
  files: readonly string[],
): Promise<{ path: string; size: number }[]> {
  return storeOfDraft(draftId).stageFiles(draftId, files);
}

/**
 * Writes bytes main has (a guide's files) into a draft's own folder, where
 * they go with its message, as a paste into its box is written. The folder
 * is read as soon as they are written, ahead of its watch, so the file
 * shows in the draft with the words it came with.
 */
export async function stageIntoDraft(
  request: DraftStageRequest,
): Promise<{ path: string; size: number }> {
  const store = storeOfDraft(request.draftId);
  const written = await store.stage(request);
  await store.reconcile().catch(couldNotRead);
  return written;
}

/**
 * Takes back a file main wrote into a draft's folder (a guide's file),
 * where it is still as written; answers whether it went.
 */
export function unstageFromDraft(
  request: DraftUnstageRequest,
): Promise<boolean> {
  return storeOfDraft(request.draftId).unstage(request);
}

/**
 * Answers the windows about the drafts: all of them, synchronously, for a
 * preload that is loading; each batch of ops a window sends, answered once it
 * is on disk; bytes pasted into a draft; and a file taken out of one. Every
 * change, whichever window or file manager made it, reaches every window.
 * A private window reads and changes the private drafts alone, and only
 * private windows hear of them. Registered before any window exists; until
 * the workspace opens (`openDrafts`) there are none.
 */
export function serveDrafts() {
  ipcMain.on(DRAFTS_CHANNEL.load, (event) => {
    if (isPrivateContents(event.sender.id)) {
      event.returnValue = privateSnapshot();
      return;
    }
    event.returnValue = STORE ? shown(STORE.snapshot()) : NO_DRAFTS;
  });
  ipcMain.handle(DRAFTS_CHANNEL.apply, (event, batch: unknown) => {
    if (!isOpBatch<DraftOp>(batch)) {
      throw new Error("Not a batch of draft changes");
    }
    const store = storeOfWindow(event.sender.id);
    store.apply(batch);
    // A private window's new tabs are never reopened, so their drafts are
    // not remembered for that.
    if (store === STORE) {
      NEW_TAB_DRAFTS?.applied(batch, store.snapshot().drafts);
    }
  });
  ipcMain.handle(DRAFTS_CHANNEL.stage, (event, request: unknown) => {
    return storeOfWindow(event.sender.id).stage(request);
  });
  ipcMain.handle(DRAFTS_CHANNEL.trash, (event, request: unknown) =>
    storeOfWindow(event.sender.id).trash(request),
  );
  onPrivateSessionEnd(closePrivateDrafts);
}
