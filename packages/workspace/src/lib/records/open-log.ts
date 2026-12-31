import fs from "node:fs/promises";
import path from "node:path";

import { type DeviceId } from "./device-id";
import {
  logFileName,
  parseRecordFileName,
  settingsFileName,
} from "./file-names";
import { type FileRead } from "./fold";
import { readLog, readSettings } from "./read-records";
import {
  type LogRecord,
  type SettingRecord,
  RECORD_FORMAT,
  type SessionHeader,
} from "./record";
import {
  type LogCursor,
  type MadeLine,
  type OnWrite,
  chatRecordFormat,
  RecordWriter,
  type RoomToSave,
  TAIL_BYTES,
  tailHash,
  type Unsequenced,
} from "./record-writer";
import { syncDirectory } from "./sync-directory";

export interface LogWriter {
  readonly path: string;
  append(
    record: Unsequenced<Exclude<LogRecord, SessionHeader>>,
  ): Promise<number>;
  appendLines(
    lines: readonly MadeLine[],
    options?: { failsAtOnce?: boolean },
  ): Promise<void>;
  commit(options?: { failsAtOnce?: boolean }): Promise<void>;
  cursor(): LogCursor;
}

export interface SettingsWriter {
  readonly path: string;
  append(record: Unsequenced<SettingRecord>): Promise<number>;
  appendLines(
    lines: readonly MadeLine[],
    options?: { failsAtOnce?: boolean },
  ): Promise<void>;
  commit(options?: { failsAtOnce?: boolean }): Promise<void>;
  cursor(): LogCursor;
}

/** What a log says first, but for what every log says there. */
export type LogHeader = Omit<SessionHeader, "format" | "seq" | "t">;

/** A log's first record. */
export function headerRecord({
  at,
  continues,
  ...header
}: LogHeader): Unsequenced<SessionHeader> {
  return {
    t: "session",
    at,
    format: RECORD_FORMAT,
    ...header,
    ...(continues && { continues }),
  };
}

export interface OpenLogOptions {
  /** The chat's record folder. */
  dir: string;
  /**
   * What the chat's fold has read of a file (`fileRead`), which spares a log
   * that is still as it was read being read whole again.
   */
  fileRead?: (name: string) => FileRead | undefined;
  /**
   * What this device's log of the session says first, with everything the
   * device has read of the session's logs as `continues` (`continuesFor` on
   * its fold). Written only when a log is started.
   */
  header: LogHeader;
  /** Where this device last left its newest log of the session (`own-log-cursors.ts`). */
  last?: { cursor: LogCursor; name: string };
  /** Told where the log stands each time its lines are synced to disk. */
  onCommit?: (cursor: LogCursor) => void;
  /** Told of each write to the log, its header included when it starts one. */
  onWrite?: OnWrite;
  /** Asked of a write to the log that failed, whether to try it again (`RoomToSave`). */
  roomToSave?: RoomToSave;
}

/**
 * Opens this device's log of a session to append to. The device carries on
 * in its newest log of the session while it recognizes it, and starts the
 * next one (`.2`, then `.3`) when:
 *
 * - The device last left the file differently (`own-log-cursors.ts`):
 *   shorter than it was, or ending in other bytes. The device never writes
 *   on top of a file it does not recognize, and the new log carries on from
 *   where it left the old one.
 * - The file's first line is not this session's header from this device.
 * - The device has read more of other devices' logs of the session than the
 *   file's header says. A header is the one place a log says what it
 *   carries on from, so carrying on after another device wrote takes a new
 *   log that says so; without it the fold reads the two devices' turns as
 *   written side by side, and flags the session as forked.
 * - The device has read a later log of its own than the folder has: the
 *   chat's folder was moved aside, and may come back with that log in it. A
 *   new log under its name would then be merged with it line by line.
 * - The device has read lines past the file's end under its name: a copy of
 *   it holds what an older build wrote there, set aside. A line added here
 *   would take a number one of those has, and be taken for read by whatever
 *   had read the copy (a `delete`).
 *
 * Call it again once the fold has read another device's newer records of
 * the session, since the writer may then be for a new file.
 */
export async function openLog({
  dir,
  fileRead,
  header,
  last,
  onCommit,
  onWrite,
  roomToSave,
}: OpenLogOptions): Promise<LogWriter> {
  await fs.mkdir(dir, { recursive: true });
  const { highest, newest } = await ownLogs(dir, header);
  const lastLog = last && ownLog(last.name, header);
  const highestRead = Math.max(
    0,
    ...Object.keys(header.continues ?? {}).map(
      (stem) => ownLog(`${header.id}.${stem}.jsonl`, header)?.generation ?? 0,
    ),
  );
  const start = (seen: Record<string, number>) =>
    startLog(
      dir,
      logFileName(
        header.id,
        header.device,
        Math.max(highest, highestRead, lastLog?.generation ?? 0) + 1,
      ),
      { ...header, continues: withSeen(header.continues, seen) },
      { onCommit, onWrite, roomToSave },
    );
  if (last && lastLog && lastLog.generation > (newest?.generation ?? 0)) {
    // The log the index last saw is gone.
    return start({ [lastLog.stem]: last.cursor.lastSeq });
  }
  if (newest === undefined || highestRead > newest.generation) {
    return start({});
  }
  // A cursor for an older log than the newest says nothing about the newest,
  // which the index has not seen yet; its header is checked all the same.
  const cursor = last?.name === newest.name ? last.cursor : undefined;
  const read = fileRead?.(newest.name);
  const current =
    read?.header && (await isAsRead(path.join(dir, newest.name), read, cursor))
      ? {
          bytes: read.tail,
          header: read.header,
          kind: "log" as const,
          lastSeq: read.lastSeq,
          size: read.size,
        }
      : await readOwnLog(dir, newest, header, cursor);
  if (current.kind === "unrecognized") {
    return start(cursor ? { [newest.stem]: cursor.lastSeq } : {});
  }
  const readTo = header.continues?.[newest.stem] ?? -1;
  if (readMoreThan(header, current.header) || readTo > current.lastSeq) {
    return start({
      ...current.header.continues,
      [newest.stem]: current.lastSeq,
    });
  }
  const file = path.join(dir, newest.name);
  return new RecordWriter(file, chatRecordFormat("log", file), current, {
    onCommit,
    onWrite,
    roomToSave,
  });
}

