import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";

import {
  type LogRecord,
  type SettingRecord,
  parseLogLine,
  parseSettingLine,
  recordLine,
} from "./record";

/** A record before the writer gives it its `seq`. */
export type Unsequenced<R> = R extends unknown ? Omit<R, "seq"> : never;

/**
 * What the index keeps of a log to tell, before the next append, whether
 * the file is still the one it saw: its size, a hash of its last bytes, and
 * the last `seq` in it.
 */
export interface LogCursor {
  lastSeq: number;
  size: number;
  tailHash: string;
}

/** How many of a file's last bytes its tail hash covers. */
export const TAIL_BYTES = 4096;

const NEWLINE = 0x0a;

/** The tail hash of a file whose bytes these are. */
export function tailHash(bytes: Uint8Array): string {
  return createHash("sha256")
    .update(bytes.subarray(Math.max(0, bytes.length - TAIL_BYTES)))
    .digest("hex");
}

/**
 * Told of each write a writer makes to its file once the bytes are in it:
 * the bytes, and where in the file they start. Lines appended together are
 * one write, and so is the newline a burst adds after a line a crash cut
 * short.
 */
export type OnWrite = (bytes: Uint8Array, offset: number) => void;

/**
 * Asked of a write that failed: answers true once it can be tried again, or
 * false where it fails.
 */
export type RoomToSave = (error: unknown) => Promise<boolean>;

/** Writes, and again each time a write that failed is one `roomToSave` says to try again. */
export async function writtenOnceRoom(
  write: () => Promise<void>,
  roomToSave: RoomToSave | undefined,
): Promise<void> {
  for (;;) {
    try {
      await write();
      return;
    } catch (error) {
      if (!(await roomToSave?.(error))) {
        throw error;
      }
    }
  }
}

/**
 * What a writer's file holds: how a record becomes its line, and which
 * records the file refuses.
 */
export interface RecordFormat<R> {
  /** Whether every line follows the file's first, so one that has gone is not made again with what comes next. */
  hasHeader?: boolean;
  /** The record as its line, newline included, once it has its `seq`. */
  line(record: Unsequenced<R>, seq: number): string;
  /**
   * Why a record cannot follow a file whose last `seq` is `lastSeq`, checked
   * as its line is about to be written, or nothing when it can.
   */
  misplaced?(record: Unsequenced<R>, lastSeq: number): string | undefined;
  /** Why a record would not read back from the file, or nothing when it would. */
  refusal(record: Unsequenced<R>): string | undefined;
}

/** A chat's log (`<session>.<device>.jsonl`) or settings file (`settings.<device>.jsonl`). */
export function chatRecordFormat(
  kind: "log" | "settings",
  path: string,
): RecordFormat<LogRecord | SettingRecord> {
  return {
    hasHeader: kind === "log",
    line: (record, seq) => recordLine({ ...record, seq }),
    // A log's header is its first line, and only that.
    misplaced: (record, lastSeq) => {
      if (
        kind === "settings" ||
        (record.t === "session") === (lastSeq === -1)
      ) {
        return undefined;
      }
      return record.t === "session"
        ? `${path} already has its header`
        : `${path} has no header to come after`;
    },
    refusal: (record) => {
      if ((record.t === "set") !== (kind === "settings")) {
        return `A ${record.t} record does not belong in a ${kind} file`;
      }
      // The seq is a placeholder: any count reads, and the real one is given
      // when the line is written.
      const line = recordLine({ ...record, seq: 0 });
      const parsed =
        kind === "log" ? parseLogLine(line) : parseSettingLine(line);
      return parsed === undefined
        ? `This ${record.t} record would not read back from ${path}`
        : undefined;
    },
  };
}

/** A line already made, its newline and its `seq` in it. */
export interface MadeLine {
  readonly line: string;
  readonly seq: number;
}

type Op<R> =
  | {
      failsAtOnce: boolean;
      kind: "commit";
      reject: (error: unknown) => void;
      resolve: () => void;
    }
  | {
      failsAtOnce: false;
      kind: "line";
      record: Unsequenced<R>;
      reject: (error: unknown) => void;
      resolve: (seq: number) => void;
    }
  | {
      failsAtOnce: boolean;
      kind: "made";
      lines: readonly MadeLine[];
      reject: (error: unknown) => void;
      resolve: () => void;
    };

/**
 * Appends records to one file of them: a chat's log or settings file, or a
 * device's log of a synced store. One writer per file in the process, which
 * is the file's only writer anywhere:
 *
 * - Each append is one `write()` of its whole lines, newlines included, to a
 *   handle opened `O_APPEND`, and appends queue behind each other, so lines
 *   never interleave and no line is ever read back to be changed.
 * - An append the disk has room for only part of is taken back off the end
 *   of the file, so lines appended together are all in it or none are.
 * - The handle is opened for a burst of appends and closed once the queue
 *   is empty, since OneDrive will not sync a file an app holds open.
 * - Before a burst's first line, a file that does not end in `\n` gets one,
 *   so a line a crash cut short stays a line of its own that readers skip.
 * - `seq` carries on from the last record the file holds, past the one a
 *   line cut short has: a line missing only its newline is a record with
 *   that `seq` once it has it. A line that comes with one of its own
 *   (`appendLines`) has to be past it.
 * - `commit()` syncs the file to disk once the lines queued before it are
 *   written. Commits that queue together share one sync.
 */
