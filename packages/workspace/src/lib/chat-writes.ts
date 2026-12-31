import { errAsync, okAsync, ResultAsync } from "neverthrow";
import { type Stopper } from "../schemas/stop-notice";

import { type ChatId } from "../schemas/chat-id";
import { type ChecklistTick } from "../schemas/checklist-tick";
import { type MessageCardEdit } from "../schemas/message-card-edit";
import { type Session } from "../schemas/session";
import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import {
  type DeviceAnswer,
  type DeviceAsk,
  type DeviceDone,
} from "../schemas/device-ask";
import { TypedError } from "./errors";
import { isChatDeleted } from "./record-folders";
import { isArriving } from "./records/arriving";
import {
  type ChatRecords,
  type SessionCarried,
  type SessionStart,
  type SettingChange,
  type SettingOptions,
  writingChatRecords,
} from "./records/chat-records";
import { type TurnOutcome } from "./records/recorded-turns";

/**
 * What a chat is written through: its records, and nothing beside them.
 *
 * The counterpart of {@link ChatReads}, and the reason it is a module of its
 * own rather than more of `StoreRecords`: an append through `StoreRecords` is
 * deliberately something nobody waits on, because the store write it followed
 * had already landed, so a failed append cost a line in the log and no data.
 * With the store gone that reasoning goes with it. A write nobody waits on is
 * a message the person sent and the chat does not have, so every function
 * here waits for its append and hands back what failed.
 *
 * The shapes match what the store's writers answered, so a caller moves
 * across by changing the name it calls.
 */
