import { ResultAsync } from "neverthrow";
import { noop } from "radashi";

import { type WorkspaceActorRef } from "../machines/workspace";
import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { type WorkspaceConfig } from "../types";
import { onChatInTurn } from "./chat-turns";
import { TypedError } from "./errors";
import { forgetSeenDeleted } from "./deleted-chats-seen";
import {
  type FilesChoice,
  forgetFilesChoice,
  keepFilesChoice,
} from "./kept-files";
import { chatDeletion, recordChanged, recordRemoved } from "./record-changes";
import {
  chatsFoundDeleted,
  chatsToJudgeAgain,
  deletedChat,
  doneLeaving,
  isChatDeleted,
  isChatLeaving,
  judgeChatAgain,
  keepFoundDeleted,
  leaveLists,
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
 * moves until it is removed for good (`remove-deleted-chats.ts`). One at a
 * time for each chat, so an older answer never lands over a newer one.
 */

/** The chats deleted whose work is being stopped, each until it is. */
const stopping = new Map<ChatId, Promise<void>>();

/** Answers once nothing of a chat deleted here is still being stopped. */
export function chatStopped(id: ChatId): Promise<void> {
  return stopping.get(id) ?? Promise.resolve();
}

/**
 * Deletes a chat with every task it started. The mark is written first, and
 * once it is, the chat is out of every list and this answers; what the chat
 * was doing is stopped after it (`stopDeleted`), so a quit on the way ends in
 * a deleted chat all the same. Its records, its work folder and what it was
 * allowed stay, so a chat put back goes on as it was. One already deleted is
 * left as it is.
 *
 * Fails with the chat listed and its work going on where the delete could
 * not be written, or where a message of the person's, or a put back, came in
 * from another computer as it was.
 */
export function deleteChat({
  files,
  id,
  isDiscard = false,
  workspaceConfig,
  workspaceRef,
}: {
  /** What the person chose for the files the chat made, where they were asked. */
  files?: FilesChoice;
  id: ChatId;
  /** A chat with nothing in it, which its own window takes off the screen. */
  isDiscard?: boolean;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}): ResultAsync<void, TypedError.Type> {
  return ResultAsync.fromPromise(
    onChatInTurn(id, async () => {
      if (isChatDeleted(id) || isChatLeaving(id)) {
        return;
      }
      const session = sessionOfChat(id);
      if (session === undefined) {
        throw new TypedError.NotFound("That chat is not there any more.");
      }
      await keepFilesChoice(id, files);
      const failed = await failureOf(chatRecords().deleted(id, session));
      // Its files say it where the record landed and only syncing it failed.
      const isDeleted = () => judgeChatAgain(id, { hides: false });
      if (
        !(await isDeleted()) &&
        (failed || !(await isDeletedWithOwn(id, session, isDeleted)))
      ) {
        forgetFilesChoice(id);
        throw (
          failed ?? new TypedError.Conflict("Something new came into the chat.")
        );
      }
      stopDeleted({ id, isDiscard, session, workspaceConfig, workspaceRef });
    }),
    typed,
  );
}

/**
 * Takes a chat its files say is deleted out of every list, then stops what
 * it was doing, refusing it messages meanwhile (`withChatStopped`), and has
 * the index hold it as deleted. What the agent wrote as it was cut off keeps
 * no chat listed. A message of the person's that was on its way into this
 * computer's log as they deleted the chat goes with it
 * (`isDeletedWithOwn`); one that came from another computer brings the chat
 * back.
 */
function stopDeleted({
  id,
  isDiscard = false,
  session,
  workspaceConfig,
  workspaceRef,
}: {
  id: ChatId;
  isDiscard?: boolean;
  /** The chat's session, where the delete was made here. */
  session?: StoreId.Session;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}): void {
  leaveLists(id);
  recordRemoved(id);
  if (!isDiscard) {
    chatDeletion({
      by: session === undefined ? "elsewhere" : "here",
      chat: id,
      did: "deleted",
    });
  }
  const stopped = withChatStopped({ id, workspaceConfig, workspaceRef }, () =>
    onChatInTurn(id, async () => {
      // Put back while it was being stopped.
      if (!isChatLeaving(id)) {
        return;
      }
      if (!(await hideIfDeleted(id)) && session !== undefined) {
        await isDeletedWithOwn(id, session, () => hideIfDeleted(id));
      }
      if (isChatDeleted(id)) {
        doneLeaving(id);
      } else {
        backInLists(id);
      }
    }),
  )
    .catch((error: unknown) => {
      backInLists(id);
      workspaceConfig.captureException(error);
    })
    .finally(() => {
      if (stopping.get(id) === stopped) {
        stopping.delete(id);
      }
    });
  stopping.set(id, stopped);
}

/**
 * Deletes again a chat that a message written on this computer as the delete
 * was kept, this time over that message too, and answers whether that did it
 * (`isDeleted`). A message from another computer keeps the chat still.
 */
async function isDeletedWithOwn(
  id: ChatId,
  session: StoreId.Session,
  isDeleted: () => Promise<boolean>,
): Promise<boolean> {
  await failureOf(chatRecords().deleted(id, session, { ofThisDevice: true }));
  return isDeleted();
}

/** Has every list read a chat again that was deleted and is not. */
function backInLists(id: ChatId): void {
  doneLeaving(id);
  forgetSeenDeleted(id);
  forgetFilesChoice(id);
  recordChanged(id, "session");
  chatDeletion({ chat: id, did: "back" });
}

/** Puts a deleted chat back, so it is listed again with its tasks. What was stopped stays stopped. */
export function putBackDeletedChat(
  id: ChatId,
): ResultAsync<void, TypedError.Type> {
  return ResultAsync.fromPromise(
    onChatInTurn(id, async () => {
      const session =
        deletedChat(id)?.session ??
        (isChatLeaving(id) ? sessionOfChat(id) : undefined);
      if (session === undefined) {
        if (sessionOfChat(id) === undefined) {
          throw new TypedError.NotFound("That chat is not there any more.");
        }
        return;
      }
      const failed = await failureOf(chatRecords().putBack(id, session));
      if (await judgeChatAgain(id, { hides: !isChatLeaving(id) })) {
        throw failed ?? new TypedError.Conflict("The chat was deleted again.");
      }
      backInLists(id);
    }),
    typed,
  );
}

/**
 * Takes what another computer's files say of a chat's being deleted, and
 * answers whether it is. One deleted there leaves the lists and is stopped
 * here as one deleted here is; what was being written to it here lands
 * first, and where that is a message of the person's the chat stays. One put
 * back is said changed, so the lists read it again.
 */
export function takeDeletion(id: ChatId): Promise<boolean> {
  return onChatInTurn(id, async () => {
    if (isChatDeleted(id)) {
      const isStill = await judgeChatAgain(id);
      if (!isStill) {
        backInLists(id);
      }
      return isStill;
    }
    await writingChatRecords()?.landed(id);
    const isDeleted = await judgeChatAgain(id, { hides: false });
    if (isChatLeaving(id)) {
      if (!isDeleted) {
        backInLists(id);
      }
      return isDeleted;
    }
    if (isDeleted) {
      stopDeleted({
        id,
        workspaceConfig: getWorkspaceConfig(),
        workspaceRef: getWorkspaceActorRef(),
      });
    }
    return isDeleted;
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
    await onChatInTurn(id, async () => {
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
 * Judges a chat from its files and answers whether it is deleted, letting go
 * of its records where it is.
 */
async function hideIfDeleted(id: ChatId): Promise<boolean> {
  const records = writingChatRecords();
  await records?.landed(id);
  if (!(await judgeChatAgain(id))) {
    return false;
  }
  await records?.close(id).catch(noop);
  // What was being written as it went may be a message of the person's.
  return judgeChatAgain(id);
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
