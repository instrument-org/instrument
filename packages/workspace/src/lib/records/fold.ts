import { createHash } from "node:crypto";
import { type Stopper } from "../../schemas/stop-notice";

import { type ChatId } from "../../schemas/chat-id";
import { type AskAnswer, type AskRecord } from "../../schemas/ask";
import {
  type DeviceAnswerGiven,
  type DeviceDoneGiven,
  type DeviceAsk,
} from "../../schemas/device-ask";
import { type FoldedTick, tickKey } from "../../schemas/checklist-tick";
import {
  cardEditKey,
  type FoldedCardEdit,
} from "../../schemas/message-card-edit";
import { type Session } from "../../schemas/session";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { isDeveloperNotePart } from "../data-part-visibility";
import { isTypedByUser } from "../typed-by-user";
import {
  type DeletionFacts,
  madeOverAll,
  type MadeOver,
  mayKeepListed,
  readByDelete,
  type SeqsRead,
} from "./deletion";
import { type DeviceId } from "./device-id";
import { parseRecordFileName } from "./file-names";
import { FILE_START, type ReadCursor, type UnreadLine } from "./read-lines";
import { type LogRead, readLog, readSettings } from "./read-records";
import { TAIL_BYTES } from "./record-writer";
import { type TurnRecord } from "./recorded-turns";
import { inRunOrder } from "./run-order";
import { type SessionStop, standingStop } from "./standing-stop";
import {
  type LogRecord,
  parseLogLine,
  parseSettingLine,
  type SettingField,
  type SettingRecord,
  type SessionHeader,
} from "./record";

/**
 * Folding a chat: reading every log and settings file in its record folder,
 * conflict copies included, into its sessions, their messages and parts.
 *
 * - The newest snapshot of a message, a part, a rollover, a stop, or each
 *   thing a session was told wins, and so does an ask's. When the person
 *   stopped the session is kept of every stop.
 *   Messages are ordered by id, parts by id under their message. Every
 *   answer to an ask is kept, in place order, since the first one wins, and
 *   every begin and end of a turn, which are read in pairs.
 * - A retract drops its messages and their parts, wherever it is read. One
 *   that names the message the person edited keeps them as an earlier
 *   version (`earlierVersions`), and a rollover after one of them no longer
 *   counts, so the newest rollover in what is left stands.
 * - A record is placed after everything its writer had read: within a log
 *   by `seq`, and across logs from the log's header, which lists every log
 *   of the session its writer had read and how far. A record's place starts
 *   at the sum of those counts plus its own `seq`, so it is always past
 *   every record it came after.
 * - Records whose writers had not read each other's (two devices that
 *   carried a session on side by side) still sort by place, then by `at`,
 *   then by log: the same way on every device, if not the way they
 *   happened. The session is flagged as forked, and keeps both.
 * - A record is the same record when its log, place and line are, so a
 *   conflict copy folds once however often it arrives.
 * - Settings merge across devices: the newest `at` per session and field,
 *   ties to the larger device id, and a title the app may still change
 *   never over one that settled.
 * - A chat's own session says what its deletes had read and what keeps it
 *   listed unless one had (`deletion.ts`), which decide whether it is
 *   deleted.
 *
 * A fold takes each file as it grows, from where it last stopped, and comes
 * to the same chat however the files and their bytes arrived. A line this
 * device is about to append can be folded before it is in its file
 * (`queue`), at the place it will have there. A session is
 * built again only once a record of its own, or a setting on it, arrives,
 * and of its transcript only the messages those records are of, unless one
 * takes messages out.
 */

/**
 * The newest of each of a session's settings, as it was set. An `archived`
 * line a delete wrote is there for older builds, and reads as not archived.
 */
export type FoldedSettings = {
  [F in Exclude<SettingField, "computer">]?: Omit<
    Extract<SettingRecord, { field: F }>,
    "seq"
  >;
} & {
  /**
   * The computer picked for the chat's messages, by the device it was picked
   * on: a pick counts on that device alone.
   */
  computerBy?: Record<DeviceId, Omit<ComputerSetting, "seq">>;
  /** The times the chat was in the archive and out of it again, oldest first. */
  archivedSpans?: { from: Date; to: Date }[];
};

type ComputerSetting = Extract<SettingRecord, { field: "computer" }>;

export interface FoldedSession {
  /** The app version that began the session, from the header of its first log. */
  app: string;
  /**
   * The newest title the app gave the session. The app writes every name it
   * gives as a title it may still change, and settles one with a second
   * line of the same words; the user's rename is one settled line.
   */
  appTitle?: string;
  chat: ChatId;
  createdAt: Date;
  /**
   * Whether the chat is deleted, as far as its records say (`isDeleted`): on
   * the chat's own session alone, and not on one still being started.
   */
  deletion?: DeletionFacts;
  /** Whether two devices each carried the session on past what the other had read; `messages` holds both. */
  forked: boolean;
  forkedAt?: StoreId.Message;
  handle?: string;
  id: StoreId.Session;
  settings: FoldedSettings;
  /**
   * The session's own messages, oldest first, each with its parts; what a
   * computer wrote for a message since asked of another goes above that
   * one's (`inRunOrder`).
   */
  messages: SessionMessage.WithParts[];
  /**
   * What each edited message and everything after it was, by that message's
   * id, oldest message first.
   */
  earlierVersions: ReadonlyMap<StoreId.Message, SessionMessage.WithParts[]>;
  /**
   * The baselines the session replaced, oldest first: a task that began
   * while one was in force goes on sending it (`historyOf`).
   */
  replacedBaselines: SessionMessage.WithParts[];
  parent?: StoreId.Session;
  rollover?: {
    after: StoreId.Message;
    usableTokens?: number;
    windows?: Session.RolloverWindows;
  };
  /**
   * The newest stop of the turn the session is on (`standingStop`). It
   * applies until a message that starts a turn comes after it, which the
   * conversation says.
   */
  stopped?: { at: Date; by: Stopper };
  /** Each device's newest stop, oldest first, which `stopped` is chosen from. */
  stops?: SessionStop[];
  /** Every time the person stopped the session, from any device, oldest first. */
  personStops?: Date[];
  /**
   * Every begin and end of a turn of the session's, from every device, in
   * log order, but those of a message since taken out: what
   * `sessionTurns` reads.
   */
  turnRecords?: TurnRecord[];
  /** The hosts the session's browser has been on, from its newest `sites` record. */
  sites?: string[];
  /** What the chat waits on the person for, each as its newest `ask` record has it. */
  asks?: AskRecord[];
  /** What one device asked another to do in the chat, each as its newest `deviceAsk` record has it. */
  deviceAsks?: DeviceAsk[];
  /** Every `deviceAnswer` record, from every device, in log order. */
  deviceAnswers?: DeviceAnswerGiven[];
  /** Every `deviceDone` record, from every device, in log order. */
  deviceDones?: DeviceDoneGiven[];
  /** Every `answer` record to an ask, from every device, in log order. */
  answers?: AskAnswer[];
  /** Each task list item ticked or unticked in a reply, its newest `tick` standing. */
  ticks?: FoldedTick[];
  /** Each message card edited or reverted in a reply, its newest `cardEdit` standing. */
  cardEdits?: FoldedCardEdit[];
  /** The title the session was started with: a task's name, a chat's opening words. */
  startedAs?: string;
  /** When the session's newest record was written. */
  updatedAt: Date;
  /**
   * The device that wrote the newest snapshot of each of the session's
   * messages and their parts, by message or part id.
   */
  writtenBy: ReadonlyMap<string, DeviceId>;
}

