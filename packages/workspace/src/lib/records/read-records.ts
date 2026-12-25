import {
  type LogRecord,
  type SettingRecord,
  parseLogLine,
  parseSettingLine,
} from "./record";

/**
 * Reading a log or a settings file, from its start or from where the last read
 * stopped. A record is taken only from a line that ends in `\n`, parses, and
 * carries a larger `seq` than the record before it; every other whole line
 * is counted and skipped. Bytes after the last `\n` are left for the next
 * read, since they may be a line still arriving.
 */

/** Where a read stopped: the byte after its last whole line, and the last `seq` it took. */
export interface ReadCursor {
  lastSeq: number;
  offset: number;
}

export const FILE_START: ReadCursor = { lastSeq: -1, offset: 0 };

interface ReadRecord<R> {
  /** The line that held it, which tells a copy of a record from another record. */
  line: string;
  /** Where its line starts in the file. */
  offset: number;
  record: R;
}

export interface RecordsRead<R> {
  cursor: ReadCursor;
  records: ReadRecord<R>[];
  /** Whole lines that were not records, or not newer than the one before. */
  skipped: number;
  /**
   * Where each skipped line starts that begins inside a record rather than
   * at one (its first byte is not `{`): a read handed bytes from the middle
   * of a line, or a file damaged in place. A line a crash cut short still
   * begins a record, so it is not among them.
   */
  midRecord: number[];
  /**
   * The highest `seq` on any line read, a record or one this build can't
   * read, which is where a writer appending to the file goes on from.
   */
  highestSeq: number;
  /** The lines that are JSON objects with a `seq` and not records this build can read, such as a newer build's. */
  unread: UnreadLine[];
}

/** A line as its JSON has it, for a reader that has to tell what it missed. */
export interface UnreadLine {
  seq: number;
  value: Record<string, unknown>;
}

export type LogRead =
  | ({ kind: "read" } & RecordsRead<LogRecord>)
  /**
   * The file's first line is not a session header this build can read, so it
   * is not a log to read: one another build wrote in a shape of its own, or
   * no header at all.
   */
  | {
      kind: "refused";
      reason: "no-session-header" | "unknown-session-header";
      /** Every line of it that is a JSON object with a `seq`. */
      unread: UnreadLine[];
    };

/**
 * Reads a log from `cursor` on; `bytes` is the file from that offset. A
 * file's first whole line has to be its session header, and a header later
 * in it is skipped like any other line that does not belong.
 */
export function readLog(bytes: Uint8Array, cursor = FILE_START): LogRead {
  const read = readLines(bytes, cursor, (text, offset) => {
    const record = parseLogLine(text);
    return (offset === 0) === (record?.t === "session") ? record : undefined;
  });
  const headerless =
    cursor.offset === 0 &&
    read.cursor.offset > 0 &&
    read.records[0]?.offset !== 0;
  return headerless
    ? {
        kind: "refused",
        reason: saysSession(decode(bytes.subarray(0, bytes.indexOf(0x0a))))
          ? "unknown-session-header"
          : "no-session-header",
        unread: [
          ...read.unread,
          ...read.records.map(({ record }) => ({
            seq: record.seq,
            value: { ...record },
          })),
        ],
      }
    : { kind: "read", ...read };
}

/**
 * Reads a settings file from `cursor` on; `bytes` is the file from that
 * offset.
 */
export function readSettings(
  bytes: Uint8Array,
  cursor = FILE_START,
): RecordsRead<SettingRecord> {
  return readLines(bytes, cursor, (text) => parseSettingLine(text));
}

const decoder = new TextDecoder("utf-8", { fatal: true });

const OPEN_BRACE = 0x7b;

/** Whether a line is a JSON record that says it is a session header, whatever else is in it. */
function saysSession(text: string | undefined): boolean {
  try {
    const parsed: unknown = JSON.parse(text ?? "");
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      "t" in parsed &&
      parsed.t === "session"
    );
  } catch {
    return false;
  }
}

/** A JSON record line this build does not otherwise read. */
function unreadLine(text: string): undefined | UnreadLine {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || !("seq" in parsed)) {
      return undefined;
    }
    const { seq } = parsed;
    return typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0
      ? { seq, value: { ...parsed } }
      : undefined;
  } catch {
    return undefined;
  }
}

export function readLines<R extends { seq: number }>(
  bytes: Uint8Array,
  cursor: ReadCursor,
  parse: (text: string, offset: number) => R | undefined,
): RecordsRead<R> {
  const records: ReadRecord<R>[] = [];
  let { lastSeq } = cursor;
  let skipped = 0;
  let highestSeq = cursor.lastSeq;
  const midRecord: number[] = [];
  const unread: UnreadLine[] = [];
  let end = 0;
  for (;;) {
    const newline = bytes.indexOf(0x0a, end);
    if (newline === -1) {
      break;
    }
    const offset = cursor.offset + end;
    const text = decode(bytes.subarray(end, newline));
    const record = text === undefined ? undefined : parse(text, offset);
    const startsRecord = newline === end || bytes[end] === OPEN_BRACE;
    end = newline + 1;
    if (text === undefined || record === undefined || record.seq <= lastSeq) {
      // A record this build can't read, such as a newer build's, still
      // holds its `seq`: a writer that went on from below it would reuse
      // numbers a newer build reads as already taken, and skip ours. The
      // read itself goes on as before.
      const line =
        text !== undefined && record === undefined
          ? unreadLine(text)
          : undefined;
      if (line !== undefined) {
        highestSeq = Math.max(highestSeq, line.seq);
        unread.push(line);
      }
      skipped += 1;
      if (!startsRecord) {
        midRecord.push(offset);
      }
      continue;
    }
    records.push({ line: text, offset, record });
    lastSeq = record.seq;
    highestSeq = Math.max(highestSeq, lastSeq);
  }
  return {
    cursor: { lastSeq, offset: cursor.offset + end },
    highestSeq,
    midRecord,
    records,
    skipped,
    unread,
  };
}

function decode(bytes: Uint8Array): string | undefined {
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}
