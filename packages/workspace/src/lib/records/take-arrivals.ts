import path from "node:path";
import { noop } from "radashi";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { copiesStay } from "../chat-deletion";
import { chatGone } from "../chat-gone";
import { type RecordsCopier } from "../local-records/copier-client";
import { installedRecordsCopier } from "../local-records/held-copies";
import { localRecordsLayout } from "../local-records/local-layout";
import { isPurgedFile } from "../purged-chats";
import {
  recordChanged,
  recordMessageChanged,
  recordRemoved,
} from "../record-changes";
import {
  chatsToJudgeAgain,
  isChatDeleted,
  judgeChatAgain,
  readPurgesAgain,
  resolveChat,
  sessionOfChat,
} from "../record-folders";
import { type Arrival, RecordArrivals } from "./arrivals";
import { writingChatRecords } from "./chat-records";
import { getWorkspaceConfig } from "../workspace-config";
import { type DeviceId } from "./device-id";

/**
 * Takes what another device's files brought a chat into this process: the
 * chat's fold, when it is held, catches up first, so a read that the change
 * wakes sees it; then the change is said the way this process's own writes
 * say theirs, so the chat list, an open conversation and its settings are read
 * again. A folder no chat had before is found as a chat by resolving it.
 * What arrived can delete the chat or put a deleted one back
 * (`takeDeletion`). Nothing here starts a turn; what does is a listener's
 * (`onChatArrival`).
 */
async function takeArrival(arrival: Arrival): Promise<void> {
  const named = ChatIdSchema.safeParse(arrival.chat);
  const chat =
    named.success && isChatDeleted(named.data)
      ? named.data
      : resolveChat(arrival.chat);
  if (chat === undefined) {
    return;
  }
  await writingChatRecords()?.catchUp(chat);
  if (await takeDeletion(chat)) {
    return;
  }
  for (const message of arrival.messages) {
    recordMessageChanged(chat, message);
  }
  if (arrival.new || arrival.session) {
    recordChanged(chat, "session");
  }
  for (const listener of arrivalListeners) {
    listener(chat);
  }
}

/** Each judging of a chat, one at a time, so an older answer never lands over a newer one. */
let judging: Promise<unknown> = Promise.resolve();

/**
 * Judges a chat again (`judgeChatAgain`), and takes what follows where the
 * answer changed. One deleted by what arrived goes from the lists and from
 * memory as one whose folder went does (`chatGone`); what was being written
 * to it here lands first, and where that is a message of the person's the
 * chat stays. One put back is said changed, so the lists read it again.
 * Answers whether the chat is deleted.
 */
function takeDeletion(chat: ChatId): Promise<boolean> {
  const judged = judging.then(async () => {
    if (isChatDeleted(chat)) {
      const isStill = await judgeChatAgain(chat);
      if (!isStill) {
        recordChanged(chat, "session");
      }
      return isStill;
    }
    const records = writingChatRecords();
    await records?.landed(chat);
    if (!(await judgeChatAgain(chat))) {
      return false;
    }
    await records?.close(chat).catch(noop);
    if (await judgeChatAgain(chat)) {
      recordRemoved(chat);
      return true;
    }
    recordChanged(chat, "session");
    return false;
  });
  judging = judged.catch(noop);
  return judged;
}

/**
 * Judges again each chat whose files or purges are not as they were when it
 * last was: what the copier took in between the index being read and the
 * arrivals being noticed, and a purge taken in since.
 */
async function takeDeletions(): Promise<void> {
  for (const chat of await chatsToJudgeAgain()) {
    await takeDeletion(chat);
  }
}

/**
 * Tells the copier of each chat it holds, one some computer purged, whether
 * it stays (`copiesStay`), once the index has judged it by the same purges.
 */
async function judgeHeld(
  copier: RecordsCopier,
  held: readonly string[],
): Promise<void> {
  const purges = await readPurgesAgain();
  await takeDeletions();
  const { arrivingDir, chatsDir, removedDir } = localRecordsLayout(
    getWorkspaceConfig().workspaceMachineDir,
  );
  for (const name of held) {
    const chat = ChatIdSchema.safeParse(name);
    if (!chat.success) {
      continue;
    }
    await writingChatRecords()?.landed(chat.data);
    const stays = await copiesStay(
      chat.data,
      [chatsDir, arrivingDir, removedDir].map((dir) => path.join(dir, name)),
      purges,
    );
    if (stays !== undefined) {
      copier.judged(name, stays);
    }
  }
}

const arrivalListeners = new Set<(chat: ChatId) => void>();

/**
 * Hears each chat another device's files brought something into, once this
 * process has caught up on it. Returns what stops hearing it.
 */
export function onChatArrival(listener: (chat: ChatId) => void): () => void {
  arrivalListeners.add(listener);
  return () => arrivalListeners.delete(listener);
}

/**
 * Takes a chat's folder found gone: the chat goes from the index and the
 * list, as it does when trashed here (`chatGone`), which a trash here has
 * already done by the time a look sees its folder go.
 */
async function takeGone(name: string): Promise<void> {
  const chat = ChatIdSchema.safeParse(name);
  if (chat.success) {
    await chatGone(chat.data);
  }
}

let running: RecordArrivals | undefined;
/** Stops hearing what the copier says. */
let stopHearingCopier: (() => void) | undefined;

/**
 * Starts noticing another device's files in the workspace's chats folder
 * (`RecordArrivals`), in place of any started before, and answers it.
 */
export async function startRecordArrivals({
  chatsDir,
  device,
  onError = noop,
}: {
  chatsDir: string;
  device: DeviceId;
  onError?: (error: unknown) => void;
}): Promise<RecordArrivals> {
  running?.stop();
  stopHearingCopier?.();
  const arrivals = new RecordArrivals({
    chatsDir,
    device,
    onArrival: takeArrival,
    onGone: takeGone,
    onError,
    // A chat the copier brought in after the index was read: the copier
    // starts before the index loads and does not hold it up.
    unread: (name) => {
      const chat = ChatIdSchema.safeParse(name);
      return (
        chat.success &&
        sessionOfChat(chat.data) === undefined &&
        !isChatDeleted(chat.data)
      );
    },
  });
  running = arrivals;
  await arrivals.start();
  const copier = installedRecordsCopier();
  if (copier) {
    const stops = [
      copier.onChatFiles((files) => {
        arrivals.filesArrived(files);
      }),
      copier.subscribe((files) => {
        if ([...files].some(isPurgedFile)) {
          readPurgesAgain().then(takeDeletions).catch(onError);
        }
      }),
      copier.onHeldChats((held) => {
        judgeHeld(copier, held).catch(onError);
      }),
    ];
    stopHearingCopier = () => {
      for (const stop of stops) {
        stop();
      }
    };
  }
  takeDeletions().catch(onError);
  return arrivals;
}

/** Stops noticing another device's files. */
export function stopRecordArrivals(): void {
  running?.stop();
  running = undefined;
  stopHearingCopier?.();
  stopHearingCopier = undefined;
}

/**
 * Watches a chat's folder while something shows it, where the chats folder
 * is not watched whole (`RecordArrivals.attend`). Nothing to do where
 * nothing was started.
 */
export function attendChatArrivals(chat: string): () => void {
  return running?.attend(chat) ?? (() => undefined);
}
