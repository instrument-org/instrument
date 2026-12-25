import fs from "node:fs/promises";
import { type Stopper } from "../../schemas/stop-notice";
import path from "node:path";
import { isMainThread } from "node:worker_threads";
import { isEqual, noop } from "radashi";

import {
  CUT_OFF_TOOL_CALL_ERROR_TEXT,
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  type AnswerGiven,
  type AnswerRef,
  type AskAnswer,
  type AskRecord,
} from "../../schemas/ask";
import {
  type DeviceAnswer,
  type DeviceAnswerGiven,
  type DeviceAsk,
} from "../../schemas/device-ask";
import {
  type ChecklistTick,
  type FoldedTick,
  tickKey,
} from "../../schemas/checklist-tick";
import {
  cardEditKey,
  type FoldedCardEdit,
  type MessageCardEdit,
} from "../../schemas/message-card-edit";
import { type Session } from "../../schemas/session";
import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { startsTurn } from "../chat/starts-turn";
import { isDeveloperNotePart } from "../data-part-visibility";
import { getCurrentDate } from "../get-current-date";
import { isToolPart } from "../is-tool-part";
import { publisher } from "../../rpc/publisher";
import { recordChanged, recordMessageChanged } from "../record-changes";
import { chatDir } from "../record-folders";
import { getWorkspaceConfig } from "../workspace-config";
import { isArriving } from "./arriving";
import { blobPath, readBlobPromptly, writeBlob } from "./blobs";
import { type DeviceId } from "./device-id";
import { writingChatRecords } from "./installed-records";

export { installChatRecords, writingChatRecords } from "./installed-records";
import { settingsFileName, parseRecordFileName } from "./file-names";
import {
  ChatFold,
  type FoldedChat,
  type FoldedSettings,
  type FoldedSession,
} from "./fold";
import {
  type LogWriter,
  type SettingsWriter,
  openLog,
  openSettingsFile,
} from "./open-log";
import { keepOwnLogCursor, ownLogCursor } from "./own-log-cursors";
import { type LoadBlob, partToRecord } from "./part-blobs";
import { localPart, portablePart } from "./part-paths";
import {
  type LogRecord,
  messageToRecord,
  type SettingField,
  type SettingRecord,
  type SessionHeader,
} from "./record";
import { type Unsequenced } from "./record-writer";
import { type TurnOutcome, type TurnRecord } from "./recorded-turns";
import { inRunOrder } from "./run-order";
import { sessionOf } from "./session-of";
import { sessionTurns } from "./session-turns";
import { type SessionStop, standingStop } from "./standing-stop";

/**
 * A chat's records as this process writes and reads them: one service per
 * process, on the main thread, the only writer of this device's logs and
 * settings files.
 *
 * Each chat it has open is folded once from its folder, and kept current
 * by its own appends. A write is queued in the same tick it is asked for,
 * so a read right after it sees it, and lands in the fold once its line is
 * in the file; until then it is pending. Reads are the fold with the
 * pending writes over it, plus what the running turn holds in memory and
 * never writes (`live`).
 *
 * - A write's promise settles once its line is in the file, and for a
 *   commit point (a user message, a tool call about to run or done, a
 *   finished step) once the file is synced too. A write that fails is
 *   dropped from what reads see, and its promise rejects with why.
 * - A chat is held in memory while anything pins it (`open`), and a few
 *   more stay after their last release, the least recently used going
 *   first. One with writes under way or a turn in memory always stays.
 * - The first time this process opens a chat, the calls this device left
 *   in flight and the step it left unfinished are settled as interrupted:
 *   no turn of this process can own them yet.
 * - Every write says what it changed through `record.changed`, as it is
 *   queued; a turn in memory says so at most every 100 ms.
 */

/** What starting a session writes in its log's header. */
export interface SessionStart {
  createdAt: Date;
  forkedAt?: StoreId.Message;
  handle?: string;
  id: StoreId.Session;
  parent?: StoreId.Session;
  startedAs?: string;
}

/** What a session starts with besides its header. */
export interface SessionCarried {
  /** The boundary it carries on from: a task's, its chat's. */
  rollover?: {
    after: StoreId.Message;
    usableTokens?: number | undefined;
    windows?: Session.RolloverWindows | undefined;
  };
  stoppedBy?: Stopper;
}

/** One of a session's settings: a field and what it is now. */
export type SettingChange<R = SettingRecord> = R extends SettingRecord
  ? Pick<R, "field" | "value">
  : never;

/** What a session's running turn holds that is never written. */
export interface LiveTurn {
  /** The reply under way, as it stands. */
  message?: SessionMessage.Type;
  /** Parts still streaming in, and calls whose input is still arriving, by id. */
  parts: ReadonlyMap<string, SessionMessagePart.Type>;
}

/** A session's running turn, as its writer holds it. */
export interface Live {
  /**
   * Ends one reply of the turn, or with no id the whole turn, writing
   * whatever it still holds as cut off: the words a reply had reached, and a
   * call whose input never finished arriving, as interrupted. A reply that
   * settled everything has nothing to write here.
   */
  clear(messageId?: StoreId.Message): Promise<void>;
  /** Takes a part out of the turn's memory, for one appended another way. */
  forget(partId: StoreId.Part): void;
  setMessage(message: SessionMessage.Type): void;
  setPart(part: SessionMessagePart.Type): void;
  /** Takes a part out of the turn's memory and appends it as settled. */
  settle(part: SessionMessagePart.Type): Promise<void>;
}

/** A chat as one read found it, for the views to be drawn from. */
export interface ChatRead {
  /** The fold, with the writes still on their way to disk over it. */
  chat: FoldedChat;
  /** Each session's running turn. */
  live: ReadonlyMap<StoreId.Session, LiveTurn>;
  /** Reads a blob the chat's records name. */
  load: LoadBlob;
  /**
   * Reads a blob for a reader the person is waiting on, refusing one not on
   * this computer to read at once (`readBlobPromptly`).
   */
  loadPromptly: LoadBlob;
}

/** Lets go of a chat `open` pinned. */
export type Release = () => void;

export interface ChatRecordsOptions {
  /** The app version a log this process starts names. */
  app: string;
  device: DeviceId;
  /** A chat's record folder. */
  dirOf: (chatId: ChatId) => string;
  /**
   * Whether commit points sync the file. Off only where nothing has to
   * survive a power cut (tests).
   */
  fsync?: boolean;
  /** How many chats nothing pins stay folded, at most. */
  keepUnpinned?: number;
  /**
   * How many bytes of record files the chats nothing pins stay folded from,
   * at most; the chat used last stays folded whatever its size.
   */
  keepUnpinnedBytes?: number;
  now?: () => Date;
  /** Told of what fails where no caller is waiting: a sweep's writes, a sync on the way out. */
  onError?: (error: unknown) => void;
  /** Told once of each damaged file, or place in one, of a chat's records that could not be read. None tells `onError`. */
  onUnread?: (error: Error, chatId: ChatId) => void;
  /**
   * The workspace's folder on this computer, which a part's paths into it
   * are kept by their place in (`part-paths.ts`). None keeps every path as
   * it is given.
   */
  workspaceRoot?: string;
}

/**
 * How long a blob read for a reader the person is waiting on may take
 * before the part shows without it.
 */
export const BLOB_READ_PROMPTLY_MS = 3000;

/** How often a turn in memory says it changed, at most. */
const LIVE_PUBLISH_MS = 100;

/**
 * Enough for every chat open in a window's tabs to stay folded, so going
 * back to one reads nothing from disk: most chats' records are tens of
 * kilobytes, and a fold of the longest takes tens of milliseconds.
 */
const KEEP_UNPINNED = 32;

/** About what four of the longest chats' records come to. */
const KEEP_UNPINNED_BYTES = 32 * 1024 * 1024;

type LogBody = Unsequenced<Exclude<LogRecord, SessionHeader>>;

interface Queued<T> {
  ticket: number;
  value: T;
}

/** What is queued for a session and not yet in the fold. */
interface PendingSession {
  /** The newest `at` of its queued log records, in ms. */
  at: number;
  header?: Queued<SessionStart & { app: string; at: Date }>;
  settings: Map<SettingField, Queued<Unsequenced<SettingRecord>>>;
  messages: Map<StoreId.Message, Queued<SessionMessage.Type>>;
  parts: Map<StoreId.Part, Queued<SessionMessagePart.Type>>;
  retracted: Map<StoreId.Message, number>;
  rollover?: Queued<NonNullable<FoldedSession["rollover"]>>;
  sites?: Queued<string[]>;
  stopped?: Queued<SessionStop>;
  /** By ticket, in the order they were queued. */
  turnRecords: Map<number, TurnRecord>;
  asks: Map<string, Queued<AskRecord>>;
  deviceAsks: Map<string, Queued<DeviceAsk>>;
  /** By ticket, in the order they were queued. */
  deviceAnswers: Map<number, DeviceAnswerGiven>;
  /** By ticket, in the order they were queued. */
  answers: Map<number, AskAnswer>;
  /** By item (`tickKey`), the newest standing. */
  ticks: Map<string, Queued<FoldedTick>>;
  /** By card (`cardEditKey`), the newest standing. */
  cardEdits: Map<string, Queued<FoldedCardEdit>>;
}

/** One file this process appends to, and how far its writes reach. */
interface FileState<W> {
  /** Where the newest write to the file ended. */
  end: number;
  /** The file's name, once it is known: a log's is chosen as it opens. */
  name?: string;
  writer: Promise<W>;
}

