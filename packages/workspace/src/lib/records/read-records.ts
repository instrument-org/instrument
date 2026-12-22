import {
  type LogRecord,
  type SettingRecord,
  parseLogLine,
  parseSettingLine,
} from "./record";
import { FILE_START, readLines, type RecordsRead } from "./read-lines";

export type LogRead =
  | ({ kind: "read" } & RecordsRead<LogRecord>)
  /** The file's first line is not a session header, so it is not a log to read. */
  | { kind: "refused"; reason: "no-session-header" };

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
    ? { kind: "refused", reason: "no-session-header" }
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
