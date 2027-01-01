import { errAsync, okAsync, ResultAsync } from "neverthrow";

import { type ChatId } from "../schemas/chat-id";
import { type FoldedTick } from "../schemas/checklist-tick";
import { type FoldedCardEdit } from "../schemas/message-card-edit";
import { type Session } from "../schemas/session";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { type DeviceAskState, deviceAskStates } from "../schemas/device-ask";
import { TypedError } from "./errors";
import { readWithin } from "./workspace-files";
import { type ChatRead, writingChatRecords } from "./records/chat-records";
import { type DeviceId } from "./records/device-id";
import {
  type FoldedSession,
  type FoldedSettings,
  type SessionHistory,
} from "./records/fold";
import {
  asEarlierVersion,
  withEarlierVersions,
} from "./records/earlier-versions";
import { sessionOf } from "./records/session-of";
import { type SessionTurn, sessionTurns } from "./records/session-turns";
import {
  chatSitesView,
  sitesView,
  contextTokensView,
  conversationView,
  developerHistoryView,
  everyMessageView,
  listView,
  liveView,
  mergeViews,
  messageIdsView,
  historyView,
  stepsView,
  withBytesView,
} from "./records/views";

/**
 * What a reader takes from a chat: the views over its records, and nothing
 * else. The counterpart of {@link ChatWrites}.
 *
 * Every read is of the chat rather than of one session, since a chat is one
 * fold and a task reads its chat's messages before its own. What a running
 * turn holds in memory is read with them: it is this process's own, and
 * stands over what has been written.
 */
