import { isOpBatch } from "@/shared/op-batch";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
  workspaceWindowDir,
} from "@/electron-main/lib/get-workspace-folder";
import {
  type Draft,
  DRAFTS_CHANNEL,
  type DraftOp,
  type DraftsSnapshot,
  type DraftStageRequest,
  type DraftUnstageRequest,
  claimTook,
  draftUpdateOf,
  isOnItsWay,
} from "@/shared/drafts";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import {
  type DeviceId,
  whenWorkspaceHasPhone,
} from "@instrument-org/workspace/device";
import { mainDevicesFolder } from "@/electron-main/lib/main-place";
import {
  type HeldBatch,
  waitingBatches,
} from "@/electron-main/lib/waiting-batches";
import { whenStartSettled } from "@/electron-main/lib/workspace-run";
import { isInside } from "@/shared/window/host-path";
import { app, BrowserWindow, ipcMain, type WebContents } from "electron";
import path from "node:path";

import { logger } from "../lib/electron-logger";
import { trashAndLocate } from "../lib/trash-journaled";
import { createDraftStore } from "./draft-store";
import { createNewTabDrafts } from "./new-tab-drafts";
import { isReadRefused, temporaryFiles } from "./staged-file";

/** What a window loading before the workspace opens reads. */
const NO_DRAFTS: DraftsSnapshot = { acks: {}, drafts: [], loading: true };

let STORE: null | ReturnType<typeof createDraftStore> = null;

/** Which drafts were started in a new tab here, opened with the store. */
let NEW_TAB_DRAFTS: null | ReturnType<typeof createNewTabDrafts> = null;

/** Whether the store's first read of the folder is over, read or failed. */
let isLoaded = false;

/** The store's snapshot, saying so while its first read is under way. */
function shown(snapshot: DraftsSnapshot): DraftsSnapshot {
  return isLoaded ? snapshot : { ...snapshot, loading: true };
}

/** What the boxes that write into no draft are given. */
const TEMPORARY = temporaryFiles(() =>
  path.join(app.getPath("userData"), "temporary-attachments"),
);

/** Main's own readers of the drafts, told of each change as the windows are. */
const listeners = new Set<(snapshot: DraftsSnapshot) => void>();

/**
 * The windows' batches sent before the drafts were open, and the drafts a
 * quit could not save (`saveUnsavedDrafts`), kept until applied.
 */
const WAITING = waitingBatches<DraftOp>(() =>
  path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.waitingOps,
    "drafts",
  ),
);

/**
 * Settles once the kept batches are applied as the drafts open
 * (`applyWaiting`), and fails where they could not be, which leaves them kept
 * for the next launch.
 */
let settleWaiting: { done: () => void; fail: (cause: unknown) => void } = {
  done: () => undefined,
  fail: () => undefined,
};
const waitingApplied = new Promise<void>((resolve, reject) => {
  settleWaiting = {
    done: resolve,
    fail: (cause) => {
      reject(new Error("The drafts' kept changes were not applied", { cause }));
    },
  };
});
// A launch with no batch waiting on it has no one to hear it fail.
waitingApplied.catch(() => undefined);

/**
 * The kept batches' files once applied, with the ids of the drafts they
 * changed, for as long as one of those could not be written: the files have
 * the only copy of it on disk.
 */
let applied: undefined | { files: string[]; ids: ReadonlySet<string> };

/** Deletes the applied batches' files once each draft they changed is saved, or in its chat. */
function dropApplied(store: ReturnType<typeof createDraftStore>) {
  if (
    applied &&
    !notSavedBy(store).some((draft) => applied?.ids.has(draft.id))
  ) {
    WAITING.remove(applied.files);
    applied = undefined;
  }
}

/** The drafts that could not be written yet, but for one whose message is in its chat. */
function notSavedBy(store: ReturnType<typeof createDraftStore>): Draft[] {
  return store.unsaved().filter(({ send }) => send?.stage !== "sent");
}

/** The window each draft was claimed from to be sent, as its web contents' id, by the draft's id. */
const claimedFrom = new Map<string, number>();
/** The windows heard as they close. */
const followedWindows = new WeakSet<WebContents>();
/** Told the drafts a window was sending as it went (`openDrafts`). */
let tellClaimsLeft: ((draftIds: string[]) => void) | undefined;

/** Notes the drafts a window's batch claimed, once it is applied. */
function noteClaims(sender: WebContents, ops: readonly DraftOp[]) {
  const { drafts } = getStore().snapshot();
  for (const op of ops) {
    if (
      op.type === "claim" &&
      claimTook(
        drafts.find((draft) => draft.id === op.id),
        op,
      )
    ) {
      claimedFrom.set(op.id, sender.id);
      if (!followedWindows.has(sender)) {
        followedWindows.add(sender);
        const { id } = sender;
        sender.once("destroyed", () => {
          claimsLeftBy(id);
        });
      }
    }
  }
}

