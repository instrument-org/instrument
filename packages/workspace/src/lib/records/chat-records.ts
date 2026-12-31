import { SYNTHETIC_MODEL_ID } from "@instrument-org/shared";
import fs from "node:fs/promises";
import { type Stopper } from "../../schemas/stop-notice";
import path from "node:path";
import { isMainThread } from "node:worker_threads";
import { isEqual, noop, pick, sleep } from "radashi";

import {
  CUT_OFF_TOOL_CALL_ERROR_TEXT,
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  RESTARTED_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  type AnswerGiven,
  type AnswerRef,
  type AskRecord,
} from "../../schemas/ask";
import {
  type DeviceAnswer,
  type DeviceAsk,
  type DeviceDone,
} from "../../schemas/device-ask";
import { type ChecklistTick } from "../../schemas/checklist-tick";
import { type MessageCardEdit } from "../../schemas/message-card-edit";
import { type Session } from "../../schemas/session";
import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { startsTurn } from "../chat/starts-turn";
import { getCurrentDate } from "../get-current-date";
import { isStorageFullError } from "../is-storage-full-error";
import { isToolPart } from "../is-tool-part";
import { publisher } from "../../rpc/publisher";
import { recordChanged, recordMessageChanged } from "../record-changes";
import { recordsDir } from "../record-folders";
import { workspacePlaces } from "../workspace-places";
import { isArriving } from "./arriving";
import {
  ArrivingWords,
  readArrivingWords,
  removeArrivingWords,
} from "./arriving-words";
import { blobPath, readBlobPromptly, writeBlob } from "./blobs";
import { type DeviceId } from "./device-id";
import { writingChatRecords } from "./installed-records";

export { installChatRecords, writingChatRecords } from "./installed-records";
import { deletesTogether } from "./deletion";
import {
  deviceOfStem,
  logFileName,
  settingsFileName,
  parseRecordFileName,
} from "./file-names";
import { ChatFold, type FoldedChat, type FoldedSession } from "./fold";
import {
  headerRecord,
  type LogHeader,
  type LogWriter,
  openLog,
  openSettingsFile,
  ownLog,
  readMoreThan,
  withSeen,
} from "./open-log";
import { keepOwnLogCursor, ownLogCursor } from "./own-log-cursors";
import { type LoadBlob, partToRecord } from "./part-blobs";
import { localPart, portablePart } from "./part-paths";
import {
  lineWithSeq,
  type LogRecord,
  messageToRecord,
  recordLine,
  type SettingRecord,
} from "./record";
import {
  type LogCursor,
  type RoomToSave,
  tailHash,
  type Unsequenced,
  writtenOnceRoom,
} from "./record-writer";
import { type TurnOutcome } from "./recorded-turns";
import { sessionOf } from "./session-of";
import { report } from "../reporter";
import { sessionTurns } from "./session-turns";
import { unmarkedCutOff } from "./unmarked-cut-off";

/**
 * A chat's records as this process writes and reads them: one service per
 * process, on the main thread, the only writer of this device's logs and
 * settings files.
 *
 * Each chat it has open is folded once from its folder, and kept current
 * by its own appends. A write is folded in the same tick it is asked for,
 * as the line about to be appended, at the place that line will have, so a
 * read right after sees it and landing changes nothing. A read is the fold,
 * plus what the running turn holds in memory and never writes (`live`).
 *
 * - A write's promise settles once its line is in the file, and for a
 *   commit point (a user message, a tool call about to run or done, a
 *   finished step) once the file is synced too. One that fails rejects with
 *   why, and whatever reads or writes the chat next waits for it to be
 *   folded again from its files, with what is still queued over them.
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
  ? Pick<R, "field" | "value" | Extract<keyof R, "account">>
  : never;

/** How a setting is written. */
export interface SettingOptions {
  /**
   * That the app chose it and nobody asked: it is dated before anything a
   * person could have set, so theirs wins on every computer however late this
   * one hears of it, and it writes nothing over a value already there.
   */
  byApp?: true;
}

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
  /** The fold, the writes still on their way to disk in it. */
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
  /**
   * When the app launched, where this process is a run of the workspace's
   * host process: what this device left in flight from then on was cut
   * off by a run of it that ended while the app stayed open, which the
   * sweep says as chats restarting rather than the app closing.
   */
  launchedAt?: Date;
  now?: () => Date;
  /**
   * Told of what fails where no caller is waiting: a sweep's writes, but for
   * those whose chat's folder was moved away, and a sync on the way out.
   */
  onError?: (error: unknown) => void;
  /** Told once of each damaged file, or place in one, of a chat's records that could not be read. None tells `onError`. */
  onUnread?: (error: Error, chatId: ChatId) => void;
  /**
   * Asked of a write to a session's log that failed, whether to try it again:
   * it answers once there is room on a full disk (`room-wait.ts`). Until then
   * what is queued stays queued, where every read of the chat has it. None
   * fails the write.
   */
  roomToSave?: (
    chatId: ChatId,
    sessionId: StoreId.Session,
    error: unknown,
  ) => Promise<boolean>;
  /** The longest a chat rests between folds after writes that failed (`REFOLD_REST`). */
  refoldRestMs?: number;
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

/**
 * How long a chat rests once it has been folded again before a write that
 * failed has it folded once more, by how long that took. A disk that stays
 * full fails every write a turn makes, and folding a long chat takes tens of
 * milliseconds: this keeps it to a tenth of the time.
 */
const REFOLD_REST = 9;

/** The longest that rest is, which the chat's reads and writes wait for. */
const REFOLD_REST_MS = 1000;

/** One file this process appends to, and how far its writes reach. */
interface OwnFile {
  /** Where the newest write to the file ended. */
  end: number;
  /** Whether it is open, when the lines queued for it have the `seq` they are written with. */
  isOpen: boolean;
  /** The file's name: for a log still being opened, the one it is to be. */
  name: string;
  /** The `seq` of the next record queued for it, never given twice. */
  nextSeq: number;
  writer: Promise<Pick<LogWriter, "appendLines" | "commit">>;
}

/** A line queued for a file and folded, until it is in the file or its write failed. */
interface QueuedLine {
  /** The bytes the record names as blobs, written before it. */
  blobs?: ReadonlyMap<string, Uint8Array>;
  file: OwnFile;
  line: string;
  /** A part as its writer has it, for an update of it before it lands. */
  part?: SessionMessagePart.Type;
  seq: number;
}

/** A record to queue, and what goes with its line. */
interface RecordToQueue extends Pick<QueuedLine, "blobs" | "part"> {
  body: Unsequenced<LogRecord | SettingRecord>;
  /** Says what the record changed, as it is queued and where its write fails: the session, unless told. */
  changed?: () => void;
}