export interface FoldedChat {
  /** By id. */
  sessions: FoldedSession[];
}

/** Where a record sorts among the session's records it competes with; later is newer. */
export type Place = readonly (number | string)[];

interface Newest<T> {
  place: Place;
  value: T;
}

/** A snapshot, with the device whose log holds it. */
interface Written<T> {
  device: DeviceId;
  value: T;
}

interface SessionState {
  /** When each `archived` line a delete wrote was made, in ms. */
  archivedByDeletes: Set<number>;
  /** By log, what its deletes had read. */
  deletes: Map<string, MadeOver>;
  /** The first record of each message with the role `user`, by the message's id. */
  firstRecords: Map<string, Newest<{ seq: number; stem: string }>>;
  headers: Map<string, Newest<SessionHeader>>;
  messages: Map<string, Newest<Written<SessionMessage.Type>>>;
  parts: Map<string, Newest<Written<SessionMessagePart.Type>>>;
  /** The ids of the parts that name each message, by the message's id. */
  partIds: Map<string, Set<string>>;
  /** The transcript as last built, until a record takes messages out of it. */
  transcript?: Transcript;
  /** The messages a record of theirs arrived for since the transcript was built. */
  touched: Set<string>;
  retracted: Set<string>;
  /** What each edit took out, by the message edited. */
  edits: Map<StoreId.Message, Set<StoreId.Message>>;
  /** The newest rollover at each boundary. */
  rollovers: Map<
    StoreId.Message,
    Newest<NonNullable<FoldedSession["rollover"]>>
  >;
  /** The highest `seq` of each log, of any record and of records after its header. */
  seqs: Map<string, { data: number; last: number }>;
  sites?: Newest<string[]>;
  /** Each device's newest stop. */
  stops: Map<DeviceId, Newest<SessionStop>>;
  /** When the person stopped it, each time. */
  personStops: Date[];
  turnRecords: Newest<TurnRecord>[];
  asks: Map<string, Newest<AskRecord>>;
  deviceAsks: Map<string, Newest<DeviceAsk>>;
  deviceAnswers: Newest<DeviceAnswerGiven>[];
  deviceDones: Newest<DeviceDoneGiven>[];
  answers: Newest<AskAnswer>[];
  /**
   * By log, the last `seq` in it of a put back or of an unread line that may
   * keep the chat listed (`mayKeepListed`); Infinity for a log not read.
   */
  keeps: Map<string, number>;
  ticks: Map<string, Newest<FoldedTick>>;
  /** The newest note on each ticked item, apart from its ticks, which may not name it. */
  tickNotes: Map<string, Newest<string>>;
  cardEdits: Map<string, Newest<FoldedCardEdit>>;
  updatedAt: number;
}

/** A session's messages, each list oldest first. */
interface Transcript {
  /** What each edit took out, by the message edited. */
  earlierVersions: Map<StoreId.Message, SessionMessage.WithParts[]>;
  /** What stands, by id. */
  messages: SessionMessage.WithParts[];
  replacedBaselines: SessionMessage.WithParts[];
}

/** The device that wrote a built message, then its parts', in their order. */
const writers = new WeakMap<
  SessionMessage.WithParts,
  readonly [DeviceId, ...DeviceId[]]
>();

type SettingState = {
  [F in Exclude<SettingField, "computer">]?: Newest<
    Extract<SettingRecord, { field: F }>
  >;
} & {
  /** The newest computer each device picked. */
  computerBy?: Map<DeviceId, Newest<ComputerSetting>>;
  /** Every `archived` line, in no order. */
  archivedLines?: Newest<Extract<SettingRecord, { field: "archived" }>>[];
  /** The words of the newest title line the app may still change. */
  appTitle?: Newest<string>;
};

/** Why a log is not read at all. */
type LogRefusal =
  | "header-names-another-log"
  | Extract<LogRead, { kind: "refused" }>["reason"];

/** What a fold has read of a file. */
export interface FileRead {
  /** A log's header; none for a log it does not read, or a settings file. */
  header?: SessionHeader;
  /** The highest `seq` in it, of a line this build reads or not. */
  lastSeq: number;
  /** How many bytes of it were read, up to the end of its last whole line. */
  size: number;
  /** The last of those bytes, `TAIL_BYTES` at most. */
  tail: Uint8Array;
}

interface FileState {
  cursor: ReadCursor;
  /** The highest `seq` in what was read, of a line this build reads or not. */
  highestSeq: number;
  /** A log's header, read or queued as its first line, which places its records. */
  header?: SessionHeader;
  /** The lines folded and not yet read from the file (`queue`), in order. */
  queued: { line: string; seq: number }[];
  refused?: LogRefusal;
  skipped: number;
  /** The last bytes folded, up to the cursor. */
  tail: Uint8Array;
}

const NO_BYTES = new Uint8Array();

/** Moves a file's cursor past what a read took of `bytes`, which start at it. */
function moveCursor(
  file: FileState,
  { cursor: to, highestSeq }: { cursor: ReadCursor; highestSeq: number },
  bytes: Uint8Array,
): void {
  const taken = bytes.subarray(0, to.offset - file.cursor.offset);
  // Copied, so a file's few last bytes never keep the whole of a read.
  file.tail = Buffer.concat([
    file.tail.subarray(
      Math.max(0, file.tail.length + taken.length - TAIL_BYTES),
    ),
    taken.subarray(Math.max(0, taken.length - TAIL_BYTES)),
  ]);
  file.cursor = to;
  file.highestSeq = Math.max(file.highestSeq, highestSeq);
  file.queued = file.queued.filter(({ seq }) => seq > to.lastSeq);
}