/** Opens this device's settings file to append to. */
export async function openSettingsFile(
  dir: string,
  device: DeviceId,
  { onWrite }: { onWrite?: OnWrite } = {},
): Promise<SettingsWriter> {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, settingsFileName(device));
  const bytes = await readIfThere(file);
  return new RecordWriter(
    file,
    chatRecordFormat("settings", file),
    { bytes, lastSeq: readSettings(bytes).highestSeq },
    { onWrite },
  );
}

type OwnLogName = { generation: number; name: string; stem: string };

/** A log name, when it is one of this device's logs of the session. */
export function ownLog(
  name: string,
  header: Pick<LogHeader, "device" | "id">,
): OwnLogName | undefined {
  const parsed = parseRecordFileName(name);
  return parsed?.kind === "log" &&
    parsed.session === header.id &&
    parsed.device === header.device
    ? { generation: parsed.generation, name, stem: parsed.stem }
    : undefined;
}

/**
 * The device's newest log of the session, and the highest log number in the
 * folder. Conflict copies count toward the number, so a log is never started
 * under a name a copy came from.
 */
async function ownLogs(
  dir: string,
  header: LogHeader,
): Promise<{ highest: number; newest?: OwnLogName }> {
  let newest: OwnLogName | undefined;
  let highest = 0;
  for (const name of await fs.readdir(dir)) {
    const log = ownLog(name, header);
    if (!log) {
      continue;
    }
    highest = Math.max(highest, log.generation);
    const original = parseRecordFileName(name)?.copy === undefined;
    if (original && log.generation > (newest?.generation ?? 0)) {
      newest = log;
    }
  }
  return { highest, ...(newest && { newest }) };
}

type OwnLog =
  | { bytes: Uint8Array; header: SessionHeader; kind: "log"; lastSeq: number }
  | { kind: "unrecognized" };

async function readOwnLog(
  dir: string,
  log: OwnLogName,
  header: LogHeader,
  cursor: LogCursor | undefined,
): Promise<OwnLog> {
  const bytes = await readIfThere(path.join(dir, log.name));
  if (
    cursor &&
    (bytes.length < cursor.size ||
      tailHash(bytes.subarray(0, cursor.size)) !== cursor.tailHash)
  ) {
    return { kind: "unrecognized" };
  }
  const read = readLog(bytes);
  const first = read.kind === "read" ? read.records[0]?.record : undefined;
  if (
    read.kind !== "read" ||
    first?.t !== "session" ||
    first.id !== header.id ||
    first.device !== header.device
  ) {
    return { kind: "unrecognized" };
  }
  return { bytes, header: first, kind: "log", lastSeq: read.highestSeq };
}

/**
 * Whether a log is as long as when it was read and still ends in the bytes
 * it ended in, and where the device last left it still has what it had
 * there: all that `readOwnLog` would find, from the two places it could
 * differ in.
 */
async function isAsRead(
  file: string,
  { size, tail }: FileRead,
  cursor: LogCursor | undefined,
): Promise<boolean> {
  // One that cannot be opened is `readOwnLog`'s to say why.
  const handle = await fs.open(file, "r").catch(() => undefined);
  if (!handle) {
    return false;
  }
  try {
    const before = async (end: number, count: number) => {
      const bytes = Buffer.alloc(Math.min(end, count));
      await handle.read(bytes, 0, bytes.length, end - bytes.length);
      return bytes;
    };
    return (
      (await handle.stat()).size === size &&
      (await before(size, tail.length)).equals(tail) &&
      (cursor === undefined ||
        (cursor.size <= size &&
          tailHash(await before(cursor.size, TAIL_BYTES)) === cursor.tailHash))
    );
  } finally {
    await handle.close();
  }
}

/** Whether the device has read more of other devices' logs than its log's header says. */
export function readMoreThan(
  wanted: Pick<LogHeader, "continues" | "device">,
  current: SessionHeader,
): boolean {
  return Object.entries(wanted.continues ?? {}).some(
    ([stem, seq]) =>
      !stem.startsWith(wanted.device) &&
      seq > (current.continues?.[stem] ?? -1),
  );
}

export function withSeen(
  continues: Record<string, number> | undefined,
  seen: Record<string, number>,
): Record<string, number> | undefined {
  const merged = { ...continues };
  for (const [stem, seq] of Object.entries(seen)) {
    merged[stem] = Math.max(merged[stem] ?? -1, seq);
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

async function startLog(
  dir: string,
  name: string,
  header: LogHeader,
  told: Pick<OpenLogOptions, "onCommit" | "onWrite" | "roomToSave">,
): Promise<LogWriter> {
  const file = path.join(dir, name);
  // Exclusive, so a log is only ever started, never written over.
  await (await fs.open(file, "wx")).close();
  await syncDirectory(dir);
  const writer = new RecordWriter(
    file,
    chatRecordFormat("log", file),
    { bytes: new Uint8Array(), lastSeq: -1 },
    told,
  );
  await writer.append(headerRecord(header));
  return writer;
}

async function readIfThere(file: string): Promise<Uint8Array> {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return new Uint8Array();
    }
    throw error;
  }
}
