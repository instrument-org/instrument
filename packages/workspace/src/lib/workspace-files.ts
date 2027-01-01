import fs from "node:fs";
import path from "node:path";

import { type CloudService } from "../schemas/cloud-service";
import { type HostFiles } from "./host-files";
import { openOwnFileToRead } from "./own-file";
import { report } from "./reporter";
import { workspaceLayout } from "./workspace-layout";
import { WorkspaceNotStartedError } from "./workspace-not-started-error";

/**
 * The way to read the contents of a file under the workspace root.
 *
 * The workspace may be in a folder a cloud service syncs (iCloud Drive,
 * Dropbox, OneDrive), which can keep any file there by name only, with its
 * contents downloaded when something reads it. On macOS a read of such a
 * file does not fail: a synchronous one blocks its thread until the
 * download ends, and the threads that read here serve many at once: the
 * workspace host's every chat, main's every window. So every read here goes
 * through `fs.promises`, which waits on the thread pool instead.
 *
 * A read waits for a file kept by name only. A caller whose next look picks
 * the file up, and so would rather pass over one, tells it first with
 * {@link keptByNameOnly}. A `stat` of a file does not download it, but a
 * `readdir` of a folder the service keeps by name only does, and either may
 * wait on macOS's approval to reach the service's files.
 *
 * At most {@link OPEN_AT_ONCE} reads are open at a time, however many callers
 * fan out: each one into a synced folder can be a download, or a request to
 * macOS's sandboxd for approval, and a burst of those starves the thread
 * pool and can wedge sandboxd for the whole computer
 * (docs/findings/sandboxd-deadlocks-at-64-approvals.md).
 */

/** How many reads of workspace files are open at once; the rest wait their turn. */
const OPEN_AT_ONCE = 8;

let open = 0;
const waiting: (() => void)[] = [];
/** How many reads have ended, by which a reader waiting its turn tells a slow queue from a stuck one. */
let ended = 0;

async function turn(): Promise<void> {
  if (open < OPEN_AT_ONCE) {
    open += 1;
    return;
  }
  // The read finishing hands its place straight to this one, so `open` stays put.
  await new Promise<void>((resolve) => {
    waiting.push(resolve);
  });
}

function done(): void {
  ended += 1;
  const next = waiting.shift();
  if (next) {
    next();
  } else {
    open -= 1;
  }
}

/**
 * For a file in a folder the agent's programs can change, that folder, from
 * which down to the file no link is followed (`openOwnFile`).
 */
export type ReadOptions = { ownFolder?: string };

/**
 * Whether a file's contents are only in the cloud (macOS's dataless files,
 * iCloud Drive's evicted ones among them), told without reading it: it has
 * contents and no blocks on disk.
 */
export function keptByNameOnly(
  stats: fs.Stats,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return (
    platform === "darwin" &&
    stats.isFile() &&
    stats.size > 0 &&
    stats.blocks === 0
  );
}

/**
 * The name an iCloud Drive placeholder stands for: before macOS 14, iCloud
 * Drive evicts a file by replacing it with a hidden `.<name>.icloud`.
 */
export function nameBehindPlaceholder(name: string): string | undefined {
  return /^\.(.+)\.icloud$/u.exec(name)?.[1];
}

/** Where iCloud Drive before macOS 14 keeps the placeholder of an evicted `file`. */
export function placeholderOf(file: string): string {
  return path.join(path.dirname(file), `.${path.basename(file)}.icloud`);
}

/**
 * The size of the file an iCloud Drive placeholder stands for, read from
 * the placeholder itself: a binary property list whose `NSURLFileSizeKey`
 * iCloud Drive keeps up as the file changes elsewhere. None where it is not
 * such a list.
 */