export class ChatFold {
  /** The chat as last built, until anything new is folded. */
  #chat: FoldedChat | undefined;
  #files = new Map<string, FileState>();
  /** Each session as last built, until a record of its own or a setting on it arrives. */
  #folded = new Map<string, FoldedSession>();
  #settings = new Map<string, SettingState>();
  /** Every record folded so far, so a copy of one folds once. */
  #seen = new Set<string>();
  #sessions = new Map<string, SessionState>();
  readonly #onMidRecord: (name: string, offset: number) => void;
  readonly #onRefused: (name: string, reason: LogRefusal) => void;
  readonly #readPart: (
    part: SessionMessagePart.Type,
  ) => SessionMessagePart.Type;

  /**
   * `readPart` turns a part as its log keeps it into the part a reader is
   * handed (`part-paths.ts`); none hands it over as kept. `onMidRecord` is
   * told of each line folded that begins inside a record (`RecordsRead`'s
   * `midRecord`), which no writer leaves.
   */
  constructor({
    onMidRecord = () => {},
    onRefused = () => {},
    readPart = (part) => part,
  }: {
    onMidRecord?: (name: string, offset: number) => void;
    onRefused?: (name: string, reason: LogRefusal) => void;
    readPart?: (part: SessionMessagePart.Type) => SessionMessagePart.Type;
  } = {}) {
    this.#onMidRecord = onMidRecord;
    this.#onRefused = onRefused;
    this.#readPart = readPart;
  }

  /** Where the next read of a file starts: the file's start until it has been read. */
  cursor(name: string): ReadCursor {
    return this.#files.get(name)?.cursor ?? FILE_START;
  }

  /**
   * The last bytes folded of a file, `TAIL_BYTES` at most, ending at its
   * cursor: a file only appended to since still has them there, and one
   * replaced has others.
   */
  tail(name: string): Uint8Array {
    return this.#files.get(name)?.tail ?? NO_BYTES;
  }

  /** What has been read of a file, and nothing queued for it, for whoever opens it to append. */
  fileRead(name: string): FileRead | undefined {
    const file = this.#files.get(name);
    return (
      file && {
        ...(file.header && file.cursor.offset > 0 && { header: file.header }),
        lastSeq: file.highestSeq,
        size: file.cursor.offset,
        tail: file.tail,
      }
    );
  }

  /**
   * Folds a file's bytes that start `at` bytes into it: the whole file at 0,
   * or what it grew by from where a read began. Bytes before the cursor were
   * folded already and are passed over; bytes that start past it leave a gap
   * and are left for a read from the cursor. So a caller hands over what it
   * read and where, whatever was folded while it read. A name that is not a
   * log or a settings file is left alone.
   */
  add(name: string, bytes: Uint8Array, at: number): void {
    const parsed = parseRecordFileName(name);
    if (!parsed) {
      return;
    }
    const file = this.#file(name);
    // More of a log with no header may still be lines that keep the chat listed.
    if (file.refused && file.refused !== "no-session-header") {
      return;
    }
    const alreadyRead = file.cursor.offset - at;
    if (alreadyRead < 0 || alreadyRead >= bytes.length) {
      return;
    }
    const fresh = bytes.subarray(alreadyRead);
    const [next] = file.queued;
    if (next && Buffer.from(next.line).equals(fresh)) {
      // Folded as it was queued.
      const offset = file.cursor.offset + fresh.length;
      moveCursor(
        file,
        { cursor: { lastSeq: next.seq, offset }, highestSeq: next.seq },
        fresh,
      );
      return;
    }
    if (parsed.kind === "settings") {
      const read = readSettings(fresh, file.cursor);
      moveCursor(file, read, fresh);
      file.skipped += read.skipped;
      this.#tellMidRecord(name, read.midRecord);
      for (const { line, record } of read.records) {
        this.#addSetting(record, line);
      }
      return;
    }
    const read = readLog(fresh, file.cursor);
    const refuse = (reason: LogRefusal) => {
      if (file.refused) {
        return;
      }
      file.refused = reason;
      this.#onRefused(name, reason);
      if (reason !== "no-session-header") {
        // Something else's log, or one in a shape this build does not know.
        this.#keepListed(parsed.session, parsed.stem, Infinity);
      }
    };
    this.#keepUnread(parsed.session, parsed.stem, read.unread);
    if (read.kind === "refused") {
      refuse(read.reason);
      return;
    }
    const first = read.records[0]?.record;
    if (file.header === undefined && first?.t === "session") {
      if (first.id !== parsed.session || first.device !== parsed.device) {
        refuse("header-names-another-log");
        return;
      }
      file.header = first;
    }
    moveCursor(file, read, fresh);
    file.skipped += read.skipped;
    this.#tellMidRecord(name, read.midRecord);
    const { header } = file;
    if (header === undefined) {
      return;
    }
    for (const { line, record } of read.records) {
      this.#addLogRecord(header, parsed.stem, record, line);
    }
  }

  /**
   * Folds a line about to be appended to one of this device's files, at the
   * place it will have there, so that `add` changes nothing once it is
   * handed the line. A log's header has to be queued, or read, before its
   * other records. Answers with the record as it reads, and with nothing
   * for a line that would not read back, which is not folded.
   */
  queue(name: string, line: string): LogRecord | SettingRecord | undefined {
    const parsed = parseRecordFileName(name);
    // As a read has it, without its newline.
    const text = line.slice(0, -1);
    const record =
      parsed?.kind === "settings" ? parseSettingLine(text) : parseLogLine(text);
    if (!parsed || !record) {
      return undefined;
    }
    const file = this.#file(name);
    if (record.seq <= file.cursor.lastSeq) {
      return record;
    }
    if (record.t === "session") {
      if (file.header) {
        return record;
      }
      file.header = record;
    }
    if (record.t === "set") {
      this.#addSetting(record, text);
    } else if (parsed.kind === "log" && file.header) {
      this.#addLogRecord(file.header, parsed.stem, record, text);
    } else {
      // Read once it is in the file, if the file then has a header.
      return record;
    }
    file.queued.push({ line, seq: record.seq });
    return record;
  }

  /** The `seq` after the last one in a file, or queued for it. */
  nextSeq(name: string): number {
    const file = this.#files.get(name);
    return file
      ? Math.max(file.highestSeq, file.queued.at(-1)?.seq ?? -1) + 1
      : 0;
  }

  /**
   * A device's logs of a session, queued ones included: the highest number
   * any of them has, and the newest that is no conflict copy, with its
   * header where it has one this build reads.
   */
  logsOf(
    session: StoreId.Session,
    device: DeviceId,
  ): { highest: number; newest?: { header?: SessionHeader; name: string } } {
    let highest = 0;
    let newest: { generation: number; name: string } | undefined;
    for (const name of this.#files.keys()) {
      const parsed = parseRecordFileName(name);
      if (
        parsed?.kind !== "log" ||
        parsed.session !== session ||
        parsed.device !== device
      ) {
        continue;
      }
      const { copy, generation } = parsed;
      highest = Math.max(highest, generation);
      if (copy === undefined && generation > (newest?.generation ?? 0)) {
        newest = { generation, name };
      }
    }
    const header = newest && this.#files.get(newest.name)?.header;
    return {
      highest,
      ...(newest && {
        newest: { name: newest.name, ...(header && { header }) },
      }),
    };
  }

  /** Whether the chat has the session. */
  has(session: StoreId.Session): boolean {
    return (this.#sessions.get(session)?.headers.size ?? 0) > 0;
  }

  /** A part of a message that stands in the session. */
  part(
    session: StoreId.Session,
    id: StoreId.Part,
  ): SessionMessagePart.Type | undefined {
    const state = this.#sessions.get(session);
    const part = state?.parts.get(id)?.value.value;
    const message = part?.metadata.messageId;
    return message !== undefined &&
      state?.messages.has(message) &&
      !state.retracted.has(message)
      ? part
      : undefined;
  }

  #file(name: string): FileState {
    const file = this.#files.get(name) ?? {
      cursor: FILE_START,
      highestSeq: -1,
      queued: [],
      skipped: 0,
      tail: NO_BYTES,
    };
    this.#files.set(name, file);
    return file;
  }

  /** Notes the lines of a log this build could not read that may keep the chat listed. */
  #keepUnread(
    session: string,
    stem: string,
    unread: readonly UnreadLine[],
  ): void {
    for (const line of unread) {
      if (mayKeepListed(line)) {
        this.#keepListed(session, stem, line.seq);
      }
    }
  }

  #keepListed(id: string, stem: string, seq: number): void {
    const { keeps } = this.#session(id);
    if (seq > (keeps.get(stem) ?? -1)) {
      raise(keeps, stem, seq);
      this.#changed(id);
    }
  }

  #tellMidRecord(name: string, offsets: readonly number[]): void {
    for (const offset of offsets) {
      this.#onMidRecord(name, offset);
    }
  }

  /** Files whose reading skipped lines or refused them, for a log of what was lost. */
  problems(): { name: string; refused?: string; skipped: number }[] {
    return [...this.#files]
      .filter(([, file]) => file.refused !== undefined || file.skipped > 0)
      .map(([name, { refused, skipped }]) => ({
        name,
        ...(refused && { refused }),
        skipped,
      }));
  }

  /**
   * What a log of the session that this device starts now carries on from:
   * every log of it folded so far, with the last `seq` read of each or
   * queued for it, and what their headers say their writers had read.
   */
  continuesFor(id: StoreId.Session): Record<string, number> {
    const session = this.#sessions.get(id);
    const read = new Map<string, number>();
    for (const [stem, { value }] of session?.headers ?? []) {
      raise(read, stem, session?.seqs.get(stem)?.last ?? 0);
      for (const [other, seq] of Object.entries(value.continues ?? {})) {
        raise(read, other, seq);
      }
    }
    return Object.fromEntries(
      [...read].toSorted(([a], [b]) => compare([a], [b])),
    );
  }

  /**
   * What this device has read of the session: every log of it folded so far,
   * by stem, with the last `seq` read of each. A `delete` and a `purged`
   * entry say this of the chat's own session, and never what a header says
   * another device had read, which may not have arrived here, nor a record
   * only queued: its write may fail, and a later one take its `seq`.
   */
  seqsRead(id: StoreId.Session): SeqsRead {
    const read = new Map<string, number>();
    for (const [name, { cursor, header }] of this.#files) {
      const parsed = parseRecordFileName(name);
      if (parsed?.kind === "log" && header?.id === id && cursor.lastSeq >= 0) {
        raise(read, parsed.stem, cursor.lastSeq);
      }
    }
    return Object.fromEntries(
      [...read].toSorted(([a], [b]) => compare([a], [b])),
    );
  }

  /** How far each file has been read, by name: what the chat as folded was read from. */
  readTo(): Map<string, number> {
    return new Map(
      [...this.#files].map(([name, file]) => [name, file.cursor.offset]),
    );
  }

  /**
   * The chat as the records folded so far say it is. A session nothing new
   * was folded for since the last call is the same object it was then.
   */
  chat(): FoldedChat {
    if (this.#chat) {
      return this.#chat;
    }
    const sessions: FoldedSession[] = [];
    for (const [id, session] of this.#sessions) {
      const built = this.#folded.get(id) ?? this.#build(id, session);
      if (built) {
        sessions.push(built);
      }
    }
    this.#chat = {
      sessions: sessions.toSorted((a, b) => compare([a.id], [b.id])),
    };
    return this.#chat;
  }

  #build(id: string, session: SessionState): FoldedSession | undefined {
    const header = rootHeader(headersOf(session));
    if (!header) {
      return undefined;
    }
    const built = folded(header, session, this.#settings.get(id) ?? {});
    this.#folded.set(id, built);
    return built;
  }

  /** Forgets what was built of a session, which something new was folded for. */
  #changed(session: string): void {
    this.#chat = undefined;
    this.#folded.delete(session);
  }

  #addLogRecord(
    header: SessionHeader,
    stem: string,
    record: LogRecord,
    line: string,
  ): void {
    const place = logPlace(header, stem, record, line);
    if (!this.#firstSight(`${header.id} ${place.join(" ")}`)) {
      return;
    }
    this.#changed(header.id);
    const session = this.#session(header.id);
    const seqs = session.seqs.get(stem) ?? { data: 0, last: -1 };
    session.seqs.set(stem, {
      data:
        record.t === "session" ? seqs.data : Math.max(seqs.data, record.seq),
      last: Math.max(seqs.last, record.seq),
    });
    if (
      // The lists sort by this, and a chat put back goes where it was.
      record.t !== "delete" &&
      record.t !== "putBack" &&
      (record.t !== "part" || !isDeveloperNotePart(record.part))
    ) {
      session.updatedAt = Math.max(session.updatedAt, record.at.getTime());
    }
    switch (record.t) {
      case "session":
        keepNewest(session.headers, stem, record, place);
        break;
      case "message":
        keepNewest(
          session.messages,
          record.message.id,
          { device: header.device, value: record.message },
          place,
        );
        if (record.message.role === "user") {
          keepOldest(
            session.firstRecords,
            record.message.id,
            { seq: record.seq, stem },
            place,
          );
        }
        session.touched.add(record.message.id);
        break;
      case "part": {
        const { id, messageId } = record.part.metadata;
        const before = session.parts.get(id)?.value.value.metadata.messageId;
        keepNewest(
          session.parts,
          id,
          { device: header.device, value: this.#readPart(record.part) },
          place,
        );
        const ids = session.partIds.get(messageId) ?? new Set();
        session.partIds.set(messageId, ids.add(id));
        session.touched.add(messageId);
        if (before !== undefined) {
          session.touched.add(before);
        }
        break;
      }
      case "retract":
        delete session.transcript;
        for (const id of record.messages) {
          session.retracted.add(id);
        }
        if (record.edited !== undefined) {
          const taken = session.edits.get(record.edited) ?? new Set();
          session.edits.set(record.edited, taken);
          for (const id of record.messages) {
            taken.add(id);
          }
        }
        break;
      case "rollover":
        keepNewest(
          session.rollovers,
          record.after,
          {
            after: record.after,
            ...(record.usableTokens === undefined
              ? {}
              : { usableTokens: record.usableTokens }),
            ...(record.windows === undefined
              ? {}
              : { windows: record.windows }),
          },
          place,
        );
        break;
      case "stop":
        keepNewest(
          session.stops,
          header.device,
          {
            at: record.at,
            by: record.by,
            device: header.device,
            ...(record.turn === undefined ? {} : { turn: record.turn }),
          },
          place,
        );
        if (record.by === "person") {
          session.personStops.push(record.at);
        }
        break;
      case "turnBegan":
        session.turnRecords.push({
          place,
          value: {
            at: record.at,
            device: header.device,
            t: record.t,
            turn: record.turn,
            ...(record.ask === undefined ? {} : { ask: record.ask }),
          },
        });
        break;
      case "turnEnded":
        session.turnRecords.push({
          place,
          value: {
            at: record.at,
            device: header.device,
            how: record.how,
            t: record.t,
            turn: record.turn,
          },
        });
        break;
      case "sites":
        session.sites = newer(session.sites, record.visited, place);
        break;
      case "ask":
        keepNewest(session.asks, record.ask.id, record.ask, place);
        break;
      case "deviceAsk":
        keepNewest(session.deviceAsks, record.ask.id, record.ask, place);
        break;
      case "deviceAnswer":
        session.deviceAnswers.push({
          place,
          value: {
            ask: record.ask,
            at: record.at,
            device: header.device,
            result: record.result,
            ...(record.reason === undefined ? {} : { reason: record.reason }),
          },
        });
        break;
      case "deviceDone":
        session.deviceDones.push({
          place,
          value: {
            ask: record.ask,
            at: record.at,
            device: header.device,
            how: record.how,
          },
        });
        break;
      case "answer":
        session.answers.push({
          place,
          value: {
            ask: record.ask,
            at: record.at,
            device: header.device,
            given: record.given,
          },
        });
        break;
      case "tick": {
        const { at, checked, item, note, part, written } = record;
        keepNewest(
          session.ticks,
          tickKey(record),
          { at, checked, item, part, written },
          place,
        );
        if (note !== undefined) {
          keepNewest(session.tickNotes, tickKey(record), note, place);
        }
        break;
      }
      case "cardEdit": {
        const { at, card, words } = record;
        keepNewest(
          session.cardEdits,
          cardEditKey(record),
          { at, card, ...(words && { words }) },
          place,
        );
        break;
      }
      case "delete": {
        const earlier = session.deletes.get(stem);
        session.deletes.set(
          stem,
          madeOverAll([
            ...(earlier ? [earlier] : []),
            {
              archivedAt: record.archived.at,
              at: record.at,
              read: readByDelete(record, stem),
            },
          ]),
        );
        if (record.archived.wrote) {
          session.archivedByDeletes.add(record.archived.at.getTime());
        }
        break;
      }
      case "putBack":
        this.#keepListed(header.id, stem, record.seq);
        break;
    }
  }

  #addSetting(record: SettingRecord, line: string): void {
    const place = settingPlace(record, line);
    if (!this.#firstSight(`set ${place.join(" ")}`)) {
      return;
    }
    this.#changed(record.session);
    const settings = this.#settings.get(record.session) ?? {};
    this.#settings.set(record.session, settings);
    switch (record.field) {
      case "title":
        settings.title = newer(settings.title, record, place);
        if (record.value.auto) {
          settings.appTitle = newer(
            settings.appTitle,
            record.value.text,
            place,
          );
        }
        break;
      case "starred":
        settings.starred = newer(settings.starred, record, place);
        break;
      case "archived":
        settings.archived = newer(settings.archived, record, place);
        settings.archivedLines ??= [];
        settings.archivedLines.push({ place, value: record });
        break;
      case "unread":
        settings.unread = newer(settings.unread, record, place);
        break;
      case "project":
        settings.project = newer(settings.project, record, place);
        break;
      case "model":
        settings.model = newer(settings.model, record, place);
        break;
      case "choice":
        settings.choice = newer(settings.choice, record, place);
        break;
      case "schedule":
        settings.schedule = newer(settings.schedule, record, place);
        break;
      case "computer":
        settings.computerBy ??= new Map();
        settings.computerBy.set(
          record.device,
          newer(settings.computerBy.get(record.device), record, place),
        );
        break;
    }
  }

  #firstSight(key: string): boolean {
    if (this.#seen.has(key)) {
      return false;
    }
    this.#seen.add(key);
    return true;
  }

  #session(id: string): SessionState {
    const existing = this.#sessions.get(id);
    if (existing) {
      return existing;
    }
    const session: SessionState = {
      answers: [],
      asks: new Map(),
      deviceAnswers: [],
      deviceDones: [],
      deviceAsks: new Map(),
      archivedByDeletes: new Set(),
      cardEdits: new Map(),
      deletes: new Map(),
      edits: new Map(),
      firstRecords: new Map(),
      headers: new Map(),
      keeps: new Map(),
      messages: new Map(),
      parts: new Map(),
      partIds: new Map(),
      retracted: new Set(),
      rollovers: new Map(),
      seqs: new Map(),
      stops: new Map(),
      personStops: [],
      tickNotes: new Map(),
      ticks: new Map(),
      touched: new Set(),
      turnRecords: [],
      updatedAt: 0,
    };
    this.#sessions.set(id, session);
    return session;
  }
}