export class RecordWriter<R = LogRecord | SettingRecord> {
  readonly path: string;
  /** Lines written since the file was last synced. */
  #dirty = false;
  #draining = false;
  readonly #format: RecordFormat<R>;
  #lastSeq: number;
  /** The last `seq` before a write under way, or one that failed. */
  #lastSeqBefore: number | undefined;
  readonly #onCommit: ((cursor: LogCursor) => void) | undefined;
  readonly #onWrite: OnWrite | undefined;
  #pending: Op<R>[] = [];
  readonly #roomToSave: RoomToSave | undefined;
  #size: number;
  /** The file's last bytes, to hash for its cursor without reading it back. */
  #tail: Uint8Array;
  /** What the write failed with that `roomToSave` is being asked about. */
  #waitingOver: { error: unknown } | undefined;

  /**
   * @param file What the caller read of the file: its bytes so far, or its
   *   last `TAIL_BYTES` and the `size` of it all, and the last `seq` in it.
   */
  constructor(
    path: string,
    format: RecordFormat<R>,
    file: { bytes: Uint8Array; lastSeq: number; size?: number },
    {
      onCommit,
      onWrite,
      roomToSave,
    }: {
      /** Told where the file stands each time its lines are synced to disk. */
      onCommit?: (cursor: LogCursor) => void;
      onWrite?: OnWrite;
      roomToSave?: RoomToSave;
    } = {},
  ) {
    this.path = path;
    this.#format = format;
    this.#lastSeq = isCutShort(file.bytes) ? file.lastSeq + 1 : file.lastSeq;
    this.#onCommit = onCommit;
    this.#onWrite = onWrite;
    this.#roomToSave = roomToSave;
    this.#size = file.size ?? file.bytes.length;
    this.#tail = Buffer.from(file.bytes.subarray(-TAIL_BYTES));
  }

  /**
   * Appends a record and answers with its `seq` once its line is written,
   * which is not yet on disk: `commit()` is. A record that would not read
   * back is refused without writing anything.
   */
  append(record: Unsequenced<R>): Promise<number> {
    const refusal = this.#format.refusal(record);
    if (refusal) {
      return Promise.reject(new Error(refusal));
    }
    return new Promise((resolve, reject) => {
      this.#add({ failsAtOnce: false, kind: "line", record, reject, resolve });
    });
  }