interface QueueOptions {
  /** Whether the file is synced once the lines are in it. */
  commit?: boolean;
  /** Whether the lines fail rather than wait behind a save that waits for room, for a chat's delete. */
  failsAtOnce?: boolean;
  /** Whether nothing is said as they are queued, for one the caller announces once it is synced. */
  quietly?: boolean;
  /** Asked of a blob whose write failed, whether to try it again. */
  roomToSave?: RoomToSave;
}

/** A file found to be other than its queued lines were folded for (`#refold`). */
interface MovedFile {
  file: OwnFile;
  /** The header queued for a log that begins with another. */
  first?: QueuedLine;
  name: string;
  nextSeq: number;
}

/** A chat's saves that wait for room on a full disk (`roomToSave`), for what does not wait behind them. */
class RoomWaits {
  #errors = new Set<{ error: Error }>();
  #tells = new Set<(error: Error) => void>();

  /** A save that failed with `error` waits until `isRoom` answers. */
  add(isRoom: Promise<boolean>, error: unknown): void {
    if (!isStorageFullError(error)) {
      return;
    }
    const wait = { error };
    this.#errors.add(wait);
    void isRoom.finally(() => this.#errors.delete(wait)).catch(noop);
    for (const tell of this.#tells) {
      tell(error);
    }
  }

  /** What `work` answers, or the error of a save that waits before it does. */
  failOver<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const [wait] = this.#errors;
      if (wait) {
        work.catch(noop);
        reject(wait.error);
        return;
      }
      this.#tells.add(reject);
      work.then(resolve, reject).finally(() => this.#tells.delete(reject));
    });
  }
}

interface OpenChat {
  catchingUp: Map<string, Promise<unknown>>;
  /** Each file's queue of records still being made ready, so lines go in in call order. */
  chains: Map<string, Promise<unknown>>;
  dir: string;
  fold: ChatFold;
  /** What `outdated` was as the fold began to be read from the files. */
  foldedAt: number;
  id: ChatId;
  logs: Map<StoreId.Session, OwnFile>;
  settings?: OwnFile;
  /** How often a fold of the chat was left other than its files, by a write it holds that failed. */
  outdated: number;
  /** In the order they were queued. */
  queue: Set<QueuedLine>;
  /** The chat being folded again from its files (`#refold`). */
  refolding?: Promise<void>;
  /** When a write that failed may have it folded again, on `performance.now()`'s clock. */
  refoldFrom: number;
  /**
   * Sessions whose log this device opens again before its next write to it,
   * since another device's records of them were folded in after it opened.
   */
  reopen: Set<StoreId.Session>;
  roomWaits: RoomWaits;
  writes: Set<Promise<unknown>>;
}