/** Tells of what a window was sending, as its page goes. */
function claimsLeftBy(windowId: number) {
  const claimed = [...claimedFrom].flatMap(([draftId, from]) =>
    from === windowId ? [draftId] : [],
  );
  for (const draftId of claimed) {
    claimedFrom.delete(draftId);
  }
  const left = (STORE?.snapshot().drafts ?? []).flatMap((draft) =>
    draft.send?.stage === "sending" && claimed.includes(draft.id)
      ? [draft.id]
      : [],
  );
  if (left.length > 0) {
    tellClaimsLeft?.(left);
  }
}

/** The batches main sends as a writer of its own, numbered as a window's are. */
const MAIN_CLIENT = "main";
let mainSeq = 0;

function getStore() {
  if (!STORE) {
    throw new Error("The drafts were changed before the workspace opened");
  }
  return STORE;
}

/** Whether a draft could not be written yet, so that only the app's memory has it. */
export function hasUnsavedDrafts(): boolean {
  return STORE?.hasUnsaved() ?? false;
}

/** The writer named on the batch of drafts a quit could not save. */
const QUIT_CLIENT = "quit";
/** What this quit last kept for the next launch, as written. */
let keptAtQuit = "[]";

/**
 * Writes the drafts that could not be written yet, as the app quits. One
 * that still can't be (its disk unplugged, or full) is kept whole in the
 * machine folder for the next launch to put back (`opsOfLeftDraft`), but for
 * one whose message is in its chat. Asked again as the quit goes on, it
 * keeps them all again where any changed, and the next launch reads only the
 * last it kept: a draft written on, sent, thrown away or saved in between is
 * as the quit left it. What it keeps takes the place of an earlier quit's
 * that this launch could not save either (`applied`).
 */
export function saveUnsavedDrafts() {
  if (!STORE) {
    return;
  }
  STORE.saveUnsaved();
  dropApplied(STORE);
  const ops = notSavedBy(STORE).map(
    (draft): DraftOp => ({ draft: leftDraftOf(draft), type: "create" }),
  );
  const written = JSON.stringify(ops);
  if (written === keptAtQuit) {
    return;
  }
  const batch = { client: QUIT_CLIENT, ops, seq: 1 };
  if (
    !(applied ? WAITING.replace(applied.files, batch) : WAITING.hold(batch))
  ) {
    logger.error(
      `Could not keep ${ops.length.toString()} unsaved draft(s) for the next launch`,
    );
    return;
  }
  keptAtQuit = written;
  applied = undefined;
}

/**
 * A draft as the next launch gets it: the person's again, as a send the quit
 * cut short wrote no message it can count on, and without what is in its
 * folder, which the folder itself says, or was being copied there, which the
 * quit ended.
 */
function leftDraftOf({
  attached = [],
  copying: _copying,
  folder,
  inFolder: _inFolder,
  send: _send,
  ...draft
}: Draft): Draft {
  const elsewhere = attached.filter(
    (item) => folder === undefined || !isInside(item.path, folder),
  );
  return {
    ...draft,
    ...(elsewhere.length > 0 && { attached: elsewhere }),
  };
}

/**
 * What puts back a draft an earlier launch's quit could not save (`left`),
 * where its folder still has it (`found`). One that changed since, on
 * another computer or here in a build that keeps none, stays as it is, as
 * does one being sent, and the words left become a draft beside it, under an
 * id that is the same however often they are put back.
 */
function opsOfLeftDraft(left: Draft, found: Draft): DraftOp[] {
  if (found.updatedAt > left.updatedAt || isOnItsWay(found)) {
    return found.words === left.words
      ? []
      : [
          {
            draft: { ...left, id: `${left.id}-${left.updatedAt.toString()}` },
            type: "create",
          },
        ];
  }
  const attached = [...(found.inFolder ?? []), ...(left.attached ?? [])];
  const update = draftUpdateOf(
    found,
    { ...left, ...(attached.length > 0 && { attached }) },
    left.updatedAt,
  );
  return update ? [update] : [];
}

/**
 * Opens the drafts in the workspace's `.instrument/drafts/` and watches them, once the
 * workspace has a folder: at launch, or once setup's first step places it.
 */
