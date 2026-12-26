import {
  type LogRecord,
  type SettingRecord,
  parseLogLine,
  parseSettingLine,
} from "./record";
import {
  decode,
  FILE_START,
  readLines,
  type RecordsRead,
  type UnreadLine,
} from "./read-lines";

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
