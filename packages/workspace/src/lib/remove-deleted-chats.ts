import fs from "node:fs";
import path from "node:path";
import ms from "ms";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import {
  copiesStay,
  deletedByDevice,
  deletesIn,
  deletesThatStand,
} from "./chat-deletion";
import { onChatInTurn } from "./chat-turns";
import { chatStopped } from "./delete-chat";
import { chatSeenDeleted, forgetSeenDeleted } from "./deleted-chats-seen";
import { copyDirs, localRecordsLayout } from "./local-records/local-layout";
import { installedRecordsCopier } from "./local-records/held-copies";
import { GOING_MS } from "./local-records/records-copy";
import { recordPurge } from "./purged-chats-store";
import { chatDeletion, recordChanged } from "./record-changes";
import {
  chatSessionIn,
  chatsCopy,
  chatsDir,
  deletedChat,
  deletedChats,
  isChatDeleted,
  isChatLeaving,
  isLeftOut,
  judgeChatAgain,
  purgesOfChat,
  readPurgesAgain,
  resolveChat,
} from "./record-folders";
import { writingChatRecords } from "./records/chat-records";
import { isPurged } from "./records/deletion";
import {
  finishWorkFolders,
  namesIn,
  namesRemoving,
  removeChatFolders,
  type RemovalServices,
} from "./remove-chat-folders";
import { report } from "./reporter";
import { isOffer, isUndoOffered, offerUndo } from "./undo-offers";
import { forgetDeletedRows } from "./workspace-db";
import { workspacePlaces } from "./workspace-places";

/**
 * Removes deleted chats for good, and goes on until it has: tried again
 * after a few seconds, then minutes, then every few minutes while the app
 * runs and at each launch, whatever was in the way (a file held open, a
 * workspace folder that is missing or signed out, an app that quit). Nothing
 * of it is said to the person, for whom the chat is gone; a failure is logged.
 *
 * - The computer a chat was deleted on removes it once its Undo has gone
 *   (`undo-offers.ts`), and at a launch at once. A run of the workspace's
 *   process that follows another in the same launch gives the windows
 *   `OFFERED_AGAIN_MS` first to say which Undos they still show
 *   (`offerAgain`).
 * - Any other computer removes its own copy as soon as the first one's
 *   `purged` entry arrives, and removes the chat itself a day after it first
 *   saw it deleted, by its own clock, for a computer that never comes back.
 */

/** How long after another computer deleted a chat this one removes it, where that one has not. */
const ELSEWHERE_MS = ms("1 day");
/** How long a chat an older build took out of the workspace folder is kept, for its own Undo or a person's Put Back to bring the folder back. */
const TAKEN_OUT_KEPT_MS = ms("30 days");
/** How long a new run leaves a chat deleted since the app launched, for a window that still shows its Undo to say so. */
const OFFERED_AGAIN_MS = ms("30 seconds");
/** The waits before a removal that could not be finished is tried again; past them, it is with each sweep. */
const RETRY_MS = [ms("5 seconds"), ms("30 seconds"), ms("2 minutes")];
const SWEEP_EVERY_MS = ms("10 minutes");
/** How many times in one try a chat still being written to elsewhere is read again. */
const READS = 5;

/** A chat being removed: how many times it was tried, and its next try, or whether it is asked for again while one is under way. */
interface Removal {
  isAskedAgain: boolean;
  timer?: NodeJS.Timeout;
  tries: number;
}

/** The chats being removed, by folder name. */
const owed = new Map<string, Removal>();
/** The chats this launch has said could not be removed yet, by folder name. */
const saidStuck = new Set<string>();
/** One removal at a time, so a project's worth of chats never holds up the disk. */
let working: Promise<void> = Promise.resolve();
let sweeping: NodeJS.Timeout | undefined;
/** Set while windows may still say which Undos they show (`OFFERED_AGAIN_MS`). */
let hearingWindows: NodeJS.Timeout | undefined;

/** Removes a deleted chat for good, now and until it is done: its Undo is gone. */
export function removeForGood(name: string, services: RemovalServices): void {
  const before = owed.get(name);
  if (before && before.timer === undefined) {
    before.isAskedAgain = true;
    return;
  }
  clearTimeout(before?.timer);
  const removal: Removal = { isAskedAgain: false, tries: before?.tries ?? 0 };
  owed.set(name, removal);
  working = working.then(async () => {
    const isDone = await remove(name, services).catch((error: unknown) => {
      if (!saidStuck.has(name)) {
        saidStuck.add(name);
        report(
          new Error("A deleted chat could not be removed yet", {
            cause: error,
          }),
        );
      }
      return false;
    });
    if (isDone) {
      owed.delete(name);
      saidStuck.delete(name);
      // Asked for as it was being kept, which its Undo going changes.
      if (removal.isAskedAgain) {
        removeForGood(name, services);
      }
      if (owed.size === 0) {
        forgetDeletedRows();
      }
      return;
    }
    const wait = RETRY_MS[removal.tries];
    removal.tries += 1;
    if (wait === undefined) {
      // The next sweep finds it again.
      owed.delete(name);
      return;
    }
    removal.timer = setTimeout(() => {
      removeForGood(name, services);
    }, wait);
    removal.timer.unref();
  });
}