/**
 * Where a log's record sorts among its session's records: past everything
 * its writer had read (the sum of its header's `continues`, plus its own
 * `seq`), then by `at`, then by log, then by its line, so a copy of a record
 * sorts where the record does and two records never tie.
 */
function logPlace(
  header: SessionHeader,
  stem: string,
  record: LogRecord,
  line: string,
): Place {
  const base = sum(Object.values(header.continues ?? {}));
  return [
    base + record.seq,
    record.at.getTime(),
    stem,
    record.seq,
    digest(line),
  ];
}

/**
 * Where a setting sorts among the settings of its session and field: a title
 * that settled after one the app may still change, then the newest `at`,
 * then the larger device id.
 */
function settingPlace(record: SettingRecord, line: string): Place {
  const settled = record.field === "title" && !record.value.auto ? 1 : 0;
  return [
    settled,
    record.at.getTime(),
    record.device,
    record.seq,
    digest(line),
  ];
}

/** Folds a chat's files from scratch. */
export function foldChat(
  files: Iterable<{ bytes: Uint8Array; name: string }>,
): FoldedChat {
  const fold = new ChatFold();
  for (const { bytes, name } of files) {
    fold.add(name, bytes, 0);
  }
  return fold.chat();
}

/**
 * A session's history as the model reads it, with what a task carries on
 * from its parent told apart from what is the session's own. What a session
 * was itself told (its request notes, its rollover, its baseline once it
 * wrote one) is read from `own`; what its model is sent is read from
 * `messages`.
 */