interface OpenChat {
  catchingUp: Map<string, Promise<unknown>>;
  /** Each file's queue of records still being made ready, so lines go in in call order. */
  chains: Map<string, Promise<unknown>>;
  dir: string;
  fold: ChatFold;
  id: ChatId;
  logs: Map<StoreId.Session, FileState<LogWriter>>;
  settings?: FileState<SettingsWriter>;
  pending: Map<StoreId.Session, PendingSession>;
  /**
   * Sessions whose log this device opens again before its next write to it,
   * since another device's records of them were folded in after it opened.
   */
  reopen: Set<StoreId.Session>;
  writes: Set<Promise<unknown>>;
}

interface ChatEntry {
  /** When it was last used, by a count that only goes up. */
  lastUsed: number;
  open?: OpenChat;
  pins: number;
  ready?: Promise<OpenChat>;
  /** Calls queued behind the chat's first fold. */
  waiting: number;
}

interface LiveThrottle {
  changed: Set<StoreId.Message>;
  published: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class ChatRecords {
  readonly device: DeviceId;
  readonly #app: string;
  #chats = new Map<ChatId, ChatEntry>();
  readonly #dirOf: (chatId: ChatId) => string;
  #disposed = false;
  readonly #fsync: boolean;
  readonly #keepUnpinned: number;
  readonly #keepUnpinnedBytes: number;
  #live = new Map<ChatId, Map<StoreId.Session, LiveState>>();
  readonly #now: () => Date;
  readonly #onError: (error: unknown) => void;
  readonly #onUnread: (error: Error, chatId: ChatId) => void;
  /** Chats being trashed, which take no reads or writes (`refuse`). */
  #refused = new Set<ChatId>();
  /** Chats whose interrupted calls this process has settled. */
  #swept = new Set<ChatId>();
  #throttles = new Map<string, LiveThrottle>();
  #ticket = 0;
  /** What `onUnread` was told of, by folder, file and what was wrong. */
  readonly #unreadTold = new Set<string>();
  #uses = 0;
  readonly #workspaceRoot: string | undefined;

  constructor({
    app,
    device,
    dirOf,
    fsync = true,
    keepUnpinned = KEEP_UNPINNED,
    keepUnpinnedBytes = KEEP_UNPINNED_BYTES,
    now = getCurrentDate,
    onError = noop,
    onUnread = onError,
    workspaceRoot,
  }: ChatRecordsOptions) {
    this.#workspaceRoot = workspaceRoot;
    this.#app = app;
    this.device = device;
    this.#dirOf = dirOf;
    this.#fsync = fsync;
    this.#keepUnpinned = keepUnpinned;
    this.#keepUnpinnedBytes = keepUnpinnedBytes;
    this.#now = now;
    this.#onError = onError;
    this.#onUnread = onUnread;
  }

  /**
   * A fold that reads a part's paths into the workspace and the chat's
   * record folder (`dir`) as this computer's, and reports what of the chat
   * it could not read, once per process: a line that begins inside a record
   * (a read handed bytes from the middle of one), which loses that record,
   * and a log with no header of its own, which loses the whole log. A header
   * another build wrote in a shape of its own is no damage.
   */
  #newFold(dir: string): ChatFold {
    const root = this.#workspaceRoot;
    return new ChatFold({
      onMidRecord: (name, offset) => {
        this.#tellUnread(
          dir,
          `Chat records: ${name} has a line at byte ${offset} that begins inside a record, which was not read`,
        );
      },
      onRefused: (name, reason) => {
        if (reason !== "unknown-session-header") {
          this.#tellUnread(
            dir,
            `Chat records: ${name} was not read, ${reason}`,
          );
        }
      },
      ...(root !== undefined && {
        readPart: (part) => localPart(part, root, dir),
      }),
    });
  }

  #tellUnread(dir: string, message: string): void {
    const key = `${dir}\0${message}`;
    if (this.#unreadTold.has(key)) {
      return;
    }
    this.#unreadTold.add(key);
    const chatId = ChatIdSchema.safeParse(path.basename(dir));
    if (chatId.success) {
      this.#onUnread(new Error(message), chatId.data);
    } else {
      this.#onError(new Error(message));
    }
  }

  /** Folds the chat if it is not yet, and keeps it until released. */
  async open(chatId: ChatId): Promise<Release> {
    const entry = this.#entry(chatId);
    entry.pins += 1;
    try {
      await this.#with(chatId, noop);
    } catch (error) {
      entry.pins -= 1;
      throw error;
    }
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      entry.pins -= 1;
      this.#trim();
    };
  }

  /**
   * Lets the chat go once its writes have landed and synced: for a chat
   * being trashed, or one whose folder is no longer one. A write after it
   * folds the chat again from its folder.
   */
  async close(chatId: ChatId): Promise<void> {
    this.#live.delete(chatId);
    this.#stopThrottles(chatId);
    const entry = this.#chats.get(chatId);
    this.#chats.delete(chatId);
    const chat = entry && (entry.open ?? (await entry.ready?.catch(noop)));
    if (chat) {
      await settled(chat);
      await this.#commitAll(chat);
    }
  }

  /**
   * Lets the chat go as `close` does, then refuses every read and write of
   * it until the returned release: for a chat whose folder is on its way to
   * the trash, which a late write would otherwise make again.
   */
  async refuse(chatId: ChatId): Promise<() => void> {
    this.#refused.add(chatId);
    await this.close(chatId);
    return () => {
      this.#refused.delete(chatId);
    };
  }

  /** Lands and syncs every chat's writes, and takes no more. */
  async dispose(): Promise<void> {
    this.#disposed = true;
    for (const chatId of this.#live.keys()) {
      this.#stopThrottles(chatId);
    }
    this.#live.clear();
    const entries = [...this.#chats.values()];
    this.#chats.clear();
    await Promise.all(
      entries.map(async (entry) => {
        const chat = entry.open ?? (await entry.ready?.catch(noop));
        if (chat) {
          await settled(chat);
          await this.#commitAll(chat);
        }
      }),
    );
  }

  /**
   * Waits until every write of the chat already asked for has landed or
   * failed, so whatever reads the chat next finds them in its files. Writes
   * asked for after the call are not waited for.
   */
  async landed(chatId: ChatId): Promise<void> {
    const entry = this.#chats.get(chatId);
    const chat = entry && (entry.open ?? (await entry.ready?.catch(noop)));
    if (chat) {
      await Promise.allSettled(chat.writes);
    }
  }

  /**
   * Whether the chat has records written here that are not yet in its
   * files: a read of it then has them over what its files say.
   */
  isWriting(chatId: ChatId): boolean {
    const chat = this.#chats.get(chatId)?.open;
    return chat !== undefined && chat.pending.size > 0;
  }

  /**
   * How far the chat as held here has read each of its files, or nothing
   * for a chat not held, which a read folds from its files as they are.
   */
  readTo(chatId: ChatId): Map<string, number> | undefined {
    return this.#chats.get(chatId)?.open?.fold.readTo();
  }

  /** The chat as it stands: its fold with what is pending over it, and its running turns. */
  read(chatId: ChatId): Promise<ChatRead> {
    return this.#with(chatId, (chat) => ({
      chat: this.#asRead(chat),
      live: this.#liveOf(chatId),
      load: (name) => fs.readFile(blobPath(chat.dir, name)),
      loadPromptly: (name) =>
        readBlobPromptly(chat.dir, name, BLOB_READ_PROMPTLY_MS),
    }));
  }

  /**
   * Folds in what other devices' files of the chat have gained since this
   * process folded it, for a chat held in memory: one that is not is folded
   * from its folder the next time it is read, so there is nothing to catch
   * up. A file of another device's that grew has only its new bytes folded.
   * One replaced, which no longer has there the bytes last folded of it (its
   * device settled what an older build wrote in its place, a sync engine put
   * another version back), has the chat folded again from its folder.
   * One that went keeps what was folded of it: a sync engine evicting a file
   * to a placeholder takes it away until it is read again, and what it held
   * is still the chat's. This device's own files are its writes' to keep
   * current, but for one the fold never read and no log here is open on,
   * which the copier took in from the workspace folder (a restore), folded
   * whole. Answers whether the chat was held.
   *
   * A session that changed has this device's log of it opened again before
   * the next write to it, behind the writes already queued, so a log that
   * carries on after another device's records starts anew saying so
   * (`openLog`).
   */
  async catchUp(chatId: ChatId): Promise<boolean> {
    const chat = this.#chats.get(chatId)?.open;
    if (!chat || this.#disposed) {
      return false;
    }
    const before = new Map(
      chat.fold.chat().sessions.map((session) => [session.id, session]),
    );
    const others = (await recordFiles(chat.dir)).filter((name) => {
      const parsed = parseRecordFileName(name);
      if (parsed?.device !== this.device) {
        return true;
      }
      // This device's file that arrived behind its writes' back (the copier
      // taking it in): one the fold never read and no log here is open on.
      return (
        chat.fold.cursor(name).offset === 0 &&
        (parsed.copy !== undefined ||
          parsed.kind !== "log" ||
          !chat.logs.has(parsed.session))
      );
    });
    let refold = false;
    for (const name of others) {
      if (refold) {
        break;
      }
      refold = (await grownInto(chat, name)) === "replaced";
    }
    if (refold) {
      const fold = this.#newFold(chat.dir);
      for (const name of await recordFiles(chat.dir)) {
        fold.add(name, await fs.readFile(path.join(chat.dir, name)), 0);
      }
      chat.fold = fold;
    }
    for (const session of chat.fold.chat().sessions) {
      if (before.get(session.id) !== session && chat.logs.has(session.id)) {
        chat.reopen.add(session.id);
      }
    }
    return true;
  }

  /**
   * Starts a session: its log's header, then the boundary it carries on
   * from (a task's, its chat's) and the stop it starts with, when given. A
   * session the chat already has, from this device or another, is left as
   * it is, and its settings are each written by `setting`.
   */
  async startSession(
    chatId: ChatId,
    start: SessionStart,
    { rollover, stoppedBy }: SessionCarried = {},
  ): Promise<void> {
    if (!(await this.#start(chatId, start))) {
      return;
    }
    if (rollover) {
      await this.rollover(
        chatId,
        start.id,
        rollover.after,
        rollover.usableTokens,
        rollover.windows,
      );
    }
    if (stoppedBy !== undefined) {
      await this.stopped(chatId, start.id, stoppedBy);
    }
  }

  /** Writes a session's header; false for a session the chat already has. */
  #start(chatId: ChatId, start: SessionStart): Promise<boolean> {
    return this.#with(chatId, (chat) => {
      if (knows(chat, start.id)) {
        return false;
      }
      const ticket = this.#nextTicket();
      const at = this.#now();
      const pending = pendingOf(chat, start.id);
      pending.at = Math.max(pending.at, at.getTime());
      pending.header = { ticket, value: { ...start, app: this.#app, at } };
      recordChanged(chat.id, "session");
      const file = this.#logFile(chat, start.id);
      const started = file.writer
        .then(() => caughtUp(chat, file))
        .finally(() => {
          unhold(chat, start.id, (session) => {
            if (session.header?.ticket === ticket) {
              delete session.header;
            }
          });
        });
      return this.#track(chat, started).then(() => true);
    });
  }

  appendMessage(chatId: ChatId, message: SessionMessage.Type): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#message(chat, message, isCommitMessage(message)),
    );
  }

  /**
   * A message and its parts, which every read sees together: one write to
   * the log, so one that fails (a full disk, a picture that could not be
   * kept) leaves nothing of the message rather than a message without its
   * words.
   */
  appendMessageWithParts(
    chatId: ChatId,
    { parts, ...message }: SessionMessage.WithParts,
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const strays = parts.filter(
        (part) =>
          part.metadata.sessionId !== message.metadata.sessionId ||
          part.metadata.messageId !== message.id,
      );
      if (strays.length > 0) {
        throw new Error(
          `Parts ${strays.map((part) => part.metadata.id).join(", ")} are not message ${message.id}'s`,
        );
      }
      return this.#logTogether(
        chat,
        message.metadata.sessionId,
        [
          this.#messageRecord(chat, message),
          ...parts.map((part) => this.#partRecord(chat, part)),
        ],
        isCommitMessage(message) || parts.some((part) => isCommitPart(part)),
      );
    });
  }

  appendPart(chatId: ChatId, part: SessionMessagePart.Type): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#part(chat, part, isCommitPart(part)),
    );
  }

  /**
   * Hands `updater` the part as it stands, pending writes and the running
   * turn included, and writes what it gives back, in the same tick: two
   * updates asked for together each build on the other, so a guard in the
   * second sees the first. A part given back unchanged writes nothing, and a
   * result still arriving goes to the turn's memory rather than to a record,
   * so an output a tool offered before its own is shown without being
   * written. Answers with the part as it then is, or nothing for a part the
   * chat does not have.
   */
  updatePart(
    chatId: ChatId,
    ids: {
      messageId: StoreId.Message;
      partId: StoreId.Part;
      sessionId: StoreId.Session;
    },
    updater: (part: SessionMessagePart.Type) => SessionMessagePart.Type,
  ): Promise<SessionMessagePart.Type | undefined> {
    return this.#with(chatId, (chat) => {
      const current = currentPart(chat, this.#live.get(chatId), ids);
      if (!current) {
        return undefined;
      }
      const next = updater(current);
      if (next === current) {
        return current;
      }
      if (isArriving(next)) {
        this.live(chatId, ids.sessionId).setPart(next);
        return next;
      }
      // Queued first, then the turn's copy goes: the part is in one of the
      // two at every moment, and the arriving copy stops being drawn over the
      // one that settled. Without the second line a part this turn offered
      // before its own result keeps winning every read until the turn ends.
      const written = this.#part(chat, next, isCommitPart(next));
      this.live(chatId, ids.sessionId).forget(ids.partId);
      return written.then(() => next);
    });
  }

  /**
   * Takes messages and their parts out of the session; their ids are never
   * used again. `edited` is the message the person edited, when that is why,
   * which keeps them as an earlier version.
   */
  retract(
    chatId: ChatId,
    sessionId: StoreId.Session,
    messages: StoreId.Message[],
    edited?: StoreId.Message,
  ): Promise<void> {
    if (messages.length === 0) {
      return Promise.resolve();
    }
    return this.#with(chatId, (chat) => {
      const at = this.#now();
      return this.#log(chat, sessionId, {
        at,
        changed: () => {
          for (const id of messages) {
            recordMessageChanged(chat.id, { id, removed: true, sessionId });
          }
        },
        hold: (session, ticket) => {
          for (const id of messages) {
            session.retracted.set(id, ticket);
          }
          return (held) => {
            for (const id of messages) {
              if (held.retracted.get(id) === ticket) {
                held.retracted.delete(id);
              }
            }
          };
        },
        record: () => ({
          t: "retract",
          at,
          messages,
          ...(edited !== undefined && { edited }),
        }),
      });
    });
  }

  /**
   * Where the session's context window was last reset, and whether that
   * holds for each model asked since.
   */
  rollover(
    chatId: ChatId,
    sessionId: StoreId.Session,
    after: StoreId.Message,
    usableTokens?: number,
    windows?: Session.RolloverWindows,
  ): Promise<void> {
    const value = {
      after,
      ...(usableTokens !== undefined && { usableTokens }),
      ...(windows !== undefined && { windows }),
    };
    return this.#with(chatId, (chat) => {
      const at = this.#now();
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.rollover = { ticket, value };
          return (held) => {
            if (held.rollover?.ticket === ticket) {
              delete held.rollover;
            }
          };
        },
        record: () => ({ t: "rollover", at, ...value }),
      });
    });
  }

  /**
   * Who stopped the session's turn; it holds until a turn starts after it.
   * A stop by the same stopper the session already reads with, one that
   * still holds or was made from `asked` on, is this stop, and nothing is
   * written. Checked in the same tick that queues the record, against what
   * is queued too, so two callers recording one stop leave one record
   * whichever comes first.
   */
  stopped(
    chatId: ChatId,
    sessionId: StoreId.Session,
    by: Stopper,
    /** When the stop was asked for, where that was before now. */
    asked?: Date,
    {
      endsTurn = true,
    }: {
      /** Whether it ends this device's own turn, which it then names. */
      endsTurn?: boolean;
    } = {},
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const asRead = this.#asRead(chat);
      const read = asRead.sessions.find(({ id }) => id === sessionId);
      if (
        read &&
        (sessionOf(read).stoppedBy === by ||
          (asked !== undefined &&
            [
              read.stopped,
              read.stops?.find(({ device }) => device === this.device),
            ].some((known) => known?.by === by && known.at >= asked)))
      ) {
        return undefined;
      }
      const at = asked ?? this.#now();
      const turn = endsTurn
        ? sessionTurns(asRead, sessionId).findLast(
            ({ device }) => device === this.device,
          )?.message
        : undefined;
      const stop = { at, by, ...(turn === undefined ? {} : { turn }) };
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.stopped = {
            ticket,
            value: { ...stop, device: this.device },
          };
          return (held) => {
            if (held.stopped?.ticket === ticket) {
              delete held.stopped;
            }
          };
        },
        record: () => ({ t: "stop", ...stop }),
      });
    });
  }

  /**
   * That a turn of this device's began in the session, for what `after`, the
   * message it answers up to, brought: the message that started a turn last
   * by then, which a Try again names once more. `ask` is the turn ask it
   * runs for, where the message doesn't say.
   *
   * Not a commit point: the message is already synced, and the turn's first
   * finished step or call syncs the same file. A power cut before that
   * leaves the message with no turn, which is as far as it had got.
   */
  turnBegan(
    chatId: ChatId,
    sessionId: StoreId.Session,
    { after, ask }: { after: StoreId.Message; ask?: string | undefined },
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const read = this.#asRead(chat).sessions.find(
        ({ id }) => id === sessionId,
      );
      const messages = read?.messages ?? [];
      const opener = messages
        .slice(0, messages.findIndex(({ id }) => id === after) + 1)
        .findLast(startsTurn);
      // Another device's notes name an ask of that device.
      const askedOf =
        opener?.role === "user" &&
        read?.writtenBy.get(opener.id) === this.device
          ? opener.metadata.turnAsk
          : undefined;
      const runsFor = ask ?? askedOf;
      return this.#turn(chat, sessionId, {
        ...(runsFor === undefined ? {} : { ask: runsFor }),
        at: this.#now(),
        t: "turnBegan",
        turn: opener?.id ?? after,
      });
    });
  }

  /**
   * That this device's turn of the session ended, and how. Nothing where it
   * has none open, so whatever ends a turn can say so without asking whether
   * something else already did.
   *
   * A commit point, once per turn: nothing after it syncs the file, and a
   * turn whose end a power cut took reads as cut off, which tells a chat
   * that a task it was told had finished did not.
   */
  turnEnded(
    chatId: ChatId,
    sessionId: StoreId.Session,
    how: TurnOutcome,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#endTurn(chat, sessionId, how, { commit: true }),
    );
  }

  #endTurn(
    chat: OpenChat,
    sessionId: StoreId.Session,
    how: TurnOutcome,
    { commit }: { commit: boolean },
  ): Promise<void> | undefined {
    const last = this.#asRead(chat)
      .sessions.find(({ id }) => id === sessionId)
      ?.turnRecords?.findLast(({ device }) => device === this.device);
    return last?.t === "turnBegan"
      ? this.#turn(
          chat,
          sessionId,
          { at: this.#now(), how, t: "turnEnded", turn: last.turn },
          commit,
        )
      : undefined;
  }

  #turn(
    chat: OpenChat,
    sessionId: StoreId.Session,
    record: Unsequenced<Extract<LogRecord, { t: TurnRecord["t"] }>>,
    commit = false,
  ): Promise<void> {
    return this.#log(
      chat,
      sessionId,
      {
        at: record.at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.turnRecords.set(ticket, { ...record, device: this.device });
          return (held) => {
            held.turnRecords.delete(ticket);
          };
        },
        record: () => record,
      },
      commit,
    );
  }

  /** The chat as a read of its records finds it, with what is queued over it. */
  #asRead(chat: OpenChat): FoldedChat {
    return withPending(chat.fold.chat(), chat.pending, chat.id, this.device);
  }

  /** The hosts the session's browser has been on, the whole list. */
  sites(
    chatId: ChatId,
    sessionId: StoreId.Session,
    visited: string[],
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const at = this.#now();
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.sites = { ticket, value: visited };
          return (held) => {
            if (held.sites?.ticket === ticket) {
              delete held.sites;
            }
          };
        },
        record: () => ({ t: "sites", at, visited }),
      });
    });
  }

  /** Something this device asks another device to do, whole, as it has it now. */
  deviceAsk(
    chatId: ChatId,
    sessionId: StoreId.Session,
    ask: DeviceAsk,
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const at = this.#now();
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.deviceAsks.set(ask.id, { ticket, value: ask });
          return (held) => {
            if (held.deviceAsks.get(ask.id)?.ticket === ticket) {
              held.deviceAsks.delete(ask.id);
            }
          };
        },
        record: () => ({ t: "deviceAsk", at, ask }),
      });
    });
  }

  /** This device's answer to an ask that names it, written once, before it acts. */
  deviceAnswer(
    chatId: ChatId,
    sessionId: StoreId.Session,
    answer: DeviceAnswer,
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const at = this.#now();
      const value: DeviceAnswerGiven = { ...answer, at, device: this.device };
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.deviceAnswers.set(ticket, value);
          return (held) => {
            held.deviceAnswers.delete(ticket);
          };
        },
        record: () => ({ t: "deviceAnswer", at, ...answer }),
      });
    });
  }

  /** An ask whole, as this device, the one it belongs to, has it now. */
  ask(
    chatId: ChatId,
    sessionId: StoreId.Session,
    ask: AskRecord,
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const at = this.#now();
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.asks.set(ask.id, { ticket, value: ask });
          return (held) => {
            if (held.asks.get(ask.id)?.ticket === ticket) {
              held.asks.delete(ask.id);
            }
          };
        },
        record: () => ({ t: "ask", at, ask }),
      });
    });
  }

  /**
   * This device's answer to an ask, whichever device it belongs to, or its
   * Stop. Answers who gave it and when, the answer's identity.
   */
  async answer(
    chatId: ChatId,
    sessionId: StoreId.Session,
    answer: { ask: string; given: AnswerGiven },
  ): Promise<AnswerRef> {
    let ref: AnswerRef | undefined;
    await this.#with(chatId, (chat) => {
      const at = this.#now();
      const value: AskAnswer = { ...answer, at, device: this.device };
      ref = { at, device: this.device };
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.answers.set(ticket, value);
          return (held) => {
            held.answers.delete(ticket);
          };
        },
        record: () => ({
          t: "answer",
          at,
          ask: answer.ask,
          given: answer.given,
        }),
      });
    });
    if (ref === undefined) {
      throw new Error(`No answer was written to chat ${chatId}`);
    }
    return ref;
  }

  /** The person ticking or unticking an item of a task list in a reply. */
  async tick(
    chatId: ChatId,
    sessionId: StoreId.Session,
    tick: ChecklistTick,
  ): Promise<void> {
    await this.#with(chatId, (chat) => {
      const at = this.#now();
      const key = tickKey(tick);
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.ticks.set(key, { ticket, value: { ...tick, at } });
          return (held) => {
            if (held.ticks.get(key)?.ticket === ticket) {
              held.ticks.delete(key);
            }
          };
        },
        record: () => ({ t: "tick", at, ...tick }),
      });
    });
  }

  /** The person editing a message card in a reply, or reverting it. */
  async cardEdit(
    chatId: ChatId,
    sessionId: StoreId.Session,
    edit: MessageCardEdit,
  ): Promise<void> {
    await this.#with(chatId, (chat) => {
      const at = this.#now();
      const key = cardEditKey(edit);
      return this.#log(chat, sessionId, {
        at,
        changed: () => recordChanged(chat.id, "session"),
        hold: (session, ticket) => {
          session.cardEdits.set(key, { ticket, value: { ...edit, at } });
          return (held) => {
            if (held.cardEdits.get(key)?.ticket === ticket) {
              held.cardEdits.delete(key);
            }
          };
        },
        record: () => ({ t: "cardEdit", at, ...edit }),
      });
    });
  }

  /**
   * One of a session's settings, in this device's settings file. A value the
   * session already has writes nothing, so it keeps the moment it was first
   * set.
   */
  setting(
    chatId: ChatId,
    sessionId: StoreId.Session,
    change: SettingChange,
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      requireSession(chat, sessionId);
      const current =
        chat.pending.get(sessionId)?.settings.get(change.field)?.value ??
        foldedSession(chat, sessionId)?.settings[change.field];
      if (current && isEqual(current.value, change.value)) {
        return undefined;
      }
      const ticket = this.#nextTicket();
      const record: Unsequenced<SettingRecord> = {
        ...change,
        // Newer than the value it replaces, even when that one came from a
        // computer whose clock runs ahead, or the fold keeps the old one.
        at: new Date(
          Math.max(
            this.#now().getTime(),
            current ? current.at.getTime() + 1 : 0,
          ),
        ),
        device: this.device,
        session: sessionId,
        t: "set",
      };
      pendingOf(chat, sessionId).settings.set(change.field, {
        ticket,
        value: record,
      });
      recordChanged(chat.id, "session");
      const file = this.#settingsFile(chat);
      const written = this.#append(
        chat,
        "settings",
        file,
        (writer) => Promise.resolve({ written: writer.append(record) }),
        false,
      );
      return this.#track(
        chat,
        this.#landed(chat, sessionId, written, {
          changed: () => recordChanged(chat.id, "session"),
          release: (held) => {
            if (held.settings.get(change.field)?.ticket === ticket) {
              held.settings.delete(change.field);
            }
          },
        }),
      );
    });
  }

  /**
   * That the person deleted the chat, in its own session's log, with what
   * this device had read of the session: every write here landed, every file
   * caught up on, and what that comes to taken in the tick the record is
   * queued. A message or a put back that comes in after it is one the delete
   * had not read, and keeps the chat listed (`deletion.ts`).
   *
   * Resolves once the line is synced, and rejects where it was not written,
   * so the chat is deleted when this says so and not before. The `archived`
   * line it names, which older builds go by, is written after it: where that
   * one fails the chat is deleted all the same.
   */
  async deleted(chatId: ChatId, sessionId: StoreId.Session): Promise<void> {
    await this.landed(chatId);
    await this.catchUp(chatId);
    await this.#with(chatId, async (chat) => {
      const standing = this.#archivedIn(chat, sessionId);
      const at = this.#now();
      const archived =
        standing?.value === true
          ? { at: standing.at, wrote: false }
          : { at: newerThan(at, standing?.at), wrote: true };
      const read = chat.fold.seqsRead(sessionId);
      await this.#log(chat, sessionId, {
        changed: noop,
        commit: true,
        hold: () => noop,
        record: () => ({ t: "delete", at, archived, read }),
      });
      if (archived.wrote) {
        await this.#archive(chat, sessionId, { at: archived.at, value: true });
      }
    });
  }

  /**
   * That the person put the deleted chat back, in its own session's log,
   * then an `archived` line for older builds unless the person had archived
   * the chat before it was deleted. Resolves once the record is synced, and
   * rejects where it was not written.
   */
  async putBack(chatId: ChatId, sessionId: StoreId.Session): Promise<void> {
    await this.landed(chatId);
    await this.catchUp(chatId);
    await this.#with(chatId, async (chat) => {
      const standing = this.#archivedIn(chat, sessionId);
      const named = foldedSession(chat, sessionId)?.deletion?.deletes;
      const at = this.#now();
      await this.#log(chat, sessionId, {
        changed: noop,
        commit: true,
        hold: () => noop,
        record: () => ({ t: "putBack", at }),
      });
      if (standing?.value !== true) {
        // A delete whose own line is still on its way here is named all the same.
        const past = newerThan(at, named?.archivedAt);
        await this.#archive(chat, sessionId, {
          at: newerThan(past, standing?.at),
          value: false,
        });
      }
    });
  }

  /** The session's `archived` line, one a delete wrote read as not archived. */
  #archivedIn(chat: OpenChat, sessionId: StoreId.Session) {
    return this.#asRead(chat).sessions.find(({ id }) => id === sessionId)
      ?.settings.archived;
  }

  /** Writes the `archived` line of a delete or a put back, reporting one that fails. */
  async #archive(
    chat: OpenChat,
    sessionId: StoreId.Session,
    { at, value }: { at: Date; value: boolean },
  ): Promise<void> {
    const record: Unsequenced<SettingRecord> = {
      at,
      device: this.device,
      field: "archived",
      session: sessionId,
      t: "set",
      value,
    };
    const file = this.#settingsFile(chat);
    await this.#track(
      chat,
      this.#append(chat, "settings", file, () => record, true),
    ).catch(this.#onError);
  }

  /**
   * The session's running turn, held in memory for the window and never
   * written: a reply streaming in, a call whose input is still arriving.
   */
  live(chatId: ChatId, sessionId: StoreId.Session): Live {
    const turn = () => {
      const sessions =
        this.#live.get(chatId) ?? new Map<StoreId.Session, LiveState>();
      this.#live.set(chatId, sessions);
      const state: LiveState = sessions.get(sessionId) ?? { parts: new Map() };
      sessions.set(sessionId, state);
      return state;
    };
    const drop = () => {
      const sessions = this.#live.get(chatId);
      sessions?.delete(sessionId);
      if (sessions?.size === 0) {
        this.#live.delete(chatId);
      }
    };
    return {
      clear: async (messageId) => {
        const state = this.#live.get(chatId)?.get(sessionId);
        if (!state) {
          return;
        }
        const ends = (id: StoreId.Message) =>
          messageId === undefined || id === messageId;
        const held = [...state.parts.values()].filter((part) =>
          ends(part.metadata.messageId),
        );
        const ended = new Set(held.map((part) => part.metadata.messageId));
        for (const part of held) {
          state.parts.delete(part.metadata.id);
        }
        if (state.message && ends(state.message.id)) {
          ended.add(state.message.id);
          delete state.message;
        }
        if (!state.message && state.parts.size === 0) {
          drop();
        }
        for (const id of ended) {
          this.#liveChanged(chatId, sessionId, id);
        }
        // Whatever arrived and never settled is written as the turn left it,
        // so a reply cut off mid-word is still a reply the person can read.
        const cutOff = held.flatMap((part) => {
          const written = asCutOff(part, this.#now());
          return written ? [written] : [];
        });
        for (const part of cutOff) {
          await this.#with(chatId, (chat) =>
            this.#part(chat, part, isCommitPart(part)),
          );
        }
        this.#trim();
      },
      forget: (partId) => {
        const state = this.#live.get(chatId)?.get(sessionId);
        const held = state?.parts.get(partId);
        if (!state || !held) {
          return;
        }
        state.parts.delete(partId);
        if (!state.message && state.parts.size === 0) {
          drop();
        }
        this.#liveChanged(chatId, sessionId, held.metadata.messageId);
      },
      setMessage: (message) => {
        if (this.#disposed) {
          return;
        }
        turn().message = message;
        this.#liveChanged(chatId, sessionId, message.id);
      },
      setPart: (part) => {
        if (this.#disposed) {
          return;
        }
        turn().parts.set(part.metadata.id, part);
        this.#liveChanged(chatId, sessionId, part.metadata.messageId);
      },
      settle: (part) =>
        this.#with(chatId, (chat) => {
          // Queued first, so a part the chat cannot take stays in memory.
          const written = this.#part(chat, part, isCommitPart(part));
          const state = this.#live.get(chatId)?.get(sessionId);
          state?.parts.delete(part.metadata.id);
          if (state && !state.message && state.parts.size === 0) {
            drop();
          }
          return written;
        }),
    };
  }

  #message(
    chat: OpenChat,
    message: SessionMessage.Type,
    commit: boolean,
  ): Promise<void> {
    return this.#log(
      chat,
      message.metadata.sessionId,
      this.#messageRecord(chat, message),
      commit,
    );
  }

  #messageRecord(chat: OpenChat, message: SessionMessage.Type): QueuedRecord {
    const sessionId = message.metadata.sessionId;
    const at = this.#now();
    return {
      at,
      changed: () =>
        recordMessageChanged(chat.id, {
          id: message.id,
          removed: false,
          sessionId,
        }),
      hold: (session, ticket) => {
        session.messages.set(message.id, { ticket, value: message });
        return (held) => {
          if (held.messages.get(message.id)?.ticket === ticket) {
            held.messages.delete(message.id);
          }
        };
      },
      record: () => ({ t: "message", at, message: messageToRecord(message) }),
    };
  }

  #part(
    chat: OpenChat,
    part: SessionMessagePart.Type,
    commit: boolean,
  ): Promise<void> {
    return this.#log(
      chat,
      part.metadata.sessionId,
      this.#partRecord(chat, part),
      commit,
    );
  }

  #partRecord(chat: OpenChat, part: SessionMessagePart.Type): QueuedRecord {
    const { id, messageId, sessionId } = part.metadata;
    const at = this.#now();
    return {
      ...(!isDeveloperNotePart(part) && { at }),
      changed: () =>
        recordMessageChanged(chat.id, {
          id: messageId,
          removed: false,
          sessionId,
        }),
      hold: (session, ticket) => {
        session.parts.set(id, { ticket, value: part });
        return (held) => {
          if (held.parts.get(id)?.ticket === ticket) {
            held.parts.delete(id);
          }
        };
      },
      record: async () => {
        const { blobs, part: kept } = partToRecord(
          this.#workspaceRoot === undefined
            ? part
            : portablePart(part, this.#workspaceRoot, chat.dir),
        );
        for (const [name, bytes] of blobs) {
          await writeBlob(chat.dir, name, bytes);
        }
        return { t: "part", at, part: kept };
      },
    };
  }

  #log(
    chat: OpenChat,
    sessionId: StoreId.Session,
    record: QueuedRecord,
    commit = false,
  ): Promise<void> {
    return this.#logTogether(chat, sessionId, [record], commit);
  }

  /**
   * Queues records for a session's log, all of them written or none: held as
   * pending in this tick, announced, appended in call order, and let go once
   * the fold has them or the write failed. `commit` syncs them to disk.
   */
  #logTogether(
    chat: OpenChat,
    sessionId: StoreId.Session,
    records: readonly QueuedRecord[],
    commit: boolean,
  ): Promise<void> {
    requireSession(chat, sessionId);
    const pending = pendingOf(chat, sessionId);
    const releases = records.map(({ at, changed, hold }) => {
      if (at !== undefined) {
        pending.at = Math.max(pending.at, at.getTime());
      }
      const release = hold(pending, this.#nextTicket());
      changed();
      return release;
    });
    const file = this.#logFile(chat, sessionId);
    const written = this.#append(
      chat,
      `log ${sessionId}`,
      file,
      async (writer) => {
        const bodies: LogBody[] = [];
        for (const { record } of records) {
          bodies.push(await record());
        }
        return { written: writer.appendTogether(bodies) };
      },
      commit,
    );
    return this.#track(
      chat,
      this.#landed(chat, sessionId, written, {
        changed: () => {
          for (const { changed } of records) {
            changed();
          }
        },
        release: (held) => {
          for (const release of releases) {
            release(held);
          }
        },
      }),
    );
  }

  /** Lets a pending record go once its write settled, saying so again when it failed. */
  async #landed(
    chat: OpenChat,
    sessionId: StoreId.Session,
    written: Promise<void>,
    {
      changed,
      release,
    }: { changed: () => void; release: (held: PendingSession) => void },
  ): Promise<void> {
    try {
      await written;
    } catch (error) {
      unhold(chat, sessionId, release);
      changed();
      throw error;
    }
    unhold(chat, sessionId, release);
  }

  /**
   * Appends to a file behind every append queued for it before, and resolves
   * once the lines are in the file and the fold, and synced when it is a
   * commit point. `append` makes its records ready (their blobs written) and
   * answers with the write under way, which is not waited for before the
   * next append starts, so the two go in the same burst.
   */
  #append<W extends { commit(): Promise<void> }>(
    chat: OpenChat,
    key: string,
    file: FileState<W>,
    append: (writer: W) => Promise<{ written: Promise<number> }>,
    commit: boolean,
  ): Promise<void> {
    const queued = (chat.chains.get(key) ?? Promise.resolve()).then(
      async () => {
        const writer = await file.writer;
        return { writer, ...(await append(writer)) };
      },
    );
    chat.chains.set(key, queued.catch(noop));
    return queued.then(async ({ writer, written }) => {
      await written;
      await caughtUp(chat, file);
      if (commit && this.#fsync) {
        await writer.commit();
      }
    });
  }

  #logFile(chat: OpenChat, sessionId: StoreId.Session): FileState<LogWriter> {
    const existing = chat.logs.get(sessionId);
    if (existing && !chat.reopen.has(sessionId)) {
      return existing;
    }
    chat.reopen.delete(sessionId);
    // Opened again once what was queued for the log it had has landed, so
    // its header says this device's newest records of the session were read.
    // Taken now: the write about to be queued waits on this, so it must not
    // be among what this waits on.
    const queued = new Set(chat.writes);
    const behind =
      existing &&
      (chat.chains.get(`log ${sessionId}`) ?? Promise.resolve())
        .then(() => Promise.allSettled(queued))
        .then(() => caughtUp(chat, existing))
        .catch(noop);
    const header = behind ? undefined : this.#header(chat, sessionId);
    const file: FileState<LogWriter> = {
      end: 0,
      writer: Promise.resolve(behind)
        .then(() => {
          // Where this device last left the log, read once what was queued
          // for it has landed, so one put back as an older copy is not
          // written on top of.
          const last = ownLogCursor(chat.id, sessionId);
          return openLog({
            dir: chat.dir,
            fileRead: (name) => chat.fold.fileRead(name),
            header: header ?? this.#header(chat, sessionId),
            ...(last && { last }),
            // Kept once the lines are on disk, so the row never says more
            // than a crash leaves of the file.
            onCommit: (cursor) => {
              if (file.name !== undefined) {
                keepOwnLogCursor(chat.id, sessionId, file.name, cursor);
              }
            },
            onWrite: (bytes, offset) => {
              wrote(chat, file, bytes, offset);
            },
          });
        })
        .then(async (writer) => {
          file.name = path.basename(writer.path);
          // A log this opened was started with its header before its name was known.
          await caughtUp(chat, file);
          return writer;
        }),
    };
    file.writer.catch(() => {
      // Opened again by the next write, rather than failing every one after.
      if (chat.logs.get(sessionId) === file) {
        chat.logs.delete(sessionId);
      }
    });
    chat.logs.set(sessionId, file);
    return file;
  }

  #settingsFile(chat: OpenChat): FileState<SettingsWriter> {
    if (chat.settings) {
      return chat.settings;
    }
    const file: FileState<SettingsWriter> = {
      end: 0,
      name: settingsFileName(this.device),
      writer: openSettingsFile(chat.dir, this.device, {
        onWrite: (bytes, offset) => {
          wrote(chat, file, bytes, offset);
        },
      }),
    };
    file.writer.catch(() => {
      if (chat.settings === file) {
        delete chat.settings;
      }
    });
    chat.settings = file;
    return file;
  }

  /** What this device's log of a session says first. */
  #header(chat: OpenChat, sessionId: StoreId.Session) {
    const queued = chat.pending.get(sessionId)?.header?.value;
    const folded = foldedSession(chat, sessionId);
    const start: SessionStart | undefined =
      queued ?? (folded && startOf(folded));
    if (!start) {
      throw new Error(`Chat ${chat.id} has no session ${sessionId}`);
    }
    const continues = chat.fold.continuesFor(sessionId);
    return {
      app: this.#app,
      chat: chat.id,
      createdAt: start.createdAt,
      device: this.device,
      id: start.id,
      ...(start.parent !== undefined && { parent: start.parent }),
      ...(start.forkedAt !== undefined && { forkedAt: start.forkedAt }),
      ...(start.handle !== undefined && { handle: start.handle }),
      ...(start.startedAs !== undefined && { startedAs: start.startedAs }),
      ...(Object.keys(continues).length > 0 && { continues }),
    };
  }

  /**
   * Runs `run` on the chat in this tick when it is folded and nothing is
   * queued behind its fold, and behind the fold otherwise, in call order
   * either way.
   */
  #with<T>(
    chatId: ChatId,
    run: (chat: OpenChat) => Promise<T> | T,
  ): Promise<T> {
    if (this.#disposed) {
      return Promise.reject(new Error("The chat records are closed"));
    }
    if (this.#refused.has(chatId)) {
      return Promise.reject(new Error("The chat is being deleted"));
    }
    const entry = this.#entry(chatId);
    entry.lastUsed = ++this.#uses;
    if (entry.open && entry.waiting === 0) {
      try {
        return Promise.resolve(run(entry.open));
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
    if (!entry.ready) {
      const ready = this.#load(chatId, entry);
      entry.ready = ready;
      // Folded again by the next call, rather than failing every one after.
      ready.catch(() => {
        if (entry.ready === ready) {
          delete entry.ready;
        }
      });
    }
    return this.#behind(entry, entry.ready, run);
  }

  /**
   * Runs `run` once the chat is folded. Every call waiting on the fold
   * resumes in the order it came, and runs in the tick it resumes in.
   */
  async #behind<T>(
    entry: ChatEntry,
    ready: Promise<OpenChat>,
    run: (chat: OpenChat) => Promise<T> | T,
  ): Promise<T> {
    entry.waiting += 1;
    let chat: OpenChat;
    try {
      chat = await ready;
    } finally {
      entry.waiting -= 1;
    }
    try {
      return await run(chat);
    } finally {
      // Held while it waited: whichever chat is least recently used may go now.
      this.#trim();
    }
  }

  #entry(chatId: ChatId): ChatEntry {
    const existing = this.#chats.get(chatId);
    if (existing) {
      return existing;
    }
    const entry: ChatEntry = { lastUsed: ++this.#uses, pins: 0, waiting: 0 };
    this.#chats.set(chatId, entry);
    return entry;
  }

  async #load(chatId: ChatId, entry: ChatEntry): Promise<OpenChat> {
    const dir = this.#dirOf(chatId);
    const fold = this.#newFold(dir);
    for (const name of await recordFiles(dir)) {
      fold.add(name, await fs.readFile(path.join(dir, name)), 0);
    }
    const chat: OpenChat = {
      catchingUp: new Map(),
      chains: new Map(),
      dir,
      fold,
      id: chatId,
      logs: new Map(),
      pending: new Map(),
      reopen: new Set(),
      writes: new Set(),
    };
    entry.open = chat;
    if (!this.#swept.has(chatId)) {
      this.#swept.add(chatId);
      this.#sweep(chat);
    }
    this.#trim();
    return chat;
  }

  /**
   * Settles what a process of this device's that is gone left in flight in
   * each session: the calls in its newest reply that never finished, as
   * interrupted, the reply itself, as cut off, and the turn, as ended by
   * that. Another device's are its own to settle, since that device may
   * still be at work. Once they are settled it names their sessions on
   * `sessions.cutOff`, which is how a chat hears of a task a crash ended
   * (`lib/chat/wake.ts`).
   */
  #sweep(chat: OpenChat): void {
    const now = this.#now();
    const cutOff: StoreId.Session[] = [];
    const settling: Promise<void>[] = [];
    for (const session of chat.fold.chat().sessions) {
      const own = session.messages.findLast(
        (message) =>
          message.role === "assistant" &&
          session.writtenBy.get(message.id) === this.device,
      );
      if (own?.role !== "assistant") {
        continue;
      }
      const { parts, ...message } = own;
      // A step's reply is finished once it asks for its calls, so a call
      // still going is a cut-off turn on its own.
      let wasCutOff = false;
      for (const part of parts) {
        if (
          isToolPart(part) &&
          (part.state === "input-available" ||
            part.state === "input-streaming") &&
          session.writtenBy.get(part.metadata.id) === this.device
        ) {
          settling.push(
            this.#part(
              chat,
              SessionMessagePart.coerce({
                ...part,
                errorText: INTERRUPTED_TOOL_CALL_ERROR_TEXT,
                metadata: { ...part.metadata, endedAt: now },
                state: "output-error",
              }),
              true,
            ).catch(this.#onError),
          );
          wasCutOff = true;
        }
      }
      if (message.metadata.finishedAt === undefined) {
        wasCutOff = true;
        settling.push(
          this.#message(
            chat,
            {
              ...message,
              metadata: {
                ...message.metadata,
                error: {
                  appClosed: true,
                  kind: "aborted",
                  message: "Aborted",
                  reason: "unknown",
                },
                finishedAt: now,
                finishReason: "aborted",
              },
            },
            true,
          ).catch(this.#onError),
        );
      }
      if (wasCutOff) {
        cutOff.push(session.id);
      }
    }
    for (const { id } of chat.fold.chat().sessions) {
      // One a power cut takes is written again at the next open.
      const ended = this.#endTurn(chat, id, "cutOff", { commit: false });
      if (ended) {
        settling.push(ended.catch(this.#onError));
        if (!cutOff.includes(id)) {
          cutOff.push(id);
        }
      }
    }
    if (cutOff.length > 0) {
      void Promise.all(settling).then(() => {
        publisher.publish("sessions.cutOff", {
          id: chat.id,
          sessionIds: cutOff,
        });
      });
    }
  }

  /**
   * Lets go of the least recently used chats nothing holds, past the ones
   * kept: the most recently used, up to `keepUnpinned` of them and
   * `keepUnpinnedBytes` of their files.
   */
  #trim(): void {
    const idle = [...this.#chats]
      .filter(
        ([chatId, entry]) =>
          entry.open &&
          entry.pins === 0 &&
          entry.waiting === 0 &&
          entry.open.writes.size === 0 &&
          entry.open.pending.size === 0 &&
          !this.#live.has(chatId),
      )
      .toSorted(([, a], [, b]) => b.lastUsed - a.lastUsed);
    let kept = 0;
    let bytes = 0;
    for (const [chatId, entry] of idle) {
      const size = entry.open ? foldedBytes(entry.open.fold) : 0;
      if (
        kept < this.#keepUnpinned &&
        (kept === 0 || bytes + size <= this.#keepUnpinnedBytes)
      ) {
        kept += 1;
        bytes += size;
        continue;
      }
      this.#chats.delete(chatId);
      if (entry.open) {
        this.#commitAll(entry.open).catch(this.#onError);
      }
    }
  }

  #track(chat: OpenChat, write: Promise<void>): Promise<void> {
    chat.writes.add(write);
    const done = () => {
      chat.writes.delete(write);
      this.#trim();
    };
    write.then(done, done);
    return write;
  }

  async #commitAll(chat: OpenChat): Promise<void> {
    if (!this.#fsync) {
      return;
    }
    const files = [
      ...chat.logs.values(),
      ...(chat.settings ? [chat.settings] : []),
    ];
    await Promise.all(
      files.map((file) =>
        file.writer.then(
          (writer) => writer.commit(),
          // A file that never opened has nothing written to sync; its writes
          // were told why.
          noop,
        ),
      ),
    );
  }

  #liveOf(chatId: ChatId): ReadonlyMap<StoreId.Session, LiveTurn> {
    const sessions = this.#live.get(chatId);
    return new Map(
      [...(sessions ?? [])].map(([sessionId, state]) => [
        sessionId,
        {
          ...(state.message && { message: state.message }),
          parts: new Map(state.parts),
        },
      ]),
    );
  }

  /** Says a turn in memory changed, at most once per `LIVE_PUBLISH_MS` per session. */
  #liveChanged(
    chatId: ChatId,
    sessionId: StoreId.Session,
    messageId: StoreId.Message,
  ): void {
    const key = `${chatId}\n${sessionId}`;
    const throttle = this.#throttles.get(key) ?? {
      changed: new Set(),
      published: Number.NEGATIVE_INFINITY,
    };
    this.#throttles.set(key, throttle);
    throttle.changed.add(messageId);
    if (throttle.timer) {
      return;
    }
    const publish = () => {
      delete throttle.timer;
      throttle.published = performance.now();
      for (const id of throttle.changed) {
        recordMessageChanged(
          chatId,
          { id, removed: false, sessionId },
          { live: true },
        );
      }
      throttle.changed.clear();
    };
    const wait = throttle.published + LIVE_PUBLISH_MS - performance.now();
    if (wait <= 0) {
      publish();
      return;
    }
    throttle.timer = setTimeout(publish, wait);
    throttle.timer.unref();
  }

  #stopThrottles(chatId: ChatId): void {
    for (const [key, throttle] of this.#throttles) {
      if (key.startsWith(`${chatId}\n`)) {
        clearTimeout(throttle.timer);
        this.#throttles.delete(key);
      }
    }
  }

  #nextTicket(): number {
    this.#ticket += 1;
    return this.#ticket;
  }
}