interface ChatEntry {
  /** When it was last used, by a count that only goes up. */
  lastUsed: number;
  open?: OpenChat;
  pins: number;
  /** The chat being folded, until it is. */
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
  /** The words each chat's replies have still arriving, on disk (`arriving-words.ts`). */
  #arriving = new Map<ChatId, ArrivingWords>();
  #chats = new Map<ChatId, ChatEntry>();
  readonly #dirOf: (chatId: ChatId) => string;
  #disposed = false;
  readonly #fsync: boolean;
  readonly #keepUnpinned: number;
  readonly #keepUnpinnedBytes: number;
  readonly #launchedAt: Date | undefined;
  #live = new Map<ChatId, Map<StoreId.Session, LiveState>>();
  readonly #now: () => Date;
  readonly #onError: (error: unknown) => void;
  readonly #onUnread: (error: Error, chatId: ChatId) => void;
  readonly #refoldRestMs: number;
  readonly #roomToSave: ChatRecordsOptions["roomToSave"];
  /** Chats being trashed, which take no reads or writes (`refuse`). */
  #refused = new Set<ChatId>();
  /** Chats whose interrupted calls this process has settled. */
  #swept = new Set<ChatId>();
  #throttles = new Map<string, LiveThrottle>();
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
    launchedAt,
    now = getCurrentDate,
    onError = noop,
    onUnread = onError,
    refoldRestMs = REFOLD_REST_MS,
    roomToSave,
    workspaceRoot,
  }: ChatRecordsOptions) {
    this.#workspaceRoot = workspaceRoot;
    this.#app = app;
    this.device = device;
    this.#dirOf = dirOf;
    this.#fsync = fsync;
    this.#keepUnpinned = keepUnpinned;
    this.#keepUnpinnedBytes = keepUnpinnedBytes;
    this.#launchedAt = launchedAt;
    this.#now = now;
    this.#onError = onError;
    this.#onUnread = onUnread;
    this.#refoldRestMs = refoldRestMs;
    this.#roomToSave = roomToSave;
  }

  /** When the app launched (`ChatRecordsOptions.launchedAt`). */
  get launchedAt(): Date | undefined {
    return this.#launchedAt;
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

  async #foldFiles(dir: string): Promise<ChatFold> {
    const fold = this.#newFold(dir);
    for (const name of await recordFiles(dir)) {
      fold.add(name, await fs.readFile(path.join(dir, name)), 0);
    }
    return fold;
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
    const arriving = this.#arriving.get(chatId);
    this.#arriving.delete(chatId);
    const arrivingStopped = arriving?.stop();
    this.#live.delete(chatId);
    this.#stopThrottles(chatId);
    const entry = this.#chats.get(chatId);
    this.#chats.delete(chatId);
    const chat = entry && (await onceFolded(entry));
    if (chat) {
      await settled(chat);
      await this.#commitAll(chat);
    }
    await arrivingStopped;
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
    const arriving = [...this.#arriving.values()].map((words) => words.stop());
    this.#arriving.clear();
    this.#live.clear();
    const entries = [...this.#chats.values()];
    this.#chats.clear();
    await Promise.all(arriving);
    await Promise.all(
      entries.map(async (entry) => {
        const chat = await onceFolded(entry);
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
    const chat = entry && (await onceFolded(entry));
    if (chat) {
      await Promise.allSettled(chat.writes);
    }
  }

  /**
   * Whether the chat has records written here that are not yet in its
   * files, or failed to be: a read of it is then not what its files say.
   */
  isWriting(chatId: ChatId): boolean {
    const chat = this.#chats.get(chatId)?.open;
    return chat !== undefined && (chat.writes.size > 0 || isStale(chat));
  }

  /**
   * How far the chat as held here has read each of its files, or nothing
   * for a chat not held, which a read folds from its files as they are.
   */
  readTo(chatId: ChatId): Map<string, number> | undefined {
    return this.#chats.get(chatId)?.open?.fold.readTo();
  }

  /** The chat as it stands: its fold, and its running turns. */
  read(chatId: ChatId): Promise<ChatRead> {
    return this.#with(chatId, (chat) => ({
      chat: chat.fold.chat(),
      live: this.#liveOf(chatId),
      load: async (name) =>
        queuedBlob(chat, name) ?? fs.readFile(blobPath(chat.dir, name)),
      loadPromptly: async (name) =>
        queuedBlob(chat, name) ??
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
   * current, but for one the fold has nothing of, which the copier took in
   * from the workspace folder (a restore) or put back with a chat it had
   * moved aside, folded whole. Answers whether the chat was held.
   *
   * A session that changed has this device's log of it opened again before
   * the next write to it, behind the writes already queued, so a log that
   * carries on after another device's records starts anew saying so
   * (`openLog`).
   */
  async catchUp(chatId: ChatId): Promise<boolean> {
    // Its first fold may have read a file before all of it had arrived.
    const entry = this.#chats.get(chatId);
    if (entry && !entry.open) {
      await entry.ready?.catch(noop);
    }
    const chat = entry?.open;
    if (!chat || this.#disposed) {
      return false;
    }
    const before = new Map(
      chat.fold.chat().sessions.map((session) => [session.id, session]),
    );
    // Again where the chat was folded anew meanwhile: that fold may have read
    // a file before all of it had arrived.
    let fold: ChatFold | undefined;
    while (fold !== chat.fold) {
      fold = chat.fold;
      await this.#readOthers(chat);
    }
    for (const session of chat.fold.chat().sessions) {
      if (before.get(session.id) !== session && chat.logs.has(session.id)) {
        chat.reopen.add(session.id);
      }
    }
    return true;
  }

  /**
   * Reads what grew of the files this device does not write into the chat's
   * fold, and answers once no other fold of the chat is under way.
   */
  async #readOthers(chat: OpenChat): Promise<void> {
    const others = (await recordFiles(chat.dir)).filter((name) => {
      const parsed = parseRecordFileName(name);
      if (parsed?.device !== this.device) {
        return true;
      }
      // This device's file that arrived behind its writes' back (the copier
      // taking it in, or putting back a folder it had moved aside): one the
      // fold has nothing of, unless a log is still being opened here, whose
      // first lines are queued.
      return (
        chat.fold.cursor(name).offset === 0 &&
        (parsed.copy !== undefined ||
          parsed.kind !== "log" ||
          chat.logs.get(parsed.session)?.isOpen !== false)
      );
    });
    let refold = false;
    for (const name of others) {
      if (refold) {
        break;
      }
      refold =
        (await inTurn(chat, name, () => grownInto(chat, name))) === "replaced";
    }
    // One under way may have read the file before it was replaced.
    await chat.refolding?.catch(noop);
    if (refold) {
      await this.#refold(chat);
    }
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
      if (chat.fold.has(start.id)) {
        return false;
      }
      const { writer } = this.#logFile(chat, start.id, start);
      recordChanged(chat.id, "session");
      return this.#track(chat, writer.then(noop)).then(() => true);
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
   * words. The messages it takes the place of (`replaces`) go in that write
   * too, so neither a crash nor a failure leaves both versions of an edit.
   */
  appendMessageWithParts(
    chatId: ChatId,
    { parts, ...message }: SessionMessage.WithParts,
    replaces?: { edited: StoreId.Message; messages: StoreId.Message[] },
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
          ...(replaces && replaces.messages.length > 0
            ? [
                this.#retractRecord(
                  chat,
                  message.metadata.sessionId,
                  replaces.messages,
                  replaces.edited,
                ),
              ]
            : []),
        ],
        {
          commit:
            isCommitMessage(message) ||
            parts.some((part) => isCommitPart(part)),
        },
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
    return this.#with(chatId, (chat) =>
      this.#logTogether(chat, sessionId, [
        this.#retractRecord(chat, sessionId, messages, edited),
      ]),
    );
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
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, {
        t: "rollover",
        at: this.#now(),
        after,
        ...(usableTokens !== undefined && { usableTokens }),
        ...(windows !== undefined && { windows }),
      }),
    );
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
      const read = foldedSession(chat, sessionId);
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
      const last = read?.turnRecords?.findLast(
        ({ device }) => device === this.device,
      );
      // The turn its log leaves open, whatever was sent since; one stopped
      // before its begin was written is read from the messages.
      const turn = !endsTurn
        ? undefined
        : last?.t === "turnBegan"
          ? last.turn
          : sessionTurns(chat.fold.chat(), sessionId).findLast(
              ({ device }) => device === this.device,
            )?.message;
      return this.#log(chat, sessionId, {
        t: "stop",
        at,
        by,
        ...(turn === undefined ? {} : { turn }),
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
   * leaves the message with no turn, which the next open begins and ends as
   * cut off (`unmarkedCutOff`).
   */
  turnBegan(
    chatId: ChatId,
    sessionId: StoreId.Session,
    { after, ask }: { after: StoreId.Message; ask?: string | undefined },
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      const read = foldedSession(chat, sessionId);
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
      return this.#log(chat, sessionId, {
        t: "turnBegan",
        at: this.#now(),
        turn: opener?.id ?? after,
        ...(runsFor === undefined ? {} : { ask: runsFor }),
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
    const last = foldedSession(chat, sessionId)?.turnRecords?.findLast(
      ({ device }) => device === this.device,
    );
    return last?.t === "turnBegan"
      ? this.#log(
          chat,
          sessionId,
          { t: "turnEnded", at: this.#now(), how, turn: last.turn },
          { commit },
        )
      : undefined;
  }

  /** The hosts the session's browser has been on, the whole list. */
  sites(
    chatId: ChatId,
    sessionId: StoreId.Session,
    visited: string[],
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, { t: "sites", at: this.#now(), visited }),
    );
  }

  /** Something this device asks another device to do, whole, as it has it now. */
  deviceAsk(
    chatId: ChatId,
    sessionId: StoreId.Session,
    ask: DeviceAsk,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, { t: "deviceAsk", at: this.#now(), ask }),
    );
  }

  /** This device's answer to an ask that names it, written once, before it acts. */
  deviceAnswer(
    chatId: ChatId,
    sessionId: StoreId.Session,
    answer: DeviceAnswer,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, {
        t: "deviceAnswer",
        at: this.#now(),
        ...answer,
      }),
    );
  }

  /** That this device is done with a turn ask it took, and how it came out. */
  deviceDone(
    chatId: ChatId,
    sessionId: StoreId.Session,
    done: DeviceDone,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, { t: "deviceDone", at: this.#now(), ...done }),
    );
  }

  /** An ask whole, as this device, the one it belongs to, has it now. */
  ask(
    chatId: ChatId,
    sessionId: StoreId.Session,
    ask: AskRecord,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, { t: "ask", at: this.#now(), ask }),
    );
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
      ref = { at, device: this.device };
      return this.#log(chat, sessionId, { t: "answer", at, ...answer });
    });
    if (ref === undefined) {
      throw new Error(`No answer was written to chat ${chatId}`);
    }
    return ref;
  }

  /** The person ticking or unticking an item of a task list in a reply. */
  tick(
    chatId: ChatId,
    sessionId: StoreId.Session,
    tick: ChecklistTick,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, { t: "tick", at: this.#now(), ...tick }),
    );
  }

  /** The person editing a message card in a reply, or reverting it. */
  cardEdit(
    chatId: ChatId,
    sessionId: StoreId.Session,
    edit: MessageCardEdit,
  ): Promise<void> {
    return this.#with(chatId, (chat) =>
      this.#log(chat, sessionId, { t: "cardEdit", at: this.#now(), ...edit }),
    );
  }

  /**
   * One of a session's settings, in this device's settings file. A value the
   * session already has writes nothing, so it keeps the moment it was first
   * set. A `computer` is compared with this device's own pick alone, and a
   * `model` with the account it is on too.
   */
  setting(
    chatId: ChatId,
    sessionId: StoreId.Session,
    change: SettingChange,
    { byApp }: SettingOptions = {},
  ): Promise<void> {
    return this.#with(chatId, (chat) => {
      requireSession(chat, sessionId);
      const settings = foldedSession(chat, sessionId)?.settings;
      const current =
        change.field === "computer"
          ? settings?.computerBy?.[this.device]
          : settings?.[change.field];
      const isSameAccount =
        change.field !== "model" || settings?.model?.account === change.account;
      if (
        current &&
        (byApp || (isSameAccount && isEqual(current.value, change.value)))
      ) {
        return undefined;
      }
      return this.#set(chat, {
        ...change,
        // Newer than the value it replaces, even when that one came from a
        // computer whose clock runs ahead, or the fold keeps the old one.
        at: byApp ? new Date(0) : newerThan(this.#now(), current?.at),
        session: sessionId,
      });
    });
  }

  /** Queues a line for this device's settings file. */
  #set(
    chat: OpenChat,
    setting: SettingChange & Pick<SettingRecord, "at" | "session">,
    options?: QueueOptions,
  ): Promise<void> {
    return this.#queue(
      chat,
      "settings",
      this.#settingsFile(chat),
      [{ body: { ...setting, device: this.device, t: "set" } }],
      options,
    );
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
   *
   * It never waits for room on a full disk: where a save of the chat's does,
   * or comes to before the line is in its place, it rejects with that save's
   * error, and the save waits on.
   *
   * With `ofThisDevice`, it says only what it had read of this device's own
   * logs: for what landed in them while the chat a first delete was written
   * for was stopping, without taking in what another device's brought since.
   */
  async deleted(
    chatId: ChatId,
    sessionId: StoreId.Session,
    { ofThisDevice = false }: { ofThisDevice?: boolean } = {},
  ): Promise<void> {
    await this.#with(chatId, (chat) =>
      chat.roomWaits.failOver(
        this.landed(chatId).then(() => this.catchUp(chatId)),
      ),
    );
    await this.#with(chatId, async (chat) => {
      const standing = foldedSession(chat, sessionId)?.settings.archived;
      const at = this.#now();
      const archived =
        standing?.value === true
          ? { at: standing.at, wrote: false }
          : { at: newerThan(at, standing?.at), wrote: true };
      const all = chat.fold.seqsRead(sessionId);
      const read = ofThisDevice
        ? pick(all, (_seq, stem) => deviceOfStem(stem) === this.device)
        : all;
      await this.#log(
        chat,
        sessionId,
        { t: "delete", at, archived, read },
        { commit: true, failsAtOnce: true, quietly: true },
      );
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
      const standing = foldedSession(chat, sessionId)?.settings.archived;
      const named = deletesTogether(foldedSession(chat, sessionId)?.deletion);
      const at = this.#now();
      await this.#log(
        chat,
        sessionId,
        { t: "putBack", at },
        { commit: true, quietly: true },
      );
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

  /**
   * Writes the `archived` line the deleted chat's deletes name where none as
   * new stands. A crash or a full disk between a `delete` and its line leaves
   * a chat that older builds go on listing.
   */
  async finishDelete(
    chatId: ChatId,
    sessionId: StoreId.Session,
  ): Promise<void> {
    await this.#with(chatId, async (chat) => {
      const standing = foldedSession(chat, sessionId)?.settings.archived;
      const named = deletesTogether(
        foldedSession(chat, sessionId)?.deletion,
      )?.archivedAt;
      if (named && (standing === undefined || standing.at < named)) {
        await this.#archive(chat, sessionId, { at: named, value: true });
      }
    });
  }

  /** Writes the `archived` line of a delete or a put back, reporting one that fails. */
  async #archive(
    chat: OpenChat,
    sessionId: StoreId.Session,
    { at, value }: { at: Date; value: boolean },
  ): Promise<void> {
    await this.#set(
      chat,
      { at, field: "archived", session: sessionId, value },
      { commit: true, quietly: true },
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
        this.#arriving.get(chatId)?.changed();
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
        if (isWords(part)) {
          this.#wordsArriving(chatId).changed();
        }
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
          this.#arriving.get(chatId)?.changed();
          return written;
        }),
    };
  }

  #message(
    chat: OpenChat,
    message: SessionMessage.Type,
    commit: boolean,
  ): Promise<void> {
    return this.#logTogether(
      chat,
      message.metadata.sessionId,
      [this.#messageRecord(chat, message)],
      { commit },
    );
  }

  #messageRecord(chat: OpenChat, message: SessionMessage.Type): RecordToQueue {
    const { sessionId } = message.metadata;
    return {
      body: {
        t: "message",
        at: this.#now(),
        message: messageToRecord(message),
      },
      changed: () =>
        recordMessageChanged(chat.id, {
          id: message.id,
          removed: false,
          sessionId,
        }),
    };
  }

  #part(
    chat: OpenChat,
    part: SessionMessagePart.Type,
    commit: boolean,
  ): Promise<void> {
    return this.#logTogether(
      chat,
      part.metadata.sessionId,
      [this.#partRecord(chat, part)],
      { commit },
    );
  }

  #retractRecord(
    chat: OpenChat,
    sessionId: StoreId.Session,
    messages: StoreId.Message[],
    edited?: StoreId.Message,
  ): RecordToQueue {
    return {
      body: {
        t: "retract",
        at: this.#now(),
        messages,
        ...(edited !== undefined && { edited }),
      },
      changed: () => {
        for (const id of messages) {
          recordMessageChanged(chat.id, { id, removed: true, sessionId });
        }
      },
    };
  }

  #partRecord(chat: OpenChat, part: SessionMessagePart.Type): RecordToQueue {
    const { messageId, sessionId } = part.metadata;
    const { blobs, part: kept } = partToRecord(
      this.#workspaceRoot === undefined
        ? part
        : portablePart(part, this.#workspaceRoot, chat.dir),
    );
    return {
      blobs,
      body: { t: "part", at: this.#now(), part: kept },
      changed: () =>
        recordMessageChanged(chat.id, {
          id: messageId,
          removed: false,
          sessionId,
        }),
      part,
    };
  }

  /** Queues a record for this device's log of a session. */
  #log(
    chat: OpenChat,
    sessionId: StoreId.Session,
    body: Unsequenced<LogRecord>,
    options?: QueueOptions,
  ): Promise<void> {
    return this.#logTogether(chat, sessionId, [{ body }], options);
  }

  /** Queues records for this device's log of a session, all of them written or none. */
  #logTogether(
    chat: OpenChat,
    sessionId: StoreId.Session,
    records: readonly RecordToQueue[],
    options?: QueueOptions,
  ): Promise<void> {
    const file = this.#logFile(chat, sessionId);
    return this.#queue(chat, `log ${sessionId}`, file, records, {
      ...options,
      roomToSave: (error) => this.#hasRoom(chat, sessionId, error),
    });
  }

  #hasRoom(
    chat: OpenChat,
    sessionId: StoreId.Session,
    error: unknown,
  ): Promise<boolean> {
    const isRoom = this.#roomToSave?.(chat.id, sessionId, error);
    if (!isRoom) {
      return Promise.resolve(false);
    }
    chat.roomWaits.add(isRoom, error);
    return isRoom;
  }

  /**
   * Folds records in this tick, at the places their lines will have, and
   * announces them; then appends the lines in one write behind every one
   * queued for the file before them, the blobs of them all written first.
   * Resolves once the lines are in the file, and synced when they are a
   * commit point; where any of that fails, none of them is still queued. A
   * record that would not read back has all of them refused.
   */
  #queue(
    chat: OpenChat,
    key: string,
    file: OwnFile,
    records: readonly RecordToQueue[],
    {
      commit = false,
      failsAtOnce = false,
      quietly = false,
      roomToSave,
    }: QueueOptions = {},
  ): Promise<void> {
    const lines: QueuedLine[] = [];
    // Whether any was still queued.
    const drop = () => {
      const dropped = lines.filter((line) => chat.queue.delete(line));
      if (dropped.length > 0) {
        chat.outdated += 1;
      }
      return dropped.length > 0;
    };
    for (const { body, blobs, part } of records) {
      const queued = queueLine(chat, file, body, {
        ...(blobs && { blobs }),
        ...(part && { part }),
      });
      if (!queued) {
        drop();
        return Promise.reject(
          new Error(
            `This ${body.t} record would not read back from ${file.name}`,
          ),
        );
      }
      lines.push(queued);
    }
    const changed = () => {
      for (const record of records) {
        if (record.changed) {
          record.changed();
        } else {
          recordChanged(chat.id, "session");
        }
      }
    };
    if (!quietly) {
      changed();
    }
    const ready = (chat.chains.get(key) ?? Promise.resolve()).then(async () => {
      const writer = await file.writer;
      for (const { blobs } of lines) {
        for (const [name, bytes] of blobs ?? []) {
          await writtenOnceRoom(
            () => writeBlob(chat.dir, name, bytes),
            roomToSave,
          );
        }
      }
      return writer;
    });
    const appended = (
      failsAtOnce ? chat.roomWaits.failOver(ready) : ready
    ).then(
      // Not awaited, so the records queued behind them go in the same burst.
      (writer) => ({
        writer,
        written: writer.appendLines(lines, { failsAtOnce }),
      }),
    );
    // Lines that fail at once can be done before the ones ahead of them are.
    chat.chains.set(key, Promise.allSettled([ready, appended]));
    const land = async () => {
      try {
        const { writer, written } = await appended;
        await written;
        await caughtUp(chat, file);
        for (const line of lines) {
          chat.queue.delete(line);
        }
        if (commit && this.#fsync) {
          await writer.commit({ failsAtOnce });
        }
      } catch (error) {
        // Lines in the file that could not be synced are still read.
        if (drop()) {
          changed();
        }
        throw error;
      }
    };
    return this.#track(chat, land());
  }

  /**
   * Folds the chat again from its files, with every line still queued over
   * them, and puts that fold in place of the one it has. `moved` is a file
   * that turned out to be another than its queued lines were folded for,
   * which are given their places anew.
   */
  async #refold(chat: OpenChat, moved?: MovedFile): Promise<void> {
    while (chat.refolding) {
      if (!moved) {
        return chat.refolding;
      }
      await chat.refolding.catch(noop);
    }
    const started = performance.now();
    chat.refolding = this.#foldAgain(chat, moved)
      .catch((error: unknown) => {
        delete chat.refolding;
        chat.outdated += 1;
        throw error;
      })
      .finally(() => {
        const now = performance.now();
        chat.refoldFrom =
          now + Math.min((now - started) * REFOLD_REST, this.#refoldRestMs);
      });
    return chat.refolding;
  }

  async #foldAgain(chat: OpenChat, moved?: MovedFile): Promise<void> {
    // A write that fails from here on may be in no file as it was read.
    const { dir, outdated } = chat;
    const fold = await this.#foldFiles(dir);
    // And what the other fold was handed meanwhile, until there is nothing.
    const read = new Map<string, number>();
    for (;;) {
      const behind = [...chat.fold.readTo()].find(
        ([name, offset]) =>
          fold.cursor(name).offset < offset && read.get(name) !== offset,
      );
      if (!behind) {
        break;
      }
      const [name, offset] = behind;
      read.set(name, offset);
      await grownInto({ dir, fold }, name);
    }
    // From here on in one tick, so every write is in one fold or the other.
    if (moved) {
      moved.file.name = moved.name;
      if (moved.first) {
        chat.queue.delete(moved.first);
      }
    }
    // A file still being opened may have more in it than when its lines were
    // given their places, so they go after what is read of it now.
    const nextSeq = (name: string) =>
      Math.max(fold.nextSeq(name), name === moved?.name ? moved.nextSeq : 0);
    for (const queued of chat.queue) {
      const { file } = queued;
      if (!file.isOpen) {
        queued.seq = nextSeq(file.name);
        queued.line = lineWithSeq(queued.line, queued.seq);
      }
      fold.queue(file.name, queued.line);
    }
    for (const file of [moved?.file, chat.settings, ...chat.logs.values()]) {
      if (file && !file.isOpen) {
        file.nextSeq = nextSeq(file.name);
      }
    }
    chat.fold = fold;
    chat.foldedAt = outdated;
    delete chat.refolding;
  }

  /**
   * This device's log of a session, opened by the first write to it. Which
   * log that is and the next `seq` in it are taken from what the chat's fold
   * has read, in this tick, so a write is folded where its line will be.
   * `openLog` then goes by the files themselves, and where it comes to
   * another log, or finds more in it, the queued lines are placed anew.
   * `start` is what a session the chat does not have yet begins with.
   */
  #logFile(
    chat: OpenChat,
    sessionId: StoreId.Session,
    start?: SessionStart,
  ): OwnFile {
    const existing = chat.logs.get(sessionId);
    if (existing && !chat.reopen.has(sessionId)) {
      return existing;
    }
    chat.reopen.delete(sessionId);
    const said = this.#header(chat, sessionId, start);
    const { highest, newest } = chat.fold.logsOf(sessionId, this.device);
    // Where this device left its last log, which may have been put back
    // since as an older copy, or be gone: then that is where it goes on from.
    const left = ownLogCursor(chat.id, sessionId);
    const last = left && ownLog(left.name, said);
    const isBehind =
      last !== undefined &&
      left !== undefined &&
      left.cursor.size > chat.fold.cursor(left.name).offset;
    const continues = isBehind
      ? withSeen(said.continues, { [last.stem]: left.cursor.lastSeq })
      : said.continues;
    const header = { ...said, ...(continues && { continues }) };
    const carriesOn =
      newest?.header !== undefined &&
      !(
        isBehind &&
        last.generation >= (ownLog(newest.name, said)?.generation ?? 0)
      ) &&
      !readMoreThan(header, newest.header);
    const name = carriesOn
      ? newest.name
      : logFileName(
          sessionId,
          this.device,
          Math.max(highest, last?.generation ?? 0) + 1,
        );
    // Opened again once what was queued for the log it had has landed, or two
    // writers would be at one file. Taken now: the write about to be queued
    // waits on this, so it must not be among what this waits on.
    const behind = existing && Promise.allSettled(chat.writes);
    const file: OwnFile = {
      end: 0,
      isOpen: false,
      name,
      nextSeq: 0,
      writer: Promise.resolve(behind).then(() =>
        this.#openLog(chat, sessionId, { carriesOn, file, first, header }),
      ),
    };
    file.writer.catch(noop);
    chat.logs.set(sessionId, file);
    // One that carries on in a log not in its file yet has a header too, or
    // its lines would have none if the write that starts that log failed.
    const first =
      carriesOn && chat.fold.cursor(name).offset > 0
        ? undefined
        : queueLine(chat, file, headerRecord(header));
    if (carriesOn) {
      file.nextSeq = chat.fold.nextSeq(name);
    }
    return file;
  }

  /**
   * Opens the log `file` stands for, `first` being the header queued for one
   * that is not in its file yet. Where the files say another log, or more in
   * it than was read, its queued lines are placed anew before any is written.
   */
  async #openLog(
    chat: OpenChat,
    sessionId: StoreId.Session,
    {
      carriesOn,
      file,
      first,
      header,
    }: {
      carriesOn: boolean;
      file: OwnFile;
      first: QueuedLine | undefined;
      header: LogHeader;
    },
  ): Promise<LogWriter> {
    try {
      // Where this device last left the log, read once what was queued for it
      // has landed, so one put back as an older copy is not written on top of.
      const last = ownLogCursor(chat.id, sessionId);
      const writer = await openLog({
        dir: chat.dir,
        fileRead: (name) => chat.fold.fileRead(name),
        header,
        ...(last && { last }),
        // Kept once the lines are on disk, so the row never says more
        // than a crash leaves of the file.
        onCommit: (cursor) => {
          keepOwnLogCursor(chat.id, sessionId, file.name, cursor);
        },
        // Its header comes before which log it is.
        onWrite: (bytes, offset) => {
          if (file.isOpen) {
            wrote(chat, file, bytes, offset);
          }
        },
        roomToSave: (error) => this.#hasRoom(chat, sessionId, error),
      });
      const name = path.basename(writer.path);
      const { lastSeq, tailHash: hash } = writer.cursor();
      const isAsFolded =
        name === file.name &&
        (first && !carriesOn
          ? hash === tailHash(Buffer.from(first.line))
          : isAsRead(chat, file, { lastSeq }));
      if (!isAsFolded) {
        // The header stays queued until then: a fold already on its way
        // reads nothing of a log's lines without one.
        await this.#refold(chat, {
          file,
          ...(first && { first }),
          name,
          nextSeq: lastSeq + 1,
        });
      } else if (first) {
        chat.queue.delete(first);
        if (!carriesOn) {
          wrote(chat, file, Buffer.from(first.line), 0);
        }
      }
      file.isOpen = true;
      return writer;
    } catch (error) {
      // Opened again by the next write, rather than failing every one after.
      if (chat.logs.get(sessionId) === file) {
        chat.logs.delete(sessionId);
      }
      if (first && chat.queue.delete(first)) {
        chat.outdated += 1;
        recordChanged(chat.id, "session");
      }
      throw error;
    }
  }

  #settingsFile(chat: OpenChat): OwnFile {
    if (chat.settings) {
      return chat.settings;
    }
    const name = settingsFileName(this.device);
    const file: OwnFile = {
      end: 0,
      isOpen: false,
      name,
      nextSeq: chat.fold.nextSeq(name),
      writer: openSettingsFile(chat.dir, this.device, {
        onWrite: (bytes, offset) => {
          wrote(chat, file, bytes, offset);
        },
      }).then(async (writer) => {
        const found = writer.cursor();
        if (!isAsRead(chat, file, found)) {
          const nextSeq = found.lastSeq + 1;
          await this.#refold(chat, { file, name, nextSeq });
        }
        file.isOpen = true;
        return writer;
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
  #header(
    chat: OpenChat,
    sessionId: StoreId.Session,
    start: SessionStart | undefined,
  ): LogHeader {
    const known = foldedSession(chat, sessionId);
    const said = start ?? (known && startOf(known));
    if (!said) {
      throw new Error(`Chat ${chat.id} has no session ${sessionId}`);
    }
    const continues = chat.fold.continuesFor(sessionId);
    return {
      app: this.#app,
      at: this.#now(),
      chat: chat.id,
      createdAt: said.createdAt,
      device: this.device,
      id: said.id,
      ...(said.parent !== undefined && { parent: said.parent }),
      ...(said.forkedAt !== undefined && { forkedAt: said.forkedAt }),
      ...(said.handle !== undefined && { handle: said.handle }),
      ...(said.startedAs !== undefined && { startedAs: said.startedAs }),
      ...(Object.keys(continues).length > 0 && { continues }),
    };
  }

  /**
   * Runs `run` on the chat in this tick when it is folded and nothing is
   * queued behind its fold, and behind the fold otherwise, in call order
   * either way. After a write that failed it is folded again first.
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
    const { open } = entry;
    if (open && !isStale(open) && entry.waiting === 0) {
      try {
        return Promise.resolve(run(open));
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
    if (!entry.ready) {
      const ready = open ? this.#asFiled(open) : this.#load(chatId, entry);
      entry.ready = ready;
      const done = () => {
        delete entry.ready;
      };
      ready.then(done, done);
    }
    return this.#behind(entry, entry.ready, run);
  }

  /** The chat once its fold holds no write that failed, folded again when it may be (`REFOLD_REST`). */
  async #asFiled(chat: OpenChat): Promise<OpenChat> {
    while (isStale(chat)) {
      const wait = chat.refoldFrom - performance.now();
      if (wait > 0) {
        await sleep(wait);
      }
      await this.#refold(chat);
    }
    return chat;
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
    const fold = await this.#foldFiles(dir);
    const words = this.#swept.has(chatId) ? [] : await readArrivingWords(dir);
    const chat: OpenChat = {
      catchingUp: new Map(),
      chains: new Map(),
      dir,
      fold,
      foldedAt: 0,
      id: chatId,
      logs: new Map(),
      outdated: 0,
      queue: new Set(),
      refoldFrom: 0,
      reopen: new Set(),
      roomWaits: new RoomWaits(),
      writes: new Set(),
    };
    entry.open = chat;
    if (!this.#swept.has(chatId)) {
      this.#swept.add(chatId);
      this.#sweep(chat, words);
    }
    this.#trim();
    return chat;
  }

  /**
   * Settles what a process of this device's that is gone left in flight in
   * each session: the calls in its newest reply that never finished, as
   * interrupted, the words it still had arriving (`words`), done where they
   * stopped, the reply itself, as cut off, by the app closing or, for a
   * reply since this launch (`launchedAt`), by chats restarting, and the
   * turn, as ended by that. A turn that left neither (`unmarkedCutOff`) is
   * given an empty reply cut off the same way, so whatever reads the
   * messages, on any device, reads it as interrupted. Another device's are
   * its own to settle, since that device may still be at work. Once they are
   * settled it names their sessions on `sessions.cutOff`, which is how a chat
   * hears of a task a crash ended (`lib/chat/wake.ts`), and the app of a turn
   * of the chat's own (`lib/tell-app-of-chats.ts`).
   *
   * A draft's message with nothing in it is one whose write was cut between
   * its line and its words': it goes from the session, so its draft, which
   * still has them, reads as not sent.
   */
  #sweep(chat: OpenChat, words: SessionMessagePart.Type[]): void {
    const now = this.#now();
    const cutOff: StoreId.Session[] = [];
    const settling: Promise<void>[] = [];
    // Each write makes the chat's folder where there is none, so a path that
    // is missing means the folder was moved out meanwhile, as another device's
    // delete of the chat does (`records-copy.ts`), and nothing is left to settle.
    let isAllWritten = true;
    const onUnwritten = (error: unknown) => {
      isAllWritten = false;
      if (!isMissing(error)) {
        this.#onError(error);
      }
    };
    const isSinceLaunch = (date: Date) =>
      this.#launchedAt !== undefined && date >= this.#launchedAt;
    let chatTurn: { at: Date; scheduledRun: boolean } | undefined;
    const noteChatTurn = (session: FoldedSession, at: Date) => {
      if (session.parent === undefined && isSinceLaunch(at)) {
        const asked = session.messages.findLast(({ role }) => role === "user");
        chatTurn = {
          at,
          scheduledRun:
            asked?.parts.some(({ type }) => type === "data-scheduledRun") ===
            true,
        };
      }
    };
    const closedOn = (restarted: boolean) => ({
      error: {
        appClosed: true as const,
        kind: "aborted" as const,
        message: "Aborted",
        reason: "unknown" as const,
        ...(restarted && { restarted: true as const }),
      },
      finishedAt: now,
      finishReason: "aborted" as const,
    });
    for (const session of chat.fold.chat().sessions) {
      const wordless = session.messages
        .filter(
          ({ id, metadata, parts, role }) =>
            role === "user" &&
            parts.length === 0 &&
            metadata.fromDraft !== undefined &&
            session.writtenBy.get(id) === this.device,
        )
        .map(({ id }) => id);
      if (wordless.length > 0) {
        settling.push(
          this.#logTogether(chat, session.id, [
            this.#retractRecord(chat, session.id, wordless),
          ]).catch(onUnwritten),
        );
      }
    }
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
      const restarted = isSinceLaunch(message.metadata.createdAt);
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
                errorText: restarted
                  ? RESTARTED_TOOL_CALL_ERROR_TEXT
                  : INTERRUPTED_TOOL_CALL_ERROR_TEXT,
                metadata: { ...part.metadata, endedAt: now },
                state: "output-error",
              }),
              true,
            ).catch(onUnwritten),
          );
          wasCutOff = true;
        }
      }
      if (message.metadata.finishedAt === undefined) {
        wasCutOff = true;
        for (const arrived of words) {
          const part =
            arrived.metadata.messageId === message.id &&
            !parts.some(({ metadata }) => metadata.id === arrived.metadata.id)
              ? asCutOff(arrived, now)
              : undefined;
          if (part) {
            settling.push(this.#part(chat, part, false).catch(onUnwritten));
          }
        }
        settling.push(
          this.#message(
            chat,
            {
              ...message,
              metadata: { ...message.metadata, ...closedOn(restarted) },
            },
            true,
          ).catch(onUnwritten),
        );
      }
      if (wasCutOff) {
        cutOff.push(session.id);
        noteChatTurn(session, message.metadata.createdAt);
      }
    }
    const endTurn = (id: StoreId.Session) => {
      // One a power cut takes is written again at the next open.
      const ended = this.#endTurn(chat, id, "cutOff", { commit: false });
      if (ended) {
        settling.push(ended.catch(onUnwritten));
        if (!cutOff.includes(id)) {
          cutOff.push(id);
        }
      }
    };
    const settleUnmarked = (id: StoreId.Session) => {
      const folded = chat.fold.chat();
      const session = folded.sessions.find((each) => each.id === id);
      const unmarked =
        session &&
        unmarkedCutOff(folded, session, { device: this.device, now });
      if (session && unmarked) {
        noteChatTurn(session, unmarked.at);
        if (!unmarked.hasBegun) {
          settling.push(
            this.#log(chat, id, {
              t: "turnBegan",
              at: now,
              turn: unmarked.message,
            }).catch(onUnwritten),
          );
        }
        settling.push(
          this.#message(
            chat,
            {
              id: StoreId.newMessageId(),
              metadata: {
                ...closedOn(isSinceLaunch(unmarked.at)),
                createdAt: now,
                modelId: SYNTHETIC_MODEL_ID,
                providerId: "system",
                sessionId: id,
                synthetic: true,
              },
              role: "assistant",
            },
            true,
          ).catch(onUnwritten),
        );
      }
      endTurn(id);
    };
    for (const { id } of chat.fold.chat().sessions) {
      if (cutOff.includes(id)) {
        endTurn(id);
      } else {
        settleUnmarked(id);
      }
      // With that turn ended, a message that waited behind it reads as one
      // whose own turn never began.
      settleUnmarked(id);
    }
    if (words.length > 0) {
      void Promise.all(settling)
        .then(() => (isAllWritten ? removeArrivingWords(chat.dir) : undefined))
        .catch(this.#onError);
    }
    if (cutOff.length > 0) {
      void Promise.all(settling).then(() => {
        publisher.publish("sessions.cutOff", {
          at: now,
          ...(chatTurn && { chatTurn }),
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

  #wordsArriving(chatId: ChatId): ArrivingWords {
    const existing = this.#arriving.get(chatId);
    if (existing) {
      return existing;
    }
    const arriving = new ArrivingWords(this.#dirOf(chatId), () =>
      [...(this.#live.get(chatId)?.values() ?? [])].flatMap(({ parts }) =>
        [...parts.values()].filter(isWords),
      ),
    );
    this.#arriving.set(chatId, arriving);
    return arriving;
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
 * This process's chat records, made from the workspace's places the first
 * time they are asked for, and again for places that name another
 * device. Only the main thread of the process the workspace runs in writes
 * or reads records.
 */
export function chatRecords(): ChatRecords {
  if (!isMainThread || keptOnMain) {
    throw new Error("Chat records are written and read on the main thread");
  }
  const installed = writingChatRecords();
  if (installed) {
    return installed;
  }
  const places = workspacePlaces();
  if (made?.device !== places.deviceId) {
    made?.dispose().catch(report);
    made = new ChatRecords({
      app: places.appVersion,
      device: places.deviceId,
      dirOf: recordsDir,
      onError: (error) => {
        report(error);
      },
      workspaceRoot: places.rootDir,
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

/**
 * Folds a record at the end of one of this device's files, with the next
 * `seq` there, and queues it; nothing for one that would not read back.
 */
function queueLine(
  chat: OpenChat,
  file: OwnFile,
  body: Unsequenced<LogRecord | SettingRecord>,
  more: Pick<QueuedLine, "blobs" | "part"> = {},
): QueuedLine | undefined {
  const seq = file.nextSeq;
  const line = recordLine({ ...body, seq });
  if (!chat.fold.queue(file.name, line)) {
    return undefined;
  }
  file.nextSeq += 1;
  const queued = { ...more, file, line, seq };
  chat.queue.add(queued);
  return queued;
}

/** Whether the last line of one of this device's files, as opened, is the last the chat's fold has read of it. */
function isAsRead(
  chat: OpenChat,
  file: OwnFile,
  { lastSeq }: Pick<LogCursor, "lastSeq">,
): boolean {
  return lastSeq === (chat.fold.fileRead(file.name)?.lastSeq ?? -1);
}

/** The bytes of a blob a queued record names, which may not be written yet. */
function queuedBlob(chat: OpenChat, name: string): Uint8Array | undefined {
  for (const { blobs } of chat.queue) {
    const bytes = blobs?.get(name);
    if (bytes) {
      return bytes;
    }
  }
  return undefined;
}

/** Whether the chat's fold may hold a write that failed, or lack what one left in its file. */
function isStale({ foldedAt, outdated }: OpenChat): boolean {
  return outdated > foldedAt;
}

function requireSession(chat: OpenChat, sessionId: StoreId.Session): void {
  if (!chat.fold.has(sessionId)) {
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

/** Whether a part is words the person reads as they arrive: a reply's, or its thinking. */
function isWords(part: SessionMessagePart.Type): boolean {
  return part.type === "text" || part.type === "reasoning";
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
  { partId, sessionId }: { partId: StoreId.Part; sessionId: StoreId.Session },
): SessionMessagePart.Type | undefined {
  return (
    [...chat.queue].findLast(({ part }) => part?.metadata.id === partId)
      ?.part ??
    live?.get(sessionId)?.parts.get(partId) ??
    chat.fold.part(sessionId, partId)
  );
}

/** Folds a write's bytes past where the fold stopped; a write that starts past that is left for a catch-up. */
function wrote(
  chat: OpenChat,
  file: OwnFile,
  bytes: Uint8Array,
  offset: number,
): void {
  file.end = Math.max(file.end, offset + bytes.length);
  chat.fold.add(file.name, bytes, offset);
}

/**
 * Reads another device's file into the fold from where the fold stopped:
 * `grew` when it had bytes past that, `kept` when it had none or is gone,
 * and `replaced` when the bytes last folded of it are no longer where they
 * were, whatever its size.
 */
async function grownInto(
  chat: Pick<OpenChat, "dir" | "fold">,
  name: string,
): Promise<"grew" | "kept" | "replaced"> {
  const start = chat.fold.cursor(name).offset;
  const tail = chat.fold.tail(name);
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(path.join(chat.dir, name), "r");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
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
}

/** Runs a read of a file into the chat's fold behind those of it under way. */
function inTurn<T>(
  chat: OpenChat,
  name: string,
  read: () => Promise<T>,
): Promise<T> {
  const next = (chat.catchingUp.get(name) ?? Promise.resolve()).then(read);
  chat.catchingUp.set(name, next.catch(noop));
  return next;
}

/** Reads the file into the fold from where the fold stopped, when its writes reach past that. */
async function caughtUp(chat: OpenChat, file: OwnFile): Promise<void> {
  const { name } = file;
  if (chat.fold.cursor(name).offset >= file.end) {
    return;
  }
  await inTurn(chat, name, async () => {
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
}

/** The chat an entry holds, once the calls waiting for it to be folded have run and queued their writes. */
async function onceFolded(entry: ChatEntry): Promise<OpenChat | undefined> {
  if (!entry.open || entry.waiting > 0) {
    await entry.ready?.catch(noop);
  }
  return entry.open;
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
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** How many bytes of its files a fold has read. */
function foldedBytes(fold: ChatFold): number {
  let bytes = 0;
  for (const offset of fold.readTo().values()) {
    bytes += offset;
  }
  return bytes;
}