export interface SessionHistory {
  /**
   * A task's start: its parent's history up to and including the message it
   * was forked at, and the parent's baseline as the task began. Each was
   * written by and told to the parent. Empty for a chat.
   */
  inherited: SessionMessage.WithParts[];
  /** `inherited` and `own` together, oldest first. */
  messages: SessionMessage.WithParts[];
  /** The session's own messages, oldest first. */
  own: SessionMessage.WithParts[];
  /**
   * The session's rollover as stored on it, the one answer to where its
   * window starts: a task's is copied from its chat's as it starts, and
   * moves only by a rollover of its own.
   */
  rollover?: FoldedSession["rollover"];
  /** When the person stopped the session, and for a task its parent before it began, oldest first. */
  stops?: Date[];
}

/** A history with nothing inherited: a chat's, every message its own. */
export function ownHistory(
  messages: SessionMessage.WithParts[],
  rollover?: FoldedSession["rollover"],
  stops?: Date[],
): SessionHistory {
  return {
    inherited: [],
    messages,
    own: messages,
    ...(rollover && { rollover }),
    ...(stops && { stops }),
  };
}

/**
 * The history with each message changed by `change`, or left out where it
 * gives undefined, keeping `messages` the same objects as `inherited` and
 * `own`.
 */
export function mapHistory(
  history: SessionHistory,
  change: (
    message: SessionMessage.WithParts,
  ) => SessionMessage.WithParts | undefined,
): SessionHistory {
  const changed = new Map(
    history.messages.map((message) => [message, change(message)] as const),
  );
  const mapped = (messages: SessionMessage.WithParts[]) =>
    messages.flatMap((message) => changed.get(message) ?? []);
  return {
    inherited: mapped(history.inherited),
    messages: mapped(history.messages),
    own: mapped(history.own),
    ...(history.rollover && { rollover: history.rollover }),
    ...(history.stops && { stops: history.stops }),
  };
}

