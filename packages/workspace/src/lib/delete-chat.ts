import { ResultAsync } from "neverthrow";
import { noop } from "radashi";

import { type WorkspaceActorRef } from "../machines/workspace";
import { type ChatId } from "../schemas/chat-id";
import { type WorkspaceConfig } from "../types";
import { createWriteQueue } from "./create-write-queue";
import { TypedError } from "./errors";
import { recordChanged, recordRemoved } from "./record-changes";
import {
  chatsFoundDeleted,
  chatsToJudgeAgain,
  deletedChat,
  isChatDeleted,
  judgeChatAgain,
  keepFoundDeleted,
  sessionOfChat,
} from "./record-folders";
import { chatRecords, writingChatRecords } from "./records/chat-records";
import { withChatStopped } from "./with-chat-stopped";
import { getWorkspaceActorRef } from "./workspace-actor-ref";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * Deleting a chat, putting it back, and taking what another computer did of
 * either. Whether a chat is deleted is read from its records
 * (`records/deletion.ts`), so each of these writes there, or finds it
 * written, and has the index judge the chat again; nothing of the chat's
 * moves. One at a time for each chat, so an older answer never lands over a
 * newer one.
 */
const inTurn = createWriteQueue();

/**
 * Deletes a chat with every task it started: stops them (`withChatStopped`),
 * then writes that it is deleted. Its records, its work folder and what it
 * was allowed stay, so a chat put back goes on as it was.
 *
 * Fails with the chat still listed where the delete could not be written, or
 * where a message of the person's, or a put back, came in as it was.
 */
export function deleteChat({
  id,
  workspaceConfig,
  workspaceRef,
}: {
  id: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}): ResultAsync<void, TypedError.Type> {
  return ResultAsync.fromPromise(
    inTurn(id, async () => {
      if (isChatDeleted(id)) {
        return;
      }
      const session = sessionOfChat(id);
      if (session === undefined) {
        throw new TypedError.NotFound("That chat is not there any more.");
      }
      if (workspaceRef.getSnapshot().context.chatsBeingTrashed.includes(id)) {
        throw new TypedError.Conflict("That chat is already being deleted.");
      }
      const written = await withChatStopped(
        { id, workspaceConfig, workspaceRef },
        async () => {
          const failed = await failureOf(chatRecords().deleted(id, session));
          return { failed, isDeleted: await hideIfDeleted(id) };
        },
      );
      // Its files say it where the record landed and only syncing it failed.
      if (!written.isDeleted) {
        throw (
          written.failed ??
          new TypedError.Conflict("Something new came into the chat.")
        );
      }
    }),
    typed,
  );
}

/** Puts a deleted chat back, so it is listed again with its tasks. */
export function putBackDeletedChat(
  id: ChatId,
): ResultAsync<void, TypedError.Type> {
  return ResultAsync.fromPromise(
    inTurn(id, async () => {
      const deleted = deletedChat(id);
      if (deleted === undefined) {
        if (sessionOfChat(id) === undefined) {
          throw new TypedError.NotFound("That chat is not there any more.");
        }
        return;
      }
      const failed = await failureOf(
        chatRecords().putBack(id, deleted.session),
      );
      if (await judgeChatAgain(id)) {
        throw failed ?? new TypedError.Conflict("The chat was deleted again.");
      }
      recordChanged(id, "session");
    }),
    typed,
  );
}

/**
 * Takes what another computer's files say of a chat's being deleted, and
 * answers whether it is. One deleted there is stopped here as one deleted
 * here is, then goes from the lists; what was being written to it here lands
 * first, and where that is a message of the person's the chat stays. One put
 * back is said changed, so the lists read it again.
 */
export function takeDeletion(id: ChatId): Promise<boolean> {
  return inTurn(id, async () => {
    if (isChatDeleted(id)) {
      const isStill = await judgeChatAgain(id);
      if (!isStill) {
        recordChanged(id, "session");
      }
      return isStill;
    }
    await writingChatRecords()?.landed(id);
    if (!(await judgeChatAgain(id, { hides: false }))) {
      return false;
    }
    const workspaceConfig = getWorkspaceConfig();
    return withChatStopped(
      { id, workspaceConfig, workspaceRef: getWorkspaceActorRef() },
      () => hideIfDeleted(id),
    );
  });
}

/**
 * Judges again each chat whose files or purges are not as they were when it
 * last was: what the copier took in between the index being read and the
 * arrivals being noticed, and a purge taken in since.
 */
export async function takeDeletions(): Promise<void> {
  for (const chat of await chatsToJudgeAgain()) {
    await takeDeletion(chat);
  }
}

/** Finishes each delete the app went in the middle of (`ChatRecords.finishDelete`). */
export async function finishDeletes(): Promise<void> {
  for (const id of chatsFoundDeleted()) {
    await inTurn(id, async () => {
      const deleted = deletedChat(id);
      if (deleted) {
        await writingChatRecords()?.finishDelete(id, deleted.session);
        // By its files as they are with what that wrote.
        await judgeChatAgain(id);
      }
    });
  }
  keepFoundDeleted();
}

/**
 * Judges a listed chat from its files, and answers whether it is deleted. A
 * deleted one goes from the lists and from memory as one whose folder went
 * does (`chatGone`).
 */
async function hideIfDeleted(id: ChatId): Promise<boolean> {
  const records = writingChatRecords();
  await records?.landed(id);
  if (!(await judgeChatAgain(id))) {
    return false;
  }
  await records?.close(id).catch(noop);
  // What was being written as it went may be a message of the person's.
  if (await judgeChatAgain(id)) {
    recordRemoved(id);
    return true;
  }
  recordChanged(id, "session");
  return false;
}

/** What a write failed with, or none for one that is on disk. */
async function failureOf(
  writing: Promise<void>,
): Promise<TypedError.Type | undefined> {
  try {
    await writing;
    return undefined;
  } catch (error) {
    return typed(error);
  }
}

/** An error as one of the app's own, for a route to answer with. */
function typed(error: unknown): TypedError.Type {
  return error instanceof TypedError.Conflict ||
    error instanceof TypedError.NotFound ||
    error instanceof TypedError.Storage
    ? error
    : new TypedError.Storage(
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
}