/** A record on its way into a session's log, as `#log` queues it. */
interface QueuedRecord {
  /** When the session was last active, for a record that says it was. */
  at?: Date;
  changed: () => void;
  hold: (
    session: PendingSession,
    ticket: number,
  ) => (held: PendingSession) => void;
  record: () => LogBody | Promise<LogBody>;
}

interface LiveState {
  message?: SessionMessage.Type;
  parts: Map<string, SessionMessagePart.Type>;
}

let made: ChatRecords | undefined;
let keptOnMain = false;

/**
 * Said by a process that is not main's, where `isMainThread` is true and
 * would let it write this device's logs beside main.
 */
export function keepRecordsOnMain(): void {
  keptOnMain = true;
}

/**
 * This process's chat records, made from the workspace's config the first
 * time they are asked for, and again for a config that names another
 * device. Only the main process's main thread writes or reads records.
 */
export function chatRecords(): ChatRecords {
  if (!isMainThread || keptOnMain) {
    throw new Error("Chat records are written and read on the main thread");
  }
  const installed = writingChatRecords();
  if (installed) {
    return installed;
  }
  const config = getWorkspaceConfig();
  if (made?.device !== config.deviceId) {
    made?.dispose().catch(config.captureException);
    made = new ChatRecords({
      app: config.appVersion,
      device: config.deviceId,
      dirOf: chatDir,
      onError: (error) => {
        config.captureException(error);
      },
      workspaceRoot: config.rootDir,
    });
  }
  return made;
}