export namespace ChatReads {
  /**
   * The session's history as it is stored, with no blob read back: where a
   * reader finds what the session was last told (`last-told.ts`), and what a
   * model request narrows to its window. A task's tells what it carries on
   * from its chat apart from its own (`SessionHistory`), so each reader says
   * which it reads.
   */
  export function history({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<SessionHistory, Failure> {
    return read(chatId).map((chat) => historyView(chat, sessionId));
  }

  /**
   * The messages with the bytes their calls returned read back from the
   * chat's blobs, for a reader that sends or shows them: a model request
   * reads them for exactly the messages it sends.
   */
  export function withBytes({
    chatId,
    messages,
  }: {
    chatId: ChatId;
    messages: readonly SessionMessage.WithParts[];
  }): ResultAsync<SessionMessage.WithParts[], Failure> {
    return read(chatId).andThen((chat) =>
      ResultAsync.fromPromise(withBytesView(chat, messages), storageError),
    );
  }

  /**
   * The session as it was when one of its messages was edited, as
   * `developerHistory` reads the session.
   */
  export function versionHistory({
    chatId,
    edited,
    sessionId,
  }: {
    chatId: ChatId;
    edited: StoreId.Message;
    sessionId: StoreId.Session;
  }): ResultAsync<SessionMessage.WithParts[], Failure> {
    return read(chatId).andThen((chat) => {
      const version = asEarlierVersion(chat, sessionId, edited);
      return version
        ? okAsync(developerHistoryView(version, sessionId))
        : errAsync(missingVersion(chatId, edited));
    });
  }

  /**
   * An earlier version's transcript: the edited message and what followed
   * it, as `transcript` reads the session.
   */
  export function versionTranscript({
    chatId,
    edited,
    sessionId,
  }: {
    chatId: ChatId;
    edited: StoreId.Message;
    sessionId: StoreId.Session;
  }): ResultAsync<SessionMessage.WithParts[], Failure> {
    return read(chatId).andThen((chat) => {
      const version = asEarlierVersion(chat, sessionId, edited);
      return version
        ? ResultAsync.fromPromise(
            stepsView(version, sessionId, { bytes: false }).then((steps) =>
              mergeViews(conversationView(version, sessionId), steps).filter(
                ({ id }) => id >= edited,
              ),
            ),
            storageError,
          )
        : errAsync(missingVersion(chatId, edited));
    });
  }

  /**
   * That history with the parts kept for a developer alone, for what reads
   * beside the transcript and for what those parts remember of themselves.
   */
  export function developerHistory({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<SessionMessage.WithParts[], Failure> {
    return read(chatId).map((chat) => developerHistoryView(chat, sessionId));
  }

  /**
   * The ids of the session's own messages, oldest first: for a reader that
   * only has to place a message among them, or count them. A task's carry
   * none of its chat's, which is what tells an empty task from a started
   * one.
   */
  export function messageIds({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<StoreId.Message[], Failure> {
    return read(chatId).map((chat) =>
      messageIdsView(chat, sessionId, { inherited: false }),
    );
  }

  /**
   * The session's transcript as it stands: what the chat view draws for
   * everyone, the steps behind it, and the parts the running turn holds over
   * both, which is how a call still arriving is read.
   *
   * `only` reads the named messages alone, for a reader following a change
   * to them. `bytes` is for a reader that shows what a call returned, and
   * reads those bytes back from the blobs that hold them; a reader that does
   * not show them spends no read on one. `live: false` leaves the running
   * turn out, for a reader that keeps what it derives as though the records
   * said it. `earlierVersions` finds the messages of those too, for a reader
   * that names the ones it wants. `promptly` is for a reader the person is
   * waiting on: records that don't read within `RECORDS_READ_PROMPTLY_MS`
   * fail the read, which the reader can try again, and a blob not at hand
   * leaves its file out as one that could not be read.
   */
  export function transcript({
    bytes = false,
    chatId,
    earlierVersions = false,
    inherited,
    live = true,
    only,
    promptly = false,
    sessionId,
  }: {
    bytes?: boolean;
    chatId: ChatId;
    earlierVersions?: boolean;
    inherited?: boolean;
    live?: boolean;
    only?: ReadonlySet<StoreId.Message>;
    promptly?: boolean;
    sessionId: StoreId.Session;
  }): ResultAsync<SessionMessage.WithParts[], Failure> {
    return read(chatId, { promptly }).andThen((stored) => {
      const chat = earlierVersions
        ? withEarlierVersions(stored, sessionId)
        : stored;
      const options = { inherited, only };
      return ResultAsync.fromPromise(
        stepsView(chat, sessionId, { ...options, bytes, promptly }).then(
          (steps) =>
            mergeViews(
              conversationView(chat, sessionId, options),
              steps,
              // The running turn is this process's own memory, and stands over
              // what has been written.
              live ? liveView(chat, sessionId, { only }) : [],
            ),
        ),
        storageError,
      );
    });
  }

  /**
   * The device that wrote each message of the chat, by message id, every
   * session's together, so a task's inherited messages are named too. A
   * message only the running turn holds is this device's and has none.
   */
  export function writers({
    chatId,
  }: {
    chatId: ChatId;
  }): ResultAsync<ReadonlyMap<string, DeviceId>, Failure> {
    return read(chatId).map(
      (chat) =>
        new Map(chat.chat.sessions.flatMap(({ writtenBy }) => [...writtenBy])),
    );
  }

  /**
   * What the session's context meter shows: the input tokens the last reply
   * that reported any was built from, and the model that counted them.
   */
  export function contextTokens({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<ReturnType<typeof contextTokensView>, Failure> {
    return read(chatId).map((chat) => contextTokensView(chat, sessionId));
  }

  /** The hosts the session's browser has been on, oldest first: the sites its work used. */
  export function sites({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<string[], Failure> {
    return read(chatId).map((chat) => sitesView(chat, sessionId));
  }

  /** The hosts the chat's browser has been on in any of its sessions, its tasks' included. */
  export function chatSites({
    chatId,
  }: {
    chatId: ChatId;
  }): ResultAsync<string[], Failure> {
    return read(chatId).map(chatSitesView);
  }

  /**
   * The chat's sessions: its own conversation, and with
   * `includeChildSessions` the tasks it has started too.
   */
  export function sessions({
    chatId,
    includeChildSessions = false,
  }: {
    chatId: ChatId;
    includeChildSessions?: boolean;
  }): ResultAsync<Session.Type[], Failure> {
    return read(chatId).map((chat) =>
      listView(chat).filter((each) => includeChildSessions || !each.parentId),
    );
  }

  /**
   * The session with every message and every part it holds: what a saved or
   * copied transcript carries.
   */
  export function sessionWithMessages({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<Session.WithMessagesAndParts, Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      if (!found) {
        return errAsync(missingSession(chatId, sessionId));
      }
      return ResultAsync.fromPromise(
        everyMessageView(chat, sessionId).then((messages) => ({
          ...sessionOf(found),
          messages,
        })),
        storageError,
      );
    });
  }

  /**
   * The session's settings as they stand: the newest of each across every
   * device's settings file, with this device's writes still on their way
   * over them. The chat's own session's are the chat's (its model).
   */
  export function settings({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<FoldedSettings, Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(found.settings)
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /**
   * The session's newest stop, who asked for it and when, whether or not a
   * turn has started since: a reader that measures against its own idea of a
   * turn's start compares the time itself.
   */
  export function stopped({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<FoldedSession["stopped"], Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(found.stopped)
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /** Each device's newest stop of the session, oldest first, whichever turn it ended. */
  export function stops({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<NonNullable<FoldedSession["stops"]>, Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(found.stops ?? [])
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /**
   * What turns the session has had, on which device, and how each stands,
   * oldest first. None for a session the chat does not have.
   */
  export function turns({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<SessionTurn[], Failure> {
    return read(chatId).map((chat) => sessionTurns(chat.chat, sessionId));
  }

  /**
   * What the chat waits on the person for, each ask as it was last written,
   * and every answer to them from every device, in log order: what
   * `askStates` reads.
   */
  export function asks({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<Required<Pick<FoldedSession, "answers" | "asks">>, Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync({ answers: found.answers ?? [], asks: found.asks ?? [] })
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /**
   * What the chat's devices asked one another to do, each as last written,
   * with where it stands: the first answer of the device it names decides,
   * and that device's word that it is done with a turn it took comes with it.
   */
  export function deviceAsks({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<DeviceAskState[], Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(
            deviceAskStates(
              found.deviceAsks ?? [],
              found.deviceAnswers ?? [],
              found.deviceDones,
            ),
          )
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /** Each task list item ticked or unticked in the session's replies, as it stands. */
  export function ticks({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<FoldedTick[], Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(found.ticks ?? [])
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /** Each message card edited or reverted in the session's replies, as it stands. */
  export function cardEdits({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<FoldedCardEdit[], Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(found.cardEdits ?? [])
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /** The app version that began the session, from the header of its first log. */
  export function startedWithApp({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<string, Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(found.app)
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /**
   * The session as its callers have always read one: its title, the person's
   * marks, where its context window was reset and who stopped its turn.
   */
  export function session({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<Session.Type, Failure> {
    return read(chatId).andThen((chat) => {
      const found = chat.chat.sessions.find(({ id }) => id === sessionId);
      return found
        ? okAsync(sessionOf(found))
        : errAsync(missingSession(chatId, sessionId));
    });
  }

  /**
   * The chat's own session, its marks with it, as {@link session} reads it;
   * not found for a task's.
   */
  export function chatSession({
    chatId,
    sessionId,
  }: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }): ResultAsync<Session.Chat, Failure> {
    return session({ chatId, sessionId }).andThen((found) =>
      found.parentId === undefined
        ? okAsync(found)
        : errAsync(
            new TypedError.NotFound(
              `Session ${sessionId} of chat ${chatId} is a task's`,
            ),
          ),
    );
  }
}

/** What a read of a chat fails with. */
type Failure = TypedError.NotFound | TypedError.Parse | TypedError.Storage;

/**
 * How long a read the person is waiting on waits for a chat's records to
 * read from its folder. A folder a cloud service syncs can keep them by name
 * only, and they read once they have come down, which can be never while
 * the service is stuck.
 */
export const RECORDS_READ_PROMPTLY_MS = 8000;

/**
 * The chat as its records stand, with the writes still on their way to disk
 * over the fold and the running turn beside it. A process with no records in
 * place holds no chat at all, which every reader here is told rather than
 * left to assume. With `promptly`, records still reading after
 * `RECORDS_READ_PROMPTLY_MS` fail the read; their read goes on, and the
 * next read of the chat waits on it rather than starting another.
 */
function read(
  chatId: ChatId,
  { promptly = false }: { promptly?: boolean } = {},
): ResultAsync<ChatRead, Failure> {
  const records = writingChatRecords();
  if (!records) {
    return errAsync(
      new TypedError.Storage(`No records are in place to read chat ${chatId}`),
    );
  }
  const reading = records.read(chatId);
  return ResultAsync.fromPromise(
    promptly
      ? readWithin(
          reading,
          RECORDS_READ_PROMPTLY_MS,
          () =>
            new Error(
              `Chat ${chatId}'s records did not read within ${RECORDS_READ_PROMPTLY_MS} ms`,
            ),
        )
      : reading,
    storageError,
  );
}

function missingVersion(
  chatId: ChatId,
  edited: StoreId.Message,
): TypedError.NotFound {
  return new TypedError.NotFound(
    `Chat ${chatId} has no earlier version at ${edited}`,
  );
}

function missingSession(
  chatId: ChatId,
  sessionId: StoreId.Session,
): TypedError.NotFound {
  return new TypedError.NotFound(`Chat ${chatId} has no session ${sessionId}`);
}

function storageError(error: unknown): TypedError.Storage {
  return new TypedError.Storage(
    error instanceof Error ? error.message : String(error),
    { cause: error },
  );
}