/**
 * A session's history (`SessionHistory`): a task's starts with its parent's
 * history up to and including the message it was forked at, and the
 * parent's baseline as the task began, then goes on with its own messages.
 */
export function historyOf(
  chat: FoldedChat,
  session: StoreId.Session,
): SessionHistory {
  const history = (
    id: StoreId.Session,
    visited: Set<string>,
  ): SessionHistory => {
    const found = chat.sessions.find((candidate) => candidate.id === id);
    if (!found || visited.has(id)) {
      return ownHistory([]);
    }
    visited.add(id);
    const { forkedAt, parent, personStops, rollover } = found;
    // The parent's baseline as the task began goes with it wherever its id
    // sorts: a chat's first turn writes it as its first step's request is
    // made, after that step's id was taken, so it sorts after a task forked
    // at that step. One the parent writes once the task has begun is not
    // the task's.
    const began = found.messages.reduce<StoreId.Message | undefined>(
      (first, message) =>
        first === undefined || message.id < first ? message.id : first,
      undefined,
    );
    if (parent === undefined || forkedAt === undefined) {
      return ownHistory(found.messages, rollover, personStops);
    }
    const { messages: parentHistory, stops: parentStops = [] } = history(
      parent,
      visited,
    );
    const beganAt = found.messages.find((message) => message.id === began)
      ?.metadata.createdAt;
    const inherited = [
      ...baselineAsBegun(
        [
          ...parentHistory,
          ...(chat.sessions.find((candidate) => candidate.id === parent)
            ?.replacedBaselines ?? []),
        ],
        began,
      ),
      ...parentHistory
        .filter(
          (message) =>
            message.id <= forkedAt && message.role !== "session-context",
        )
        .map((message) => clearingsAsBegun(message, beganAt)),
    ].toSorted((a, b) => compare([a.id], [b.id]));
    return {
      inherited,
      messages: [...inherited, ...found.messages].toSorted((a, b) =>
        compare([a.id], [b.id]),
      ),
      own: found.messages,
      ...(rollover && { rollover }),
      stops: [
        ...parentStops.filter((at) => beganAt === undefined || at < beganAt),
        ...(personStops ?? []),
      ],
    };
  };
  return history(session, new Set());
}

/**
 * A parent's message as a task inherits it, without the clearings the
 * parent recorded on it once the task had begun: a chat records its next
 * clearing on its newest message, which can be the step that started the
 * task, and the task's results would turn to placeholders mid-run. The
 * clearings from before stay, since they are the prefix the two share.
 */
function clearingsAsBegun(
  message: SessionMessage.WithParts,
  beganAt: Date | undefined,
): SessionMessage.WithParts {
  const later = (part: SessionMessage.WithParts["parts"][number]) =>
    part.type === "data-toolResultsCleared" &&
    beganAt !== undefined &&
    part.metadata.createdAt > beganAt;
  return message.parts.some(later)
    ? { ...message, parts: message.parts.filter((part) => !later(part)) }
    : message;
}

/**
 * The baseline in force when a task began, from its parent's messages and
 * the baselines its parent replaced: the newest one written before the
 * task's first message, or the newest of all for a task with none yet. A
 * baseline is written whole, its system prompt first, so it starts at the
 * newest system message.
 */
function baselineAsBegun(
  messages: SessionMessage.WithParts[],
  began: StoreId.Message | undefined,
): SessionMessage.WithParts[] {
  const written = messages
    .filter(
      (message): message is SessionMessage.ContextWithParts =>
        message.role === "session-context" &&
        (began === undefined || message.id < began),
    )
    .toSorted((a, b) => compare([a.id], [b.id]));
  const start = written.findLastIndex(
    (message) => message.metadata.realRole === "system",
  );
  return written.slice(Math.max(start, 0));
}