export function placeholderFileSize(bytes: Buffer): number | undefined {
  try {
    if (bytes.toString("latin1", 0, 8) !== "bplist00") {
      return undefined;
    }
    const trailer = bytes.length - 32;
    const offsetSize = bytes.readUInt8(trailer + 6);
    const refSize = bytes.readUInt8(trailer + 7);
    const top = Number(bytes.readBigUInt64BE(trailer + 16));
    const table = Number(bytes.readBigUInt64BE(trailer + 24));
    const uint = (at: number, size: number) => bytes.readUIntBE(at, size);
    const offsetOf = (ref: number) =>
      uint(table + ref * offsetSize, offsetSize);
    // A count in an object's marker, or in the int after it where the marker's is 0xf.
    const countAt = (at: number): [count: number, start: number] => {
      const low = bytes.readUInt8(at) & 0x0f;
      if (low !== 0x0f) {
        return [low, at + 1];
      }
      const size = 1 << (bytes.readUInt8(at + 1) & 0x0f);
      return [uint(at + 2, size), at + 2 + size];
    };
    const value = (ref: number): number | string | undefined => {
      const at = offsetOf(ref);
      const marker = bytes.readUInt8(at);
      switch (marker >> 4) {
        case 0x1: {
          const size = 1 << (marker & 0x0f);
          return size === 8
            ? Number(bytes.readBigInt64BE(at + 1))
            : uint(at + 1, size);
        }
        case 0x5: {
          const [length, start] = countAt(at);
          return bytes.toString("latin1", start, start + length);
        }
        case 0x6: {
          const [length, start] = countAt(at);
          return Buffer.from(bytes.subarray(start, start + length * 2))
            .swap16()
            .toString("utf16le");
        }
        default:
          return undefined;
      }
    };
    const dict = offsetOf(top);
    if (bytes.readUInt8(dict) >> 4 !== 0x0d) {
      return undefined;
    }
    const [entries, start] = countAt(dict);
    for (let n = 0; n < entries; n++) {
      if (value(uint(start + n * refSize, refSize)) === "NSURLFileSizeKey") {
        const size = value(uint(start + (entries + n) * refSize, refSize));
        return typeof size === "number" ? size : undefined;
      }
    }
    return undefined;
  } catch {
    // Cut short or not a list after all.
    return undefined;
  }
}

/**
 * What `read` gives, or a rejection with `late()` once `ms` have passed
 * first: for a reader the person is waiting on, which would rather show a
 * file as unavailable than wait on one a stuck sync engine never brings
 * down. The read itself goes on, since one blocked in the kernel keeps its
 * thread until it ends, so a caller that can tell a file is kept by name
 * only ({@link keptByNameOnly}) does better not to start it.
 */
export function readWithin<T>(
  read: Promise<T>,
  ms: number,
  late: () => Error,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(late()), ms);
    read.then(resolve, reject);
  }).finally(() => clearTimeout(timer));
}

/**
 * How a file's presence is told: the service syncing the folder a path is in,
 * and whether a file is kept by name only. Each process has the computer's
 * own ({@link installFileChecks}); a test hands its own.
 */
export type CloudFileChecks = {
  cloudServiceOf: (file: string) => CloudService | undefined;
  isDataless: (file: string, stats: fs.Stats) => boolean;
};

/** What a process tells of the person's files by, and asks for a download with. */
export type FileChecks = Pick<
  HostFiles,
  "cloudServiceOf" | "isDataless" | "isRefusedFile" | "requestDownload"
>;

let installed: FileChecks | undefined;

/**
 * Installs the checks every look at the person's files in this process goes
 * by: main's own before it forks the workspace's host, and the host's
 * (`HostFiles`) as its workspace starts. Answers a function that puts back
 * the ones installed before, for a test that installs its own.
 */
export function installFileChecks(files: FileChecks): () => void {
  const before = installed;
  installed = files;
  return () => {
    installed = before;
  };
}

/**
 * This process's file checks. Throws before they are installed, when a file
 * the app keeps closed (`isRefusedFile`) could not be told from another.
 */
export function fileChecks(): FileChecks {
  if (!installed) {
    throw new WorkspaceNotStartedError();
  }
  return installed;
}

/**
 * This process's checks of where a file is; before they are installed, and
 * for what they lack, no folder is a synced one and the block count tells.
 */
export function cloudFileChecksHere(): CloudFileChecks {
  return {
    cloudServiceOf: installed?.cloudServiceOf ?? (() => undefined),
    isDataless:
      installed?.isDataless ?? ((_file, stats) => keptByNameOnly(stats)),
  };
}