export function openDrafts(
  deviceId: DeviceId,
  {
    onClaimsLeft,
    onDiskFull,
  }: {
    /**
     * Called with the drafts a window claimed whose messages are not written,
     * by id, once that window has closed or its page has loaded again: what
     * was to write them is gone.
     */
    onClaimsLeft?: (draftIds: string[]) => void;
    onDiskFull: () => void;
  },
) {
  if (STORE) {
    return;
  }
  STORE = createDraftStore({
    deviceId,
    moveToTrash: async (target, { mayPrompt }) => {
      await trashAndLocate(target, { mayPrompt });
    },
    onChange: (snapshot) => {
      tell(shown(snapshot));
      if (STORE) {
        dropApplied(STORE);
      }
    },
    onDiskFull,
    rootDir: getWorkspaceFolder(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  tellClaimsLeft = onClaimsLeft;
  const store = STORE;
  const newTabDrafts = createNewTabDrafts({ windowDir: workspaceWindowDir() });
  NEW_TAB_DRAFTS = newTabDrafts;
  // A window that loaded before the drafts were read has none, and waits
  // for this. A read that failed is over too: there is nothing more to wait for.
  void store
    .load()
    .then(async () => {
      try {
        await applyWaiting(store, newTabDrafts);
        settleWaiting.done();
      } catch (error) {
        logger.error("Could not apply the drafts' kept changes", error);
        settleWaiting.fail(error);
      }
      // Off the launch: nothing waits for what closed tabs left.
      store
        .discard(newTabDrafts.lost(store.snapshot().drafts))
        .catch(couldNotRead);
    })
    .catch((error: unknown) => {
      couldNotRead(error);
      settleWaiting.fail(error);
    })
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
          devicesDir: mainDevicesFolder().devicesDir,
          signal,
        }),
    },
  );
}

/**
 * Applies the batches windows sent before the drafts were open, this
 * launch's and those an earlier launch quit before applying, and puts back
 * the drafts an earlier launch's quit could not save, as that quit last kept
 * them, in the order they came, then deletes them once every draft they
 * changed is saved (`dropApplied`). Each is applied as the window sent it, so
 * its acks reach a window of this launch that is waiting on one. An op on a
 * draft changed since the batch came (on another device, or by a build that
 * reads no such file) is passed over, as the newer change wins, which also makes a
 * batch applied twice change nothing the second time. An earlier launch's
 * claim is passed over too: the window that sent it wrote no message, so
 * the draft stays the person's.
 */
async function applyWaiting(
  store: ReturnType<typeof createDraftStore>,
  newTabDrafts: ReturnType<typeof createNewTabDrafts>,
): Promise<void> {
  const { files, held } = await WAITING.read();
  const found = store.snapshot().drafts;
  const lastAtQuit = new Map(
    held
      .filter(({ batch }) => batch.client === QUIT_CLIENT)
      .map((each) => [each.file, each]),
  );
  const ids = new Set<string>();
  for (const each of held) {
    if (
      each.batch.client === QUIT_CLIENT &&
      lastAtQuit.get(each.file) !== each
    ) {
      continue;
    }
    const batch = {
      ...each.batch,
      ops: each.batch.ops.flatMap((op) => opsStillToApply(op, each, found)),
    };
    store.apply(batch);
    for (const op of batch.ops) {
      ids.add(draftIdOf(op));
    }
    newTabDrafts.applied(
      // A draft put back was started before, which was followed then.
      each.batch.client === QUIT_CLIENT
        ? { ...batch, ops: batch.ops.filter((op) => op.type !== "create") }
        : batch,
      store.snapshot().drafts,
    );
  }
  applied = { files, ids };
  dropApplied(store);
}

/** The draft an op is on. */
function draftIdOf(op: DraftOp): string {
  return op.type === "create" ? op.draft.id : op.id;
}

function opsStillToApply(
  op: DraftOp,
  { at, batch, isEarlier }: HeldBatch<DraftOp>,
  found: readonly Draft[],
): DraftOp[] {
  if (isEarlier && op.type === "claim") {
    return [];
  }
  const id = draftIdOf(op);
  const draft = found.find((each) => each.id === id);
  if (draft === undefined) {
    return [op];
  }
  if (batch.client === QUIT_CLIENT && op.type === "create") {
    return opsOfLeftDraft(op.draft, draft);
  }
  return draft.updatedAt <= at ? [op] : [];
}