function folded(
  header: SessionHeader,
  session: SessionState,
  settings: SettingState,
): FoldedSession {
  const transcript = transcriptOf(session);
  const { earlierVersions, replacedBaselines } = transcript;
  const deviceAsks = [...session.deviceAsks.values()].map(({ value }) => value);
  const writerOf = {
    get: (id: string) => session.messages.get(id)?.value.device,
  };
  const messages = inRunOrder(transcript.messages, {
    deviceAsks,
    writtenBy: writerOf,
  });
  let writtenBy: Map<string, DeviceId> | undefined;
  const rollover = rolloverOf(session);
  const stops = [...session.stops.values()]
    .toSorted((a, b) => compare(a.place, b.place))
    .map(({ value }) => value);
  const stopped = standingStop(stops, messages, writerOf);
  const turnRecords = session.turnRecords
    .filter(({ value }) => !session.retracted.has(value.turn))
    .toSorted((a, b) => compare(a.place, b.place))
    .map(({ value }) => value);
  return {
    app: header.app,
    ...(settings.appTitle && { appTitle: settings.appTitle.value }),
    chat: header.chat,
    createdAt: header.createdAt,
    ...(header.parent === undefined && {
      deletion: deletionFacts(session, messages, settings.archived?.value),
    }),
    forked: isForked(
      headersOf(session),
      new Map([...session.seqs].map(([stem, { data }]) => [stem, data])),
    ),
    ...(header.forkedAt === undefined ? {} : { forkedAt: header.forkedAt }),
    ...(header.handle === undefined ? {} : { handle: header.handle }),
    id: header.id,
    settings: foldedSettings(settings, session.archivedByDeletes),
    messages,
    earlierVersions,
    replacedBaselines,
    ...(header.parent === undefined ? {} : { parent: header.parent }),
    ...(rollover && { rollover }),
    ...(session.sites && { sites: session.sites.value }),
    ...(session.asks.size > 0 && {
      asks: [...session.asks.values()].map(({ value }) => value),
    }),
    ...(deviceAsks.length > 0 && { deviceAsks }),
    ...(session.deviceAnswers.length > 0 && {
      deviceAnswers: session.deviceAnswers
        .toSorted((a, b) => compare(a.place, b.place))
        .map(({ value }) => value),
    }),
    ...(session.deviceDones.length > 0 && {
      deviceDones: session.deviceDones
        .toSorted((a, b) => compare(a.place, b.place))
        .map(({ value }) => value),
    }),
    ...(session.answers.length > 0 && {
      answers: session.answers
        .toSorted((a, b) => compare(a.place, b.place))
        .map(({ value }) => value),
    }),
    ...(session.ticks.size > 0 && {
      ticks: [...session.ticks]
        .toSorted(([, a], [, b]) => compare(a.place, b.place))
        .map(([key, { value }]) => {
          const note = session.tickNotes.get(key)?.value;
          return note ? { ...value, note } : value;
        }),
    }),
    ...(session.cardEdits.size > 0 && {
      cardEdits: [...session.cardEdits.values()]
        .toSorted((a, b) => compare(a.place, b.place))
        .map(({ value }) => value),
    }),
    ...(stopped && { stopped }),
    ...(stops.length > 0 && { stops }),
    ...(session.personStops.length > 0 && {
      personStops: session.personStops.toSorted(
        (a, b) => a.getTime() - b.getTime(),
      ),
    }),
    ...(turnRecords.length > 0 && { turnRecords }),
    ...(header.startedAs === undefined ? {} : { startedAs: header.startedAs }),
    updatedAt: new Date(session.updatedAt),
    // Made when asked for, since few readers do and it names every part.
    get writtenBy() {
      return (writtenBy ??= writersOf(transcript));
    },
  };
}

/** What a chat's own session says of its being deleted (`DeletionFacts`). */
function deletionFacts(
  session: SessionState,
  /** The session's messages, the retracted ones left out. */
  messages: readonly SessionMessage.WithParts[],
  archived: Extract<SettingRecord, { field: "archived" }> | undefined,
): DeletionFacts {
  const keeps = new Map(session.keeps);
  for (const message of messages) {
    const first = isTypedByUser(message)
      ? session.firstRecords.get(message.id)?.value
      : undefined;
    if (first) {
      raise(keeps, first.stem, first.seq);
    }
  }
  return {
    ...(session.deletes.size > 0 && {
      deletes: Object.fromEntries(session.deletes),
    }),
    keeps: Object.fromEntries(keeps),
    ...(archived?.value === false && { unarchivedAt: archived.at }),
  };
}

/** The newest rollover the conversation as it stands still has the boundary of. */
function rolloverOf(session: SessionState): FoldedSession["rollover"] {
  let newest: Newest<NonNullable<FoldedSession["rollover"]>> | undefined;
  for (const rollover of session.rollovers.values()) {
    const isEditedAway = [...session.edits.values()].some((taken) =>
      taken.has(rollover.value.after),
    );
    if (!isEditedAway) {
      newest = newer(newest, rollover.value, rollover.place);
    }
  }
  return newest?.value;
}

/**
 * The session's transcript: the one last built with the messages touched
 * since put in it, or every message built where a record took any out.
 */
function transcriptOf(session: SessionState): Transcript {
  const { retracted, touched, transcript: known } = session;
  if (known && touched.size === 0) {
    return known;
  }
  const transcript =
    known && ![...touched].some((id) => retracted.has(id))
      ? { ...known, messages: withMessages(known.messages, session, touched) }
      : builtWhole(session);
  touched.clear();
  session.transcript = transcript;
  return transcript;
}

function builtWhole(session: SessionState): Transcript {
  const all = [...session.messages.keys()]
    .toSorted((a, b) => compare([a], [b]))
    .flatMap((id) => builtMessage(session, id) ?? []);
  return {
    earlierVersions: new Map(
      [...session.edits].map(([edited, taken]) => [
        edited,
        all.filter(({ id }) => taken.has(id)),
      ]),
    ),
    messages: all.filter(({ id }) => !session.retracted.has(id)),
    replacedBaselines: all.filter(
      ({ id, role }) => role === "session-context" && session.retracted.has(id),
    ),
  };
}

/** The messages, in order by id, with the ones of `ids` as they now are. */
function withMessages(
  messages: readonly SessionMessage.WithParts[],
  session: SessionState,
  ids: Iterable<string>,
): SessionMessage.WithParts[] {
  const next = [...messages];
  for (const id of ids) {
    const message = builtMessage(session, id);
    if (message) {
      const before = next.findLastIndex((each) => each.id < id);
      const isThere = next[before + 1]?.id === id;
      next.splice(before + 1, isThere ? 1 : 0, message);
    }
  }
  return next;
}