/** `at`, or just past `other` where that is as late: a computer's clock may run ahead of this one's. */
function newerThan(at: Date, other: Date | undefined): Date {
  return new Date(Math.max(at.getTime(), other ? other.getTime() + 1 : 0));
}

/** Whether a message is one whose line is synced once written. */
function isCommitMessage(message: SessionMessage.Type): boolean {
  return (
    message.role === "user" ||
    (message.role === "assistant" && message.metadata.finishedAt !== undefined)
  );
}

/** A call about to run, or done: what is synced before and after a tool acts. */
function isCommitPart(part: SessionMessagePart.Type): boolean {
  return (
    isToolPart(part) &&
    (part.state === "input-available" ||
      part.state === "output-available" ||
      part.state === "output-error")
  );
}

function pendingOf(chat: OpenChat, sessionId: StoreId.Session): PendingSession {
  const existing = chat.pending.get(sessionId);
  if (existing) {
    return existing;
  }
  const session: PendingSession = {
    answers: new Map(),
    asks: new Map(),
    at: 0,
    cardEdits: new Map(),
    settings: new Map(),
    messages: new Map(),
    parts: new Map(),
    retracted: new Map(),
    deviceAnswers: new Map(),
    deviceAsks: new Map(),
    ticks: new Map(),
    turnRecords: new Map(),
  };
  chat.pending.set(sessionId, session);
  return session;
}