/**
 * Offers the Undo of a delete, by the id a window shows it by, where the run
 * of this process that held it has ended, for those of its chats still
 * deleted here and not being removed.
 */
export function offerAgain(
  offer: string,
  chats: readonly ChatId[],
  services: RemovalServices,
): void {
  if (isOffer(offer)) {
    return;
  }
  const still = chats.filter(
    (id) => (isChatDeleted(id) || isChatLeaving(id)) && !owed.has(id),
  );
  if (still.length > 0) {
    offerUndoOf(still, services, offer);
  }
}

/** Offers to undo the delete of `chats`, which are removed for good once it is over, and answers the offer's id. */
export function offerUndoOf(
  chats: readonly ChatId[],
  services: RemovalServices,
  offer?: string,
): string {
  return offerUndo(
    chats,
    (over) => {
      for (const id of over) {
        removeForGood(id, services);
      }
    },
    offer,
  );
}

/** Finishes what an earlier launch left to remove, then looks again every few minutes. */
export async function startRemovals(services: RemovalServices): Promise<void> {
  stopRemovals();
  hearingWindows = setTimeout(() => {
    hearingWindows = undefined;
    sweep(services).catch(report);
  }, OFFERED_AGAIN_MS);
  hearingWindows.unref();
  sweeping = setInterval(() => {
    sweep(services).catch(report);
  }, SWEEP_EVERY_MS);
  sweeping.unref();
  await sweep(services);
}

export function stopRemovals(): void {
  clearInterval(sweeping);
  sweeping = undefined;
  clearTimeout(hearingWindows);
  hearingWindows = undefined;
  for (const { timer } of owed.values()) {
    clearTimeout(timer);
  }
  owed.clear();
}

/** Answers once every removal owed now has been tried; for tests. */
export async function removalsTried(): Promise<void> {
  await working;
}

/** Removes every chat whose time has come. */
async function sweep(services: RemovalServices): Promise<void> {
  for (const name of await namesRemoving()) {
    removeForGood(name, services);
  }
  await finishWorkFolders((name) => resolveChat(name) !== undefined, services);
  for (const id of deletedChats()) {
    const deleted = deletedChat(id);
    if (
      deleted !== undefined &&
      !isUndoOffered(id) &&
      !mayBeOffered(deleted.at) &&
      (await isDue(id, path.join(chatsDir(), id), deleted.session))
    ) {
      removeForGood(id, services);
    }
  }
  await removeSetAside(services);
}

/**
 * Removes the deleted chats an older build on another computer took out of
 * the workspace folder before this one had removed them. The copier has set
 * their copies here aside (`removed/`), where the index has none of them, so
 * they are judged from there. Any other chat it took out goes a month later
 * (`TAKEN_OUT_KEPT_MS`), with no `purged` entry, which would clear away a
 * folder put back since. Its copy may be the last there is, so it stays where
 * more chats went with it than are left here: a folder that lost them, which
 * builds before `unlisted/` read as deletes.
 */
async function removeSetAside(services: RemovalServices): Promise<void> {
  if (chatsCopy() === undefined) {
    return;
  }
  const { removedDir } = localRecordsLayout(
    workspacePlaces().workspaceMachineDir,
  );
  const names = await namesIn(removedDir);
  const wentAt = new Map<string, number>();
  for (const name of names) {
    const stats = await fs.promises
      .stat(path.join(removedDir, name))
      .catch(() => undefined);
    if (stats) {
      wentAt.set(name, stats.mtimeMs);
    }
  }
  for (const name of names) {
    const { data: id } = ChatIdSchema.safeParse(name);
    // One with an entry the copier names itself (`HeldChats`).
    if (
      id === undefined ||
      isUndoOffered(id) ||
      purgesOfChat(id).length > 0 ||
      resolveChat(id) !== undefined
    ) {
      continue;
    }
    const dir = path.join(removedDir, name);
    const session = await chatSessionIn(dir);
    const deletes = session && (await deletesThatStand(id, dir, session));
    if (deletes) {
      if (
        !mayBeOffered(deletes.at?.getTime() ?? 0) &&
        (await isDue(id, dir, session))
      ) {
        await recordPurge(id, deletes);
        removeForGood(id, services);
      }
      continue;
    }
    const at = wentAt.get(name);
    if (at === undefined || Date.now() - at < TAKEN_OUT_KEPT_MS) {
      continue;
    }
    const together = [...wentAt.values()].filter(
      (each) => Math.abs(each - at) < GOING_MS,
    );
    if (together.length <= (await namesIn(chatsDir())).length) {
      // One the workspace folder has again, or that waits for the folder,
      // is left as it is, and tried again by a later sweep.
      await onChatInTurn(id, () => removeChatFolders(id, services));
    }
  }
}