export namespace ChatWrites {
  /**
   * Starts a session: its log's header, and the boundary it carries on from
   * and the stop it starts with, when given. A session the chat already has
   * is left as it is; each of its settings is written by {@link setting}.
   */
  export function startSession(
    chatId: ChatId,
    start: SessionStart,
    carried?: SessionCarried,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.startSession(chatId, start, carried), undefined),
    );
  }

  /**
   * Where the session's window was last reset, with the window it was reset
   * under and each model's verdict on it. The one write that moves an
   * existing session's boundary.
   */
  export function rollover({
    after,
    chatId,
    sessionId,
    usableTokens,
    windows,
  }: {
    after: StoreId.Message;
    chatId: ChatId;
    sessionId: StoreId.Session;
    usableTokens: number | undefined;
    windows: Session.RolloverWindows | undefined;
  }): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(
        writing.rollover(chatId, sessionId, after, usableTokens, windows),
        undefined,
      ),
    );
  }

  /** A message with no parts of its own yet, or one whose metadata changed. */
  export function saveMessage(
    message: SessionMessage.Type,
    chatId: ChatId,
  ): ResultAsync<SessionMessage.Type, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.appendMessage(chatId, message), message),
    );
  }

  /**
   * A message and its parts as one commit, which every read of the records
   * then sees together: what a turn's first message and a task's delivery
   * are written as.
   */
  export function saveMessageWithParts(
    message: SessionMessage.WithParts,
    chatId: ChatId,
  ): ResultAsync<SessionMessage.WithParts, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.appendMessageWithParts(chatId, message), message),
    );
  }

  /**
   * A user message sent while a turn may be running, under an id minted as it
   * is written, and answered with that id. Messages are ordered by id, and
   * getting one ready takes a while: a reply whose request read the history
   * meanwhile would sort after a message it never saw. An edit's message goes
   * in as the ones it takes the place of (`replaces`) go out, in one write.
   */
  export function sendMessage(
    message: SessionMessage.UserWithParts,
    chatId: ChatId,
    replaces?: { edited: StoreId.Message; messages: StoreId.Message[] },
  ): ResultAsync<SessionMessage.UserWithParts, TypedError.Storage> {
    return records(chatId).andThen((writing) => {
      const id = StoreId.newMessageId();
      const sent: SessionMessage.UserWithParts = {
        ...message,
        id,
        parts: message.parts.map((part) =>
          SessionMessagePart.coerce({
            ...part,
            metadata: { ...part.metadata, messageId: id },
          }),
        ),
      };
      return wrote(
        writing.appendMessageWithParts(chatId, sent, replaces),
        sent,
      );
    });
  }

  /**
   * One part, at whatever state it has reached: a record once it has
   * settled, and until then the turn's own, held in memory where every read
   * of the chat sees it. So a reply's text is written once, when it is whole,
   * however many deltas it arrived in.
   */
  export function savePart(
    part: SessionMessagePart.Type,
    chatId: ChatId,
  ): ResultAsync<SessionMessagePart.Type, TypedError.Storage> {
    return records(chatId).andThen((writing) => {
      const turn = writing.live(chatId, part.metadata.sessionId);
      if (isArriving(part)) {
        turn.setPart(part);
        return okAsync(part);
      }
      return wrote(turn.settle(part), part);
    });
  }

  /**
   * Writes a part that is still arriving as it stands, for one with something
   * in it that has to outlast the app stopping before it settles.
   */
  export function savePartSoFar(
    part: SessionMessagePart.Type,
    chatId: ChatId,
  ): ResultAsync<SessionMessagePart.Type, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.live(chatId, part.metadata.sessionId).settle(part), part),
    );
  }

  /**
   * Hands `change` the part as it stands, pending writes included, and writes
   * what it gives back, in the same tick: two changes asked for together each
   * build on the other, so a guard in the second sees the first. Nothing for
   * a part the chat does not have, which is a caller racing a retraction
   * rather than an error.
   */
  export function updatePart(
    ids: {
      chatId: ChatId;
      messageId: StoreId.Message;
      partId: StoreId.Part;
      sessionId: StoreId.Session;
    },
    change: (part: SessionMessagePart.Type) => SessionMessagePart.Type,
  ): ResultAsync<SessionMessagePart.Type | undefined, TypedError.Storage> {
    const { chatId, ...part } = ids;
    return records(chatId).andThen((writing) =>
      ResultAsync.fromPromise(
        writing.updatePart(chatId, part, change),
        storageError,
      ),
    );
  }

  /** The hosts the session's browser has been on now, the whole list. */
  export function sites(
    chatId: ChatId,
    sessionId: StoreId.Session,
    visited: string[],
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.sites(chatId, sessionId, visited), undefined),
    );
  }

  /** Something this device asks another to do in the chat, whole, as this device has it now. */
  export function deviceAsk(
    chatId: ChatId,
    sessionId: StoreId.Session,
    ask: DeviceAsk,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.deviceAsk(chatId, sessionId, ask), undefined),
    );
  }

  /** This device's answer to an ask that names it, written before it acts. */
  export function deviceAnswer(
    chatId: ChatId,
    sessionId: StoreId.Session,
    answer: DeviceAnswer,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.deviceAnswer(chatId, sessionId, answer), undefined),
    );
  }

  /** That this device is done with a turn ask it took, and how it came out. */
  export function deviceDone(
    chatId: ChatId,
    sessionId: StoreId.Session,
    done: DeviceDone,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.deviceDone(chatId, sessionId, done), undefined),
    );
  }

  /** The person ticking or unticking an item of a task list in a reply. */
  export function tick(
    chatId: ChatId,
    sessionId: StoreId.Session,
    ticked: ChecklistTick,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.tick(chatId, sessionId, ticked), undefined),
    );
  }

  /** The person editing a message card in a reply, or reverting it. */
  export function cardEdit(
    chatId: ChatId,
    sessionId: StoreId.Session,
    edit: MessageCardEdit,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.cardEdit(chatId, sessionId, edit), undefined),
    );
  }

  /**
   * One of the session's settings, in this device's settings file. A value
   * the session already has writes nothing. Written once what has come in
   * from other computers is read: one of theirs not read yet would win over
   * this one where the clock here runs behind theirs.
   */
  export function setting(
    chatId: ChatId,
    sessionId: StoreId.Session,
    change: SettingChange,
    options?: SettingOptions,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(
        writing
          .catchUp(chatId)
          .then(() => writing.setting(chatId, sessionId, change, options)),
        undefined,
      ),
    );
  }

  /**
   * That the session's turn was stopped, and by whom, at `at` (the moment
   * the stop was asked for). It holds until a turn starts after it.
   * `endsTurn` is false for one that ends no turn of this computer's.
   */
  export function stopped(
    chatId: ChatId,
    sessionId: StoreId.Session,
    by: Stopper,
    at: Date,
    { endsTurn = true }: { endsTurn?: boolean } = {},
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(
        writing.stopped(chatId, sessionId, by, at, { endsTurn }),
        undefined,
      ),
    );
  }

  /**
   * That a turn of the session began on this computer, for what `after`, the
   * message it answers up to, brought, and for the turn ask `ask` where that
   * message doesn't name one.
   */
  export function turnBegan(
    chatId: ChatId,
    sessionId: StoreId.Session,
    opened: { after: StoreId.Message; ask?: string | undefined },
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.turnBegan(chatId, sessionId, opened), undefined),
    );
  }

  /**
   * That this computer's turn of the session ended, and how: nothing where
   * it has none open. Whatever ends a turn writes it before it says so.
   */
  export function turnEnded(
    chatId: ChatId,
    sessionId: StoreId.Session,
    how: TurnOutcome,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.turnEnded(chatId, sessionId, how), undefined),
    );
  }

  /**
   * Resolves once every write of the chat already asked for has landed or
   * failed: what a turn ends on, so whatever hears it is over reads all of
   * it from the chat's files.
   */
  export function landed(chatId: ChatId): Promise<void> {
    return writingChatRecords()?.landed(chatId) ?? Promise.resolve();
  }

  /**
   * Writes what the session's turn still holds in memory as cut off: a
   * reply's words as they stood, and a call still arriving as interrupted.
   * For a turn whose writer is gone.
   */
  export function cutOffTurn(
    chatId: ChatId,
    sessionId: StoreId.Session,
  ): Promise<void> {
    return (
      writingChatRecords()?.live(chatId, sessionId).clear() ?? Promise.resolve()
    );
  }

  /**
   * Messages taken out of their session, with their parts; as an earlier
   * version, when the person edited the message `edited` names.
   */
  export function retract(
    chatId: ChatId,
    sessionId: StoreId.Session,
    messageIds: StoreId.Message[],
    edited?: StoreId.Message,
  ): ResultAsync<void, TypedError.Storage> {
    return records(chatId).andThen((writing) =>
      wrote(writing.retract(chatId, sessionId, messageIds, edited), undefined),
    );
  }
}

/**
 * The records this process writes. A process with none in place cannot hold
 * a chat at all, which every caller here is told rather than left to assume:
 * what used to be the store's answer is now nobody's. A deleted chat takes
 * nothing until it is put back (`delete-chat.ts`), as one whose folder is
 * gone takes nothing.
 */
function records(chatId: ChatId): ResultAsync<ChatRecords, TypedError.Storage> {
  const writing = writingChatRecords();
  if (!writing) {
    return errAsync(
      new TypedError.Storage(
        `No records are in place to write chat ${chatId} to`,
      ),
    );
  }
  return isChatDeleted(chatId)
    ? errAsync(new TypedError.Storage(`Chat ${chatId} is deleted`))
    : okAsync(writing);
}

/** An append waited for, answering with what was written. */
function wrote<T>(
  appended: Promise<unknown>,
  written: T,
): ResultAsync<T, TypedError.Storage> {
  return ResultAsync.fromPromise(appended, storageError).map(() => written);
}

function storageError(error: unknown): TypedError.Storage {
  return new TypedError.Storage(
    error instanceof Error ? error.message : String(error),
    { cause: error },
  );
}