function unhold(
  chat: OpenChat,
  sessionId: StoreId.Session,
  release: (held: PendingSession) => void,
): void {
  const session = chat.pending.get(sessionId);
  if (!session) {
    return;
  }
  release(session);
  if (!isQueued(session)) {
    chat.pending.delete(sessionId);
  }
}

/**
 * Whether anything of a session is still queued, by every kind of record
 * `PendingSession` keeps, so a kind added there has to be named here and a
 * read never loses one still on its way.
 */
function isQueued(session: PendingSession): boolean {
  const queued = {
    answers: session.answers.size > 0,
    asks: session.asks.size > 0,
    cardEdits: session.cardEdits.size > 0,
    header: session.header !== undefined,
    messages: session.messages.size > 0,
    parts: session.parts.size > 0,
    retracted: session.retracted.size > 0,
    rollover: session.rollover !== undefined,
    settings: session.settings.size > 0,
    sites: session.sites !== undefined,
    stopped: session.stopped !== undefined,
    deviceAnswers: session.deviceAnswers.size > 0,
    deviceAsks: session.deviceAsks.size > 0,
    ticks: session.ticks.size > 0,
    turnRecords: session.turnRecords.size > 0,
  } satisfies Record<Exclude<keyof PendingSession, "at">, boolean>;
  return Object.values(queued).some(Boolean);
}