/**
 * Where a file of the person's is, told by facts read without reading its
 * contents:
 *
 * - `here`: on this computer, contents and all (a folder is always here);
 * - `in-cloud`: here by name only, its contents kept by the service syncing
 *   its folder until something reads them (macOS's dataless flag, or iCloud
 *   Drive's `.<name>.icloud` placeholder before macOS 14);
 * - `not-arrived`: nothing at its path, in a folder a cloud service syncs,
 *   which can't tell a file it hasn't delivered yet from one that doesn't
 *   exist, so it is never taken for gone;
 * - `gone`: nothing at its path anywhere else.
 *
 * Any other failure to look (denied, a disk error) is thrown: it says nothing
 * of where the file is.
 */
export type FilePresence =
  | { kind: "gone" }
  | { kind: "here"; stats: fs.Stats }
  | {
      kind: "in-cloud";
      service: CloudService | undefined;
      /** The size its contents will have, where a stat tells it (not a placeholder). */
      size?: number;
    }
  | { kind: "not-arrived"; service: CloudService };

/** {@link FilePresence} of `file`, looked at off the calling thread. */
export async function filePresence(
  file: string,
  checks: CloudFileChecks = cloudFileChecksHere(),
): Promise<FilePresence> {
  const stats = await fs.promises.stat(file).catch(absentAsNull);
  const placeholder =
    stats === null
      ? await fs.promises.stat(placeholderOf(file)).catch(absentAsNull)
      : null;
  return presenceFrom(file, stats, placeholder !== null, checks);
}

/**
 * {@link filePresence} on the calling thread, for a launch step that has to
 * answer before anything else runs. A `stat` never downloads a file.
 */
export function filePresenceSync(
  file: string,
  checks: CloudFileChecks = cloudFileChecksHere(),
): FilePresence {
  const look = (at: string) => {
    try {
      return fs.statSync(at);
    } catch (error) {
      return absentAsNull(error);
    }
  };
  const stats = look(file);
  const placeholder = stats === null ? look(placeholderOf(file)) : null;
  return presenceFrom(file, stats, placeholder !== null, checks);
}

/** Whether a presence is one a cloud service may still bring here: `in-cloud` or `not-arrived`. */
export function isOnItsWay(
  presence: FilePresence,
): presence is Extract<FilePresence, { kind: "in-cloud" | "not-arrived" }> {
  return presence.kind === "in-cloud" || presence.kind === "not-arrived";
}

/**
 * Whether the workspace is at `rootDir`, told by its `workspace.json`: a file
 * missing from a folder of the workspace's was taken away only where this
 * answers true. Where the whole workspace is away (a disk unplugged, its
 * folder moved), everything in it is missing the same way, and what the app
 * made again at its old path since has none of what was there. The file is
 * never read, which would wait on a cloud service that keeps it by name only.
 */
export async function isWorkspaceThere(rootDir: string): Promise<boolean> {
  return filePresence(workspaceLayout(rootDir).identityFile).then(
    isAtItsPath,
    () => false,
  );
}

/** {@link isWorkspaceThere} on the calling thread. */
export function isWorkspaceThereSync(rootDir: string): boolean {
  try {
    return isAtItsPath(filePresenceSync(workspaceLayout(rootDir).identityFile));
  } catch {
    return false;
  }
}

function isAtItsPath({ kind }: FilePresence): boolean {
  return kind === "here" || kind === "in-cloud";
}

function presenceFrom(
  file: string,
  stats: fs.Stats | null,
  hasPlaceholder: boolean,
  checks: CloudFileChecks,
): FilePresence {
  if (stats !== null) {
    return checks.isDataless(file, stats)
      ? {
          kind: "in-cloud",
          service: checks.cloudServiceOf(file),
          size: stats.size,
        }
      : { kind: "here", stats };
  }
  const service = checks.cloudServiceOf(file);
  if (hasPlaceholder) {
    return { kind: "in-cloud", service };
  }
  return service === undefined
    ? { kind: "gone" }
    : { kind: "not-arrived", service };
}

/** Null for a path with nothing at it; any other failure is thrown. */
function absentAsNull(error: unknown): null {
  if (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  ) {
    return null;
  }
  throw error;
}

/**
 * A file of the person's that is not on this computer to read at once: kept
 * by name only by the service syncing its folder, which has been asked for
 * its download (`in-cloud`), or not read within the time given (`late`).
 */