  /**
   * Appends lines already made in one write, so a failed one leaves none of
   * them in the file. Each `seq` is past the one before it, and the first may
   * skip some, those of lines before it whose write failed, but one the file
   * has had is refused.
   *
   * With `failsAtOnce` they never wait for `roomToSave`: a write that fails
   * fails them, and the lines around them wait as they do otherwise.
   */
  appendLines(
    lines: readonly MadeLine[],
    { failsAtOnce = false }: { failsAtOnce?: boolean } = {},
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#add({ failsAtOnce, kind: "made", lines, reject, resolve });
    });
  }

  /** Resolves once every line appended before it is on disk. `failsAtOnce` is as for `appendLines`. */
  commit({
    failsAtOnce = false,
  }: { failsAtOnce?: boolean } = {}): Promise<void> {
    if (!this.#dirty && this.#pending.length === 0 && !this.#draining) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      this.#add({ failsAtOnce, kind: "commit", reject, resolve });
    });
  }

  /** The file as this writer last left it. */
  cursor(): LogCursor {
    return {
      lastSeq: this.#lastSeq,
      size: this.#size,
      tailHash: tailHash(this.#tail),
    };
  }

  #add(op: Op<R>): void {
    if (op.failsAtOnce && this.#waitingOver) {
      op.reject(this.#waitingOver.error);
      return;
    }
    this.#pending.push(op);
    this.#drain();
  }

  #drain(): void {
    if (this.#draining) {
      return;
    }
    this.#draining = true;
    void this.#burst().finally(() => {
      this.#draining = false;
      if (this.#pending.length > 0) {
        this.#drain();
      }
    });
  }

  /**
   * Opens the file, writes what is queued until nothing is, and closes it.
   * A write that fails refuses everything not yet written, since the file's
   * end is unknown until the next burst checks it. So does a log that has
   * gone since its header was written, with the chat's folder moved away.
   * One `roomToSave` waited for is written again, in its place and with its
   * `seq`, ahead of what was queued meanwhile.
   */
  async #burst(): Promise<void> {
    let handle: FileHandle | undefined;
    let batch: Op<R>[] = [];
    const settled = new Set<Op<R>>();
    let failed: { error: unknown } | undefined;
    try {
      handle = await fs.open(
        this.path,
        this.#format.hasHeader === true && this.#size > 0
          ? constants.O_RDWR | constants.O_APPEND
          : "a+",
      );
      await this.#checkEnd(handle);
      while (this.#pending.length > 0) {
        batch = this.#pending.splice(0);
        await this.#write(handle, batch, settled);
      }
    } catch (error) {
      failed = { error };
    } finally {
      await handle?.close().catch(() => undefined);
    }
    if (!failed) {
      return;
    }
    const { error } = failed;
    const isRefused = (op: Op<R>) => {
      if (op.failsAtOnce) {
        op.reject(error);
      }
      return op.failsAtOnce;
    };
    const unsettled = batch.filter((op) => !settled.has(op) && !isRefused(op));
    this.#pending = this.#pending.filter((op) => !isRefused(op));
    if (unsettled.length === 0 && this.#pending.length === 0) {
      this.#lastSeqBefore = undefined;
      return;
    }
    this.#waitingOver = failed;
    const isRoom = (await this.#roomToSave?.(error)) ?? false;
    this.#waitingOver = undefined;
    if (isRoom) {
      this.#lastSeq = this.#lastSeqBefore ?? this.#lastSeq;
      this.#lastSeqBefore = undefined;
      this.#pending.unshift(...unsettled);
      return;
    }
    this.#lastSeqBefore = undefined;
    for (const op of [...unsettled, ...this.#pending.splice(0)]) {
      op.reject(error);
    }
  }

  /** Writes a batch's lines in order, then syncs once for every commit in it. */
  async #write(
    handle: FileHandle,
    batch: Op<R>[],
    settled: Set<Op<R>>,
  ): Promise<void> {
    let commits = false;
    for (const op of batch) {
      if (op.kind === "commit") {
        commits = true;
        continue;
      }
      if (op.kind === "made") {
        const [first] = op.lines;
        const last = op.lines.at(-1);
        if (first && last) {
          if (first.seq <= this.#lastSeq) {
            op.reject(
              new Error(
                `${this.path} is at seq ${this.#lastSeq}, past ${first.seq}`,
              ),
            );
            settled.add(op);
            continue;
          }
          const text = op.lines.map(({ line }) => line).join("");
          await this.#writeLines(handle, text, last.seq);
        }
        op.resolve();
        settled.add(op);
        continue;
      }
      const misplaced = this.#format.misplaced?.(op.record, this.#lastSeq);
      if (misplaced) {
        op.reject(new Error(misplaced));
        settled.add(op);
        continue;
      }
      const seq = this.#lastSeq + 1;
      await this.#writeLines(handle, this.#format.line(op.record, seq), seq);
      op.resolve(seq);
      settled.add(op);
    }
    if (commits && this.#dirty) {
      await handle.sync();
      this.#dirty = false;
      this.#onCommit?.(this.cursor());
    }
    for (const op of batch) {
      if (op.kind === "commit") {
        op.resolve();
      }
    }
  }

  async #writeLines(
    handle: FileHandle,
    lines: string,
    lastSeq: number,
  ): Promise<void> {
    // Taken before the write: lines cut short can still hold these seqs, and
    // the next ones must not reuse them.
    this.#lastSeqBefore = this.#lastSeq;
    this.#lastSeq = lastSeq;
    this.#dirty = true;
    await this.#append(handle, Buffer.from(lines));
    this.#lastSeqBefore = undefined;
  }

  /** Gives a file whose last line was cut short the newline it is missing. */
  async #checkEnd(handle: FileHandle): Promise<void> {
    const { size } = await handle.stat();
    const tail = Buffer.alloc(Math.min(size, TAIL_BYTES));
    if (tail.length > 0) {
      await handle.read(tail, 0, tail.length, size - tail.length);
    }
    this.#size = size;
    this.#tail = tail;
    if (isCutShort(tail)) {
      await this.#append(handle, Buffer.from("\n"));
      this.#dirty = true;
    }
  }

  async #append(handle: FileHandle, bytes: Buffer): Promise<void> {
    const offset = this.#size;
    const { bytesWritten } = await handle.write(bytes);
    if (bytesWritten !== bytes.length) {
      // Takes no room, so it works on the full disk that cut the write short.
      // By path, since Windows refuses it on a handle opened to append. Where
      // it fails, the next burst ends the cut line with a newline.
      await fs.truncate(this.path, offset).catch(() => undefined);
      // Only a disk out of room takes part of a write.
      throw Object.assign(
        new Error(
          `Wrote ${bytesWritten} of ${bytes.length} bytes to ${this.path}`,
        ),
        { code: "ENOSPC" },
      );
    }
    this.#size += bytes.length;
    // Concatenated into a new buffer, so a long line is not kept alive for
    // its last bytes.
    this.#tail = Buffer.concat([
      this.#tail,
      bytes.subarray(-TAIL_BYTES),
    ]).subarray(-TAIL_BYTES);
    this.#onWrite?.(bytes, offset);
  }
}

/** Whether a file, by its last bytes, ends in a line a crash cut short. */
function isCutShort(bytes: Uint8Array): boolean {
  return bytes.length > 0 && bytes.at(-1) !== NEWLINE;
}