function knows(chat: OpenChat, sessionId: StoreId.Session): boolean {
  return (
    chat.pending.get(sessionId)?.header !== undefined ||
    foldedSession(chat, sessionId) !== undefined
  );
}

function requireSession(chat: OpenChat, sessionId: StoreId.Session): void {
  if (!knows(chat, sessionId)) {
    throw new Error(`Chat ${chat.id} has no session ${sessionId}`);
  }
}

function foldedSession(
  chat: OpenChat,
  sessionId: StoreId.Session,
): FoldedSession | undefined {
  return chat.fold.chat().sessions.find(({ id }) => id === sessionId);
}

function startOf(session: FoldedSession): SessionStart {
  return {
    createdAt: session.createdAt,
    id: session.id,
    ...(session.parent !== undefined && { parent: session.parent }),
    ...(session.forkedAt !== undefined && { forkedAt: session.forkedAt }),
    ...(session.handle !== undefined && { handle: session.handle }),
    ...(session.startedAs !== undefined && { startedAs: session.startedAs }),
  };
}

/**
 * A part the turn still held when it ended, as the records keep it: the words
 * or thinking a reply had reached, done where it stopped, and a call whose
 * input never finished arriving, as interrupted. A preliminary output is
 * nothing on its own, so it is left behind with the call it was standing in
 * for, which the sweep on the next open finishes. A summary being written
 * was only ever a mark on the turn, and goes with it.
 */