/** Whether a window may still show the Undo of a delete made at `at`, in ms, and has yet to say so. */
function mayBeOffered(at: number): boolean {
  const launchedAt = writingChatRecords()?.launchedAt;
  return (
    hearingWindows !== undefined &&
    launchedAt !== undefined &&
    at >= launchedAt.getTime()
  );
}

/** Whether a deleted chat, with its records in `dir`, is this computer's to remove now. */
async function isDue(
  id: ChatId,
  dir: string,
  session: StoreId.Session,
): Promise<boolean> {
  const { deviceId } = workspacePlaces();
  return (
    (await deletedByDevice(dir, session, deviceId, purgesOfChat(id))) ||
    Date.now() - chatSeenDeleted(id) >= ELSEWHERE_MS
  );
}

/** Removes a chat by its folder's name, and answers whether nothing is left to do. */
async function remove(
  name: string,
  services: RemovalServices,
): Promise<boolean> {
  const chat = ChatIdSchema.safeParse(name);
  if (!chat.success) {
    return (await removeChatFolders(name, services)) === "gone";
  }
  const id = chat.data;
  await chatStopped(id);
  return onChatInTurn(id, async () => {
    for (let read = 0; read < READS; read += 1) {
      const done = isLeftOut(name)
        ? await removeChatFolders(name, services, {
            stays: () => staysHere(id),
          })
        : await removeJudged(id, services);
      if (done === "gone") {
        forgetSeenDeleted(id);
        chatDeletion({ chat: id, did: "removed" });
      }
      if (done !== "changed") {
        return done !== "later";
      }
    }
    return false;
  });
}

/**
 * Removes a chat once it is still deleted by everything this computer can
 * read of it now, the workspace folder's copy included: this computer's
 * `purged` entry first, saying what the deletes it carries out had read, so
 * every other computer can tell its own copy from a message nobody had seen.
 * Answers `kept` for one that is not to go.
 */
async function removeJudged(id: ChatId, services: RemovalServices) {
  if (isUndoOffered(id)) {
    return "kept";
  }
  const copier = installedRecordsCopier();
  if (chatsCopy() !== undefined) {
    if (!copier) {
      return "later";
    }
    await copier.lookAt(id);
  }
  const deleted = deletedChat(id);
  if (deleted) {
    if (!(await judgeChatAgain(id))) {
      chatDeletion({ chat: id, did: "back" });
      recordChanged(id, "session");
      return "kept";
    }
    const deletion = await deletesIn(
      path.join(chatsDir(), id),
      deleted.session,
    );
    if (!deletion && purgesOfChat(id).length === 0) {
      return "later";
    }
    if (deletion && !isPurged({ deletion: deletion.facts }, purgesOfChat(id))) {
      await recordPurge(id, deletion.deletes);
    }
  } else if (resolveChat(id) !== undefined) {
    return "kept";
  }
  const purges = await readPurgesAgain();
  if (purgesOfChat(id).length === 0) {
    // Nothing says it was deleted.
    return "kept";
  }
  const stays = await copiesStay(id, copyDirsOf(id), purges);
  if (stays) {
    copier?.judged(id, true);
    return "kept";
  }
  if (stays === undefined) {
    // A copy cannot be read yet.
    return "later";
  }
  return removeChatFolders(id, services, { stays: () => staysHere(id) });
}

/** Whether a chat being removed has something here no `purged` entry had read; never for one with no entry, which goes whatever it has. */
async function staysHere(id: ChatId): Promise<boolean | undefined> {
  const purges = await readPurgesAgain();
  return purgesOfChat(id).length > 0 && copiesStay(id, copyDirsOf(id), purges);
}

/** The folders this computer can have some of a chat in. */
export function copyDirsOf(name: string): string[] {
  const dirs =
    chatsCopy() === undefined
      ? [chatsDir()]
      : copyDirs(localRecordsLayout(workspacePlaces().workspaceMachineDir));
  return dirs.map((dir) => path.join(dir, name));
}