function couldNotRead(error: unknown) {
  logger.error("Could not read the drafts folder", error);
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

/** When the last copy into a draft's folder was whole, or now while one is made (the store's own). */
export function lastDraftCopyAt(draftId: string): number | undefined {
  return STORE?.lastCopyAt(draftId);
}

/** Changes the drafts from main, as a window's batch of ops would. */
export function applyDraftOpsInMain(ops: DraftOp[]): void {
  mainSeq += 1;
  getStore().apply({ client: MAIN_CLIENT, ops, seq: mainSeq });
}

/**
 * Puts each file and folder that goes with a draft where `where` says it is
 * now, once what else changed in the drafts' folder has been read. The
 * drafts stay as new as they were.
 */
export async function moveDraftPaths(
  where: (hostPath: string) => string,
): Promise<void> {
  const store = getStore();
  await store.reconcile();
  const ops = store
    .snapshot()
    .drafts.flatMap(
      (draft) => draftUpdateOf(draft, draftAfterMove(draft, where), null) ?? [],
    );
  if (ops.length > 0) {
    applyDraftOpsInMain(ops);
  }
}

function draftAfterMove(
  draft: Draft,
  where: (hostPath: string) => string,
): Draft {
  const { asks, attached, context } = draft;
  return {
    ...draft,
    ...(asks && {
      asks: asks.map((ask) => ({ ...ask, path: where(ask.path) })),
    }),
    ...(attached && {
      attached: attached.map((item) => {
        const moved = where(item.path);
        return item.kind === "folder" || moved === item.path
          ? { ...item, path: moved }
          : { ...item, name: path.basename(moved), path: moved };
      }),
    }),
    ...(context && {
      context: context.map((item) =>
        "path" in item ? { ...item, path: where(item.path) } : item,
      ),
    }),
  };
}

/**
 * Leaves for good the drafts named in closed tabs the person cleared from
 * their history: clearing what can be reopened is not throwing a draft away.
 */
export function keepDraftsNamedIn(value: unknown): void {
  NEW_TAB_DRAFTS?.keepNamedIn(value, getStore().snapshot().drafts);
}

function tell(snapshot: DraftsSnapshot) {
  tellWindows(snapshot);
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function tellWindows(snapshot: DraftsSnapshot) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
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
  return getStore().stageFiles(draftId, files);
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
  const store = getStore();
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
  return getStore().unstage(request);
}

/**
 * Answers the windows about the drafts: all of them, synchronously, for a
 * preload that is loading; each batch of ops a window sends, answered once it
 * is on disk; bytes pasted into a draft, or a file copied into it; and a file
 * taken out of one. Every change, whichever window or file manager made it,
 * reaches every window. Registered before any window exists; until the
 * workspace opens (`openDrafts`) there are none.
 */
export function serveDrafts() {
  ipcMain.on(DRAFTS_CHANNEL.load, (event) => {
    claimsLeftBy(event.sender.id);
    event.returnValue = STORE ? shown(STORE.snapshot()) : NO_DRAFTS;
  });
  // A window opens while the workspace starts, and its changes wait until
  // the drafts are open, in the order it sent them, kept in the machine
  // folder meanwhile, since a quit during the launch's upgrades ends the app
  // with the drafts never opened.
  ipcMain.handle(DRAFTS_CHANNEL.apply, async ({ sender }, batch: unknown) => {
    if (!isOpBatch<DraftOp>(batch)) {
      throw new Error("Not a batch of draft changes");
    }
    if (STORE === null && WAITING.hold(batch)) {
      await waitingApplied;
      noteClaims(sender, batch.ops);
      return;
    }
    await whenOpsApply();
    const store = getStore();
    store.apply(batch);
    noteClaims(sender, batch.ops);
    NEW_TAB_DRAFTS?.applied(batch, store.snapshot().drafts);
  });
  void TEMPORARY.clear();
  ipcMain.handle(DRAFTS_CHANNEL.stage, async (_event, request: unknown) => {
    try {
      if (!hasDraft(request)) {
        return await TEMPORARY.stage(request);
      }
      await whenOpsApply();
      return await getStore().stage(request);
    } catch (error) {
      if (isReadRefused(error)) {
        logger.warn("Main could not copy a file into a message", error);
        return null;
      }
      throw error;
    }
  });
  ipcMain.handle(DRAFTS_CHANNEL.trash, async (_event, request: unknown) => {
    await whenOpsApply();
    return getStore().trash(request);
  });
}

/** Whether what a window asks to stage is for a draft. */
function hasDraft(request: unknown): boolean {
  return (
    typeof request === "object" &&
    request !== null &&
    "draftId" in request &&
    request.draftId !== undefined
  );
}

/**
 * Settles once a window's change can be applied: the start settled and,
 * where the drafts opened, the batches held before they did replayed
 * (`applyWaiting`), so a change sent after one of those lands after it.
 * A replay that failed holds nothing back: its batches stay kept for the
 * next launch.
 */
async function whenOpsApply(): Promise<void> {
  await whenStartSettled();
  if (STORE) {
    await waitingApplied.catch(() => undefined);
  }
}