function asCutOff(
  part: SessionMessagePart.Type,
  now: Date,
): SessionMessagePart.Type | undefined {
  if (part.type === "data-summarizing") {
    return undefined;
  }
  if (isToolPart(part)) {
    return part.state === "input-streaming"
      ? SessionMessagePart.coerce({
          ...part,
          errorText: CUT_OFF_TOOL_CALL_ERROR_TEXT,
          metadata: { ...part.metadata, endedAt: now },
          state: "output-error",
        })
      : undefined;
  }
  if (part.type !== "text" && part.type !== "reasoning") {
    return part;
  }
  return part.text.trimEnd() === ""
    ? undefined
    : {
        ...part,
        metadata: { ...part.metadata, endedAt: now },
        state: "done",
        text: part.text.trimEnd(),
      };
}

/** The parts of a folded session by id, built once per folded session. */
const partIndexes = new WeakMap<
  FoldedSession,
  Map<string, SessionMessagePart.Type>
>();

/**
 * The part as it stands: the write still on its way to disk, then the turn's
 * own memory, then the fold. In that order because each is newer than the one
 * after it -- a part that settles leaves memory as its write is queued, and a
 * part still arriving has no write of its own -- so the newest snapshot of a
 * part is the one an update builds on.
 */
function currentPart(
  chat: OpenChat,
  live: ReadonlyMap<StoreId.Session, LiveState> | undefined,
  ids: { partId: StoreId.Part; sessionId: StoreId.Session },
): SessionMessagePart.Type | undefined {
  const queued = chat.pending.get(ids.sessionId)?.parts.get(ids.partId);
  if (queued) {
    return queued.value;
  }
  const arriving = live?.get(ids.sessionId)?.parts.get(ids.partId);
  if (arriving) {
    return arriving;
  }
  const session = foldedSession(chat, ids.sessionId);
  if (!session) {
    return undefined;
  }
  let index = partIndexes.get(session);
  if (!index) {
    index = new Map(
      session.messages.flatMap((message) =>
        message.parts.map((part) => [part.metadata.id, part] as const),
      ),
    );
    partIndexes.set(session, index);
  }
  return index.get(ids.partId);
}

/** Folds a write's bytes past where the fold stopped; a write that starts past that is left for a catch-up. */
function wrote(
  chat: OpenChat,
  file: FileState<unknown>,
  bytes: Uint8Array,
  offset: number,
): void {
  file.end = Math.max(file.end, offset + bytes.length);
  if (file.name !== undefined) {
    chat.fold.add(file.name, bytes, offset);
  }
}

/**
 * Reads another device's file into the fold from where the fold stopped:
 * `grew` when it had bytes past that, `kept` when it had none or is gone,
 * and `replaced` when the bytes last folded of it are no longer where they
 * were, whatever its size.
 */
function grownInto(
  chat: OpenChat,
  name: string,
): Promise<"grew" | "kept" | "replaced"> {
  const previous = chat.catchingUp.get(name) ?? Promise.resolve();
  const next = previous.then(async () => {
    const start = chat.fold.cursor(name).offset;
    const tail = chat.fold.tail(name);
    let handle: fs.FileHandle;
    try {
      handle = await fs.open(path.join(chat.dir, name), "r");
    } catch (error) {
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return "kept";
      }
      throw error;
    }
    try {
      const { size } = await handle.stat();
      if (size < start) {
        return "replaced";
      }
      const from = start - tail.length;
      const bytes = Buffer.alloc(size - from);
      await handle.read(bytes, 0, bytes.length, from);
      if (!bytes.subarray(0, tail.length).equals(tail)) {
        return "replaced";
      }
      if (size === start) {
        return "kept";
      }
      chat.fold.add(name, bytes, from);
      return "grew";
    } finally {
      await handle.close();
    }
  });
  chat.catchingUp.set(name, next.catch(noop));
  return next;
}