/** A message with its parts, or nothing while only parts of it have arrived. */
function builtMessage(
  session: SessionState,
  id: string,
): SessionMessage.WithParts | undefined {
  const message = session.messages.get(id)?.value;
  if (!message) {
    return undefined;
  }
  const own = [...(session.partIds.get(id) ?? [])]
    .flatMap((partId) => {
      const part = session.parts.get(partId)?.value;
      return part?.value.metadata.messageId === id ? [part] : [];
    })
    .toSorted((a, b) => compare([a.value.metadata.id], [b.value.metadata.id]));
  const built = { ...message.value, parts: own.map(({ value }) => value) };
  writers.set(built, [message.device, ...own.map(({ device }) => device)]);
  return built;
}

/** Who wrote each message of a transcript and its parts, edited ones too; one taken out otherwise was written by nobody. */
function writersOf({
  earlierVersions,
  messages,
}: Transcript): Map<string, DeviceId> {
  const writtenBy = new Map<string, DeviceId>();
  for (const message of [...earlierVersions.values(), messages].flat()) {
    const [writer, ...ofParts] = writers.get(message) ?? [];
    if (writer !== undefined) {
      writtenBy.set(message.id, writer);
    }
    for (const [index, part] of message.parts.entries()) {
      const device = ofParts[index];
      if (device !== undefined) {
        writtenBy.set(part.metadata.id, device);
      }
    }
  }
  return writtenBy;
}

function foldedSettings(
  settings: SettingState,
  archivedByDeletes: ReadonlySet<number>,
): FoldedSettings {
  const archived = settings.archived?.value;
  const archivedSpans = archivedSpansOf(
    settings.archivedLines ?? [],
    archivedByDeletes,
  );
  return {
    ...(archived && {
      archived: {
        ...made(archived),
        value: archived.value && !archivedByDeletes.has(archived.at.getTime()),
      },
    }),
    ...(archivedSpans.length > 0 && { archivedSpans }),
    ...(settings.choice && { choice: made(settings.choice.value) }),
    ...(settings.computerBy && {
      computerBy: Object.fromEntries(
        [...settings.computerBy].map(([device, { value }]) => [
          device,
          made(value),
        ]),
      ),
    }),
    ...(settings.model && { model: made(settings.model.value) }),
    ...(settings.starred && { starred: made(settings.starred.value) }),
    ...(settings.title && { title: made(settings.title.value) }),
    ...(settings.project && { project: made(settings.project.value) }),
    ...(settings.schedule && { schedule: made(settings.schedule.value) }),
    ...(settings.unread && { unread: made(settings.unread.value) }),
  };
}

function archivedSpansOf(
  lines: NonNullable<SettingState["archivedLines"]>,
  archivedByDeletes: ReadonlySet<number>,
): { from: Date; to: Date }[] {
  const spans: { from: Date; to: Date }[] = [];
  let from: Date | undefined;
  for (const { value: line } of lines.toSorted((a, b) =>
    compare(a.place, b.place),
  )) {
    if (!line.value) {
      if (from) {
        spans.push({ from, to: line.at });
      }
      from = undefined;
    } else if (!archivedByDeletes.has(line.at.getTime())) {
      from ??= line.at;
    }
  }
  return spans;
}

function headersOf(session: SessionState): Map<string, SessionHeader> {
  return new Map(
    [...session.headers].map(([stem, { value }]) => [stem, value]),
  );
}

/** A setting as it was set, apart from where in its file it is. */
function made<M extends SettingRecord>({
  seq: _seq,
  ...setting
}: M): Omit<M, "seq"> {
  return setting;
}

/**
 * The header that names the session: the log it began in, which carries on
 * from nothing. Every log of a session repeats the same session fields, so
 * any header stands in until that log is read.
 */
function rootHeader(
  headers: ReadonlyMap<string, SessionHeader>,
): SessionHeader | undefined {
  let root: { header: SessionHeader; place: Place } | undefined;
  for (const [stem, value] of headers) {
    const continues = Object.values(value.continues ?? {});
    const place = [continues.length, sum(continues), stem];
    if (!root || compare(place, root.place) < 0) {
      root = { header: value, place };
    }
  }
  return root?.header;
}

/**
 * Whether two logs each hold records past what the other's writer had read
 * of it: two devices that carried the session on side by side.
 */
function isForked(
  headers: ReadonlyMap<string, SessionHeader>,
  /** The highest `seq` after its header in each log. */
  dataSeqs: ReadonlyMap<string, number>,
): boolean {
  const stems = [...headers.keys()];
  const readBy = new Map(stems.map((stem) => [stem, readOf(headers, stem)]));
  const unread = (stem: string, reader: string) =>
    (dataSeqs.get(stem) ?? 0) > (readBy.get(reader)?.get(stem) ?? 0);
  return stems.some((a) =>
    stems.some((b) => a < b && unread(a, b) && unread(b, a)),
  );
}

/**
 * How far a log's writer had read each other log of the session: what its
 * header says, and what the headers of the logs it read say in turn.
 */
function readOf(
  headers: ReadonlyMap<string, SessionHeader>,
  stem: string,
  visited = new Set<string>(),
): Map<string, number> {
  visited.add(stem);
  const read = new Map<string, number>();
  const continues = headers.get(stem)?.continues ?? {};
  for (const [other, seq] of Object.entries(continues)) {
    raise(read, other, seq);
    if (!visited.has(other)) {
      for (const [deeper, deeperSeq] of readOf(headers, other, visited)) {
        raise(read, deeper, deeperSeq);
      }
    }
  }
  return read;
}

function keepNewest<K, T>(
  map: Map<K, Newest<T>>,
  key: K,
  value: T,
  place: Place,
): void {
  map.set(key, newer(map.get(key), value, place));
}

function keepOldest<K, T>(
  map: Map<K, Newest<T>>,
  key: K,
  value: T,
  place: Place,
): void {
  const current = map.get(key);
  if (!current || compare(current.place, place) > 0) {
    map.set(key, { place, value });
  }
}

function newer<T>(
  current: Newest<T> | undefined,
  value: T,
  place: Place,
): Newest<T> {
  return current && compare(current.place, place) >= 0
    ? current
    : { place, value };
}

/** Which of two places is later: positive when `a` is. */
export function compare(a: Place, b: Place): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const left = a[index];
    const right = b[index];
    if (left === right) {
      continue;
    }
    if (left === undefined) {
      return -1;
    }
    if (right === undefined) {
      return 1;
    }
    return left < right ? -1 : 1;
  }
  return 0;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function raise(map: Map<string, number>, key: string, value: number): void {
  map.set(key, Math.max(map.get(key) ?? value, value));
}

function digest(line: string): string {
  return createHash("sha256").update(line).digest("base64url");
}