export class FileNotAtHand extends Error {
  readonly reason: "in-cloud" | "late";
  constructor(message: string, reason: "in-cloud" | "late") {
    super(message);
    this.reason = reason;
  }
}

/**
 * The one way to read a file of the person's that a reader the person or the
 * agent is waiting on needs: refused with {@link FileNotAtHand} without a
 * read when its contents are only in the cloud ({@link filePresence}), after
 * asking the service for them (`requestDownload`), and refused once
 * `withinMs` pass otherwise, counted from the read's own turn, so a file is
 * never late for the reads ahead of it while those keep ending. Outside a
 * folder a cloud service syncs nothing is being brought down, and a slow read
 * is only a slow disk, so it is given {@link OWN_DISK_READ_MS}. A read that outlasted its reader goes on,
 * holding its thread, and until it ends the file is refused at once rather
 * than waited on again. A file with nothing at its path fails as a read of
 * it would (ENOENT); {@link filePresence} tells whether it may still arrive.
 */
export async function readPromptly(
  file: string,
  withinMs: number,
  checks?: CloudFileChecks,
): Promise<Buffer> {
  const service = (checks ?? cloudFileChecksHere()).cloudServiceOf(file);
  // Syncthing keeps every file whole, so no read there waits on a download.
  const mayDownload = service !== undefined && service !== "syncthing";
  const limit = mayDownload ? withinMs : Math.max(withinMs, OWN_DISK_READ_MS);
  const late = () =>
    new FileNotAtHand(`${file} did not read within ${limit} ms`, "late");
  if (lateReads.has(file)) {
    throw late();
  }
  const presence = await readWithin(filePresence(file, checks), limit, late);
  if (presence.kind === "in-cloud") {
    askForDownload(file);
    throw new FileNotAtHand(`${file} is kept in the cloud only`, "in-cloud");
  }
  let timer: NodeJS.Timeout | undefined;
  let hasTurn = false;
  let refuse: (error: Error) => void = () => undefined;
  const tooLate = new Promise<never>((_resolve, reject) => {
    refuse = reject;
  });
  const watch = () => {
    const endedBefore = ended;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!hasTurn && ended !== endedBefore) {
        watch();
      } else {
        refuse(late());
      }
    }, limit);
  };
  watch();
  const reading = withHandle(
    file,
    {},
    (handle) => handle.readFile(),
    () => {
      hasTurn = true;
      watch();
    },
  );
  try {
    return await Promise.race([reading, tooLate]);
  } catch (error) {
    if (error instanceof FileNotAtHand) {
      lateReads.add(file);
      void reading.catch(() => undefined).finally(() => lateReads.delete(file));
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** {@link readPromptly} as text. */
export async function readTextPromptly(
  file: string,
  withinMs: number,
  checks?: CloudFileChecks,
): Promise<string> {
  return (await readPromptly(file, withinMs, checks)).toString("utf8");
}

/** The least a read outside a synced folder is given: past any slow disk, and short of waiting forever on a network drive that has gone. */
const OWN_DISK_READ_MS = 15_000;

/** Files whose read outlasted `readTextPromptly`'s reader and has not ended. */
const lateReads = new Set<string>();

/** How long after asking for a file's download it is asked for again. */
const ASK_AGAIN_MS = 60_000;

/** When each file's download was last asked for, and which file was at its path then. */
const askedAt = new Map<string, { at: number; ino: number | undefined }>();

/**
 * Asks the service syncing the workspace for a file kept by name only, at
 * most once a minute, and at once for another file at the same path: a day's
 * draft is `DRAFT.md` in a folder named for the day, so the next one a phone
 * sends arrives where the last one was.
 */
export function askForDownload(file: string): void {
  const requestDownload = installed?.requestDownload;
  const now = Date.now();
  // A stat never downloads a file.
  const ino = fs.statSync(file, { throwIfNoEntry: false })?.ino;
  const last = askedAt.get(file);
  if (
    !requestDownload ||
    (last?.ino === ino && last !== undefined && now - last.at < ASK_AGAIN_MS)
  ) {
    return;
  }
  askedAt.set(file, { at: now, ino });
  requestDownload(file).catch((error: unknown) => {
    askedAt.delete(file);
    report(error);
  });
}

/** The whole file as text. */
export function readText(
  file: string,
  options: ReadOptions = {},
): Promise<string> {
  return withHandle(file, options, (handle) => handle.readFile("utf8"));
}

/** The whole file as bytes. */
export function readBytes(
  file: string,
  options: ReadOptions = {},
): Promise<Buffer> {
  return withHandle(file, options, (handle) => handle.readFile());
}

/** Up to the first `bytes` of the file, as text. */
export function readHead(
  file: string,
  bytes: number,
  options: ReadOptions = {},
): Promise<string> {
  return withHandle(file, options, async (handle) => {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.toString("utf8", 0, bytesRead);
  });
}

/** The whole lines of a file from a byte offset, and the offset they end at. */
export type LinesRead = { end: number; lines: string[] };

/**
 * The whole lines of `file` from byte `from`, and where they end. A last line
 * with no newline yet (a sync engine part way through bringing the file
 * over, or a write cut short) is left for the next read.
 */
export function readLinesFrom(
  file: string,
  from: number,
  options: ReadOptions = {},
): Promise<LinesRead> {
  return withHandle(file, options, async (handle) => {
    const { size } = await handle.stat();
    const bytes = Buffer.alloc(Math.max(0, size - from));
    await handle.read(bytes, 0, bytes.length, from);
    const whole = bytes.lastIndexOf(0x0a) + 1;
    return {
      end: from + whole,
      lines: bytes
        .subarray(0, whole)
        .toString("utf8")
        .split("\n")
        .filter((line) => line.trim() !== ""),
    };
  });
}

/**
 * Files read as text and parsed, each kept until its size or modification
 * time changes, so a file read far more often than it changes is read once
 * per change and stat-ed the rest of the time. `parse` is handed the stats
 * the file was read under.
 */
export class CachedReads<T> {
  readonly #cache = new Map<
    string,
    { mtimeMs: number; size: number; value: T }
  >();
  readonly #parse: (text: string, file: string, stats: fs.Stats) => T;
  readonly #withinMs: number | undefined;

  /**
   * `withinMs`, for reads something the person waits on depends on: each
   * file is read with {@link readPromptly}, so one still in the cloud, or
   * not read in that time, is refused with {@link FileNotAtHand} rather
   * than waited for.
   */
  constructor(
    parse: (text: string, file: string, stats: fs.Stats) => T,
    { withinMs }: { withinMs?: number } = {},
  ) {
    this.#parse = parse;
    this.#withinMs = withinMs;
  }

  /**
   * Drops what was kept for a file, so the next read reads it whatever its
   * stats say: for a writer of the file, whose write can leave its size and
   * modification time as they were.
   */
  forget(file: string): void {
    this.#cache.delete(file);
  }

  /** Drops what was kept for every file but these: the ones a look found still there. */
  prune(files: Iterable<string>): void {
    const kept = new Set(files);
    for (const file of this.#cache.keys()) {
      if (!kept.has(file)) {
        this.#cache.delete(file);
      }
    }
  }

  async read(file: string, options: ReadOptions = {}): Promise<T> {
    const stats = await fs.promises.stat(file);
    const kept = this.#cache.get(file);
    if (kept?.size === stats.size && kept.mtimeMs === stats.mtimeMs) {
      return kept.value;
    }
    // Stat-ed before the read, so a change that lands during it is read
    // again next time.
    const text =
      this.#withinMs === undefined
        ? await readText(file, options)
        : await readTextPromptly(file, this.#withinMs);
    const value = this.#parse(text, file, stats);
    this.#cache.set(file, { mtimeMs: stats.mtimeMs, size: stats.size, value });
    return value;
  }
}

async function withHandle<T>(
  file: string,
  { ownFolder }: ReadOptions,
  read: (handle: fs.promises.FileHandle) => Promise<T>,
  onTurn?: () => void,
): Promise<T> {
  await turn();
  onTurn?.();
  try {
    const handle =
      ownFolder === undefined
        ? await fs.promises.open(file, "r")
        : await openOwnFileToRead({ file, folder: ownFolder });
    try {
      return await read(handle);
    } finally {
      await handle.close();
    }
  } finally {
    done();
  }
}