/** Reads the file into the fold from where the fold stopped, when its writes reach past that. */
async function caughtUp(
  chat: OpenChat,
  file: FileState<unknown>,
): Promise<void> {
  const { name } = file;
  if (name === undefined || chat.fold.cursor(name).offset >= file.end) {
    return;
  }
  const previous = chat.catchingUp.get(name) ?? Promise.resolve();
  const next = previous.then(async () => {
    const start = chat.fold.cursor(name).offset;
    const handle = await fs.open(path.join(chat.dir, name), "r");
    try {
      const { size } = await handle.stat();
      if (size <= start) {
        return;
      }
      const bytes = Buffer.alloc(size - start);
      await handle.read(bytes, 0, bytes.length, start);
      chat.fold.add(name, bytes, start);
    } finally {
      await handle.close();
    }
  });
  chat.catchingUp.set(name, next.catch(noop));
  await next;
}

async function settled(chat: OpenChat): Promise<void> {
  while (chat.writes.size > 0) {
    await Promise.allSettled(chat.writes);
  }
}

async function recordFiles(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter(
      (name) => parseRecordFileName(name) !== undefined,
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

/** The fold with what is queued over it, sessions only queued so far included. */
function withPending(
  chat: FoldedChat,
  pending: ReadonlyMap<StoreId.Session, PendingSession>,
  chatId: ChatId,
  device: DeviceId,
): FoldedChat {
  if (pending.size === 0) {
    return chat;
  }
  const sessions = new Map(
    chat.sessions.map((session) => [session.id, session]),
  );
  for (const [sessionId, queued] of pending) {
    const base =
      sessions.get(sessionId) ??
      (queued.header && startedSession(chatId, queued.header.value));
    if (base) {
      sessions.set(sessionId, overlaid(base, queued, device));
    }
  }
  return {
    sessions: [...sessions.values()].toSorted((a, b) => byId(a.id, b.id)),
  };
}

function startedSession(
  chatId: ChatId,
  {
    app,
    at,
    createdAt,
    forkedAt,
    handle,
    id,
    parent,
    startedAs,
  }: SessionStart & {
    app: string;
    at: Date;
  },
): FoldedSession {
  return {
    app,
    chat: chatId,
    createdAt,
    earlierVersions: new Map(),
    forked: false,
    replacedBaselines: [],
    ...(forkedAt !== undefined && { forkedAt }),
    ...(handle !== undefined && { handle }),
    id,
    messages: [],
    ...(parent !== undefined && { parent }),
    settings: {},
    ...(startedAs !== undefined && { startedAs }),
    updatedAt: at,
    writtenBy: new Map(),
  };
}

function overlaid(
  session: FoldedSession,
  queued: PendingSession,
  device: DeviceId,
): FoldedSession {
  const messages = new Map(
    session.messages.map((message) => [message.id, message]),
  );
  const writtenBy = new Map(session.writtenBy);
  for (const { value } of queued.messages.values()) {
    messages.set(value.id, {
      ...value,
      parts: messages.get(value.id)?.parts ?? [],
    });
    writtenBy.set(value.id, device);
  }
  const partsByMessage = new Map<StoreId.Message, SessionMessagePart.Type[]>();
  for (const { value } of queued.parts.values()) {
    const list = partsByMessage.get(value.metadata.messageId) ?? [];
    list.push(value);
    partsByMessage.set(value.metadata.messageId, list);
  }
  for (const [messageId, parts] of partsByMessage) {
    const message = messages.get(messageId);
    if (!message) {
      continue;
    }
    const merged = new Map(
      message.parts.map((part) => [part.metadata.id, part]),
    );
    for (const part of parts) {
      merged.set(part.metadata.id, part);
      writtenBy.set(part.metadata.id, device);
    }
    messages.set(messageId, {
      ...message,
      parts: [...merged.values()].toSorted((a, b) =>
        byId(a.metadata.id, b.metadata.id),
      ),
    });
  }
  for (const id of queued.retracted.keys()) {
    for (const part of messages.get(id)?.parts ?? []) {
      writtenBy.delete(part.metadata.id);
    }
    messages.delete(id);
    writtenBy.delete(id);
  }
  let settings = session.settings;
  for (const { value } of queued.settings.values()) {
    settings = withSetting(settings, value);
  }
  const { stopped: _stopped, turnRecords: _turnRecords, ...rest } = session;
  const asked = deviceAsksOverlaid(session, queued);
  const ordered = inRunOrder(
    [...messages.values()].toSorted((a, b) => byId(a.id, b.id)),
    { deviceAsks: asked.deviceAsks ?? session.deviceAsks, writtenBy },
  );
  const stops = [
    ...(session.stops ?? []).filter(
      (stop) => !queued.stopped || stop.device !== device,
    ),
    ...(queued.stopped ? [queued.stopped.value] : []),
  ];
  const stopped = standingStop(stops, ordered, writtenBy);
  const turnRecords = turnRecordsOverlaid(session, queued);
  return {
    ...rest,
    settings,
    messages: ordered,
    ...(queued.rollover && { rollover: queued.rollover.value }),
    ...(queued.sites && { sites: queued.sites.value }),
    ...(stopped && { stopped }),
    ...(stops.length > 0 && { stops }),
    ...(turnRecords.length > 0 && { turnRecords }),
    ...asksOverlaid(session, queued),
    ...asked,
    ...ticksOverlaid(session, queued),
    ...cardEditsOverlaid(session, queued),
    updatedAt: new Date(Math.max(session.updatedAt.getTime(), queued.at)),
    writtenBy,
  };
}

/** A session's asks and answers with this device's queued ones over them. */
function asksOverlaid(
  session: FoldedSession,
  queued: PendingSession,
): Pick<FoldedSession, "answers" | "asks"> {
  if (queued.asks.size === 0 && queued.answers.size === 0) {
    return {};
  }
  const asks = new Map((session.asks ?? []).map((ask) => [ask.id, ask]));
  for (const { value } of queued.asks.values()) {
    asks.set(value.id, value);
  }
  return {
    answers: [...(session.answers ?? []), ...queued.answers.values()],
    asks: [...asks.values()],
  };
}

/** A session's device asks and answers with this device's queued ones over them. */
function deviceAsksOverlaid(
  session: FoldedSession,
  queued: PendingSession,
): Pick<FoldedSession, "deviceAnswers" | "deviceAsks"> {
  if (queued.deviceAsks.size === 0 && queued.deviceAnswers.size === 0) {
    return {};
  }
  const asks = new Map((session.deviceAsks ?? []).map((ask) => [ask.id, ask]));
  for (const { value } of queued.deviceAsks.values()) {
    asks.set(value.id, value);
  }
  return {
    deviceAnswers: [
      ...(session.deviceAnswers ?? []),
      ...queued.deviceAnswers.values(),
    ],
    deviceAsks: [...asks.values()],
  };
}

/** A session's turn records with this device's queued ones after them. */
function turnRecordsOverlaid(
  session: FoldedSession,
  queued: PendingSession,
): TurnRecord[] {
  const folded = session.turnRecords ?? [];
  // One being synced is in the fold and queued still, and one read twice
  // would end a turn begun meanwhile.
  const waiting = [...queued.turnRecords.values()].filter(
    (record) => !folded.some((each) => isEqual(each, record)),
  );
  return [...folded, ...waiting].filter(
    ({ turn }) => !queued.retracted.has(turn),
  );
}

/** A session's ticks with this device's queued ones over them. */
function ticksOverlaid(
  session: FoldedSession,
  queued: PendingSession,
): Pick<FoldedSession, "ticks"> {
  if (queued.ticks.size === 0) {
    return {};
  }
  const ticks = new Map(
    (session.ticks ?? []).map((tick) => [tickKey(tick), tick]),
  );
  for (const [key, { value }] of queued.ticks) {
    ticks.delete(key);
    ticks.set(key, value);
  }
  return { ticks: [...ticks.values()] };
}

/** A session's card edits with this device's queued ones over them. */
function cardEditsOverlaid(
  session: FoldedSession,
  queued: PendingSession,
): Pick<FoldedSession, "cardEdits"> {
  if (queued.cardEdits.size === 0) {
    return {};
  }
  const edits = new Map(
    (session.cardEdits ?? []).map((edit) => [cardEditKey(edit), edit]),
  );
  for (const [key, { value }] of queued.cardEdits) {
    edits.delete(key);
    edits.set(key, value);
  }
  return { cardEdits: [...edits.values()] };
}

function withSetting(
  settings: FoldedSettings,
  setting: Unsequenced<SettingRecord>,
): FoldedSettings {
  switch (setting.field) {
    case "archived":
      return { ...settings, archived: setting };
    case "choice":
      return { ...settings, choice: setting };
    case "computer":
      return { ...settings, computer: setting };
    case "model":
      return { ...settings, model: setting };
    case "starred":
      return { ...settings, starred: setting };
    case "title":
      return { ...settings, title: setting };
    case "project":
      return { ...settings, project: setting };
    case "schedule":
      return { ...settings, schedule: setting };
    case "unread":
      return { ...settings, unread: setting };
  }
}

function byId(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** How many bytes of its files a fold has read. */
function foldedBytes(fold: ChatFold): number {
  let bytes = 0;
  for (const offset of fold.readTo().values()) {
    bytes += offset;
  }
  return bytes;
}
