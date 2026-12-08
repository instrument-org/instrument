import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ms from "ms";

import { DEVICE_ID_PATTERN, type DeviceId } from "../records/device-id";
import { tailHash } from "../records/record-writer";
import { keptByNameOnly } from "../workspace-files";
import {
  rowsInMemory,
  type SentPositions,
  type TakenInFiles,
} from "./sent-positions";

/**
 * The local copy of a workspace's device files, and the two jobs that keep
 * it and the workspace folder in step. Every reader and writer in the app
 * uses the local copy (`<machine folder>/records/devices/`, laid out like
 * `.instrument/devices/`); the folder carries the files between computers.
 *
 * - **Sending** copies this device's files out to the folder: the bytes past
 *   the position last sent (`sent-positions.ts`), appended, or the whole
 *   file through a temporary file and a rename where the folder's copy is
 *   kept by name only or was rewritten here. Before it sends past a
 *   position it checks the folder's copy still ends as it was left; a copy
 *   that moved on its own (a downgrade to an older build that wrote in
 *   place, a restore) has its lines kept (`CopiedKind.diverged`) before it is
 *   replaced, so no line is lost and none is sent twice.
 * - **Taking in** copies other devices' files, and this device's own where
 *   the local copy has none (the first launch, a new computer), into the
 *   local copy, whole lines only. A file kept by name only is not read where
 *   it is: it is downloaded in the background, one at a time, and taken in
 *   once it is here.
 *
 * Both run one file operation at a time, in the background, so a read or
 * write the sync service holds up waits on one thread and never on a path a
 * person waits on. Each operation on the folder has a time limit: one that
 * outlives it is left to end on its own, its file passed over meanwhile and
 * no second read of it started, and the queue moves on. A quit gives
 * sending a moment (`flush`) and no more; the next launch carries on from
 * the positions.
 */

/** One kind of file the copy keeps, in each device's folder or a folder under it. */
export interface CopiedKind {
  /** Whether a name in `folder` is one of this kind, a sync engine's copy of one included. */
  covers(name: string): boolean;
  /**
   * What becomes of lines the folder's copy of one of this device's files
   * has and the local copy lacks: `merge` appends them to the local copy
   * (lines that stand alone, read in any order); `set-aside` keeps the
   * folder's copy whole beside the file under {@link asideName}, which every
   * reader takes as a copy of it.
   */
  diverged: "merge" | "set-aside";
  /** The folder in a device's folder its files are in, `""` for the device's folder itself. */
  folder: string;
  /** Whether a name is one this device writes in its own folder, rather than a copy a sync engine made. */
  isOwn(name: string): boolean;
}

/** What taking in found: whether some file could not be taken in yet, so may say more than the copy does. */
export interface TakenIn {
  behind: boolean;
}

export interface RecordsCopyOptions {
  device: DeviceId;
  /** Downloads a file kept by name only; a read of it by default. */
  download?: (file: string) => Promise<void>;
  /** How long a download may take before its place goes to the next. */
  downloadMs?: number;
  /** How long any other operation on the folder may take before its file is passed over. */
  folderMs?: number;
  /** `.instrument/devices` in the workspace folder. */
  folderDevicesDir: string;
  /** Whether a file's contents are only in the cloud (`keptByNameOnly`). */
  isKeptByNameOnly?: (file: string, stats: fs.Stats) => boolean;
  kinds: readonly CopiedKind[];
  /** The local copy's devices folder, `<machine folder>/records/devices`. */
  localDevicesDir: string;
  now?: () => number;
  onError?: (error: unknown) => void;
  positions: SentPositions;
  /** How long a write here is gathered before it is sent. */
  sendDelayMs?: number;
  /** Each other file as last taken in; in memory by default. */
  takenIn?: TakenInFiles;
}

const SEND_DELAY_MS = ms("500 milliseconds");
/** How long a file just downloaded is read as here. */
const FETCHED_MS = ms("1 minute");
const FOLDER_MS = ms("5 seconds");
const DOWNLOAD_MS = ms("1 minute");
/** How many other devices' files download at once. */
const DOWNLOADS_AT_ONCE = 2;
const TAIL_BYTES = 4096;
const NEWLINE = 0x0a;
const DEVICE_FOLDER = new RegExp(`^${DEVICE_ID_PATTERN}$`);
/** Beside a file of this device's rewritten here: the lines it had before, until the folder's copy is replaced. */
const CLEARED_SUFFIX = ".cleared";

/** The name a folder's copy of `name` is kept under when it moved on its own: read as a copy of `name` by every build. */
function asideName(name: string, at: number): string {
  return name.replace(/\.jsonl$/, `-aside-${at.toString(36)}.jsonl`);
}

export class RecordsCopy {
  readonly device: DeviceId;
  readonly folderDevicesDir: string;
  readonly localDevicesDir: string;
  #closed = false;
  readonly #download: (file: string) => Promise<void>;
  readonly #downloadMs: number;
  /** Downloads asked for and not ended or set aside, by path in the devices folder: a second ask joins the first. */
  readonly #downloads = new Map<string, Promise<void>>();
  /** How many downloads of other devices' files are taking a place. */
  #downloading = 0;
  /** When each file was last downloaded, by path in the devices folder. */
  readonly #fetchedAt = new Map<string, number>();
  readonly #folderMs: number;
  readonly #isKept: (file: string, stats: fs.Stats) => boolean;
  readonly #kinds: readonly CopiedKind[];
  readonly #listeners = new Set<(files: ReadonlySet<string>) => void>();
  readonly #now: () => number;
  readonly #onError: (error: unknown) => void;
  readonly #positions: SentPositions;
  /** The work queue: one file operation at a time. */
  #queue: Promise<unknown> = Promise.resolve();
  readonly #seeding = new Map<string, Promise<boolean>>();
  readonly #sendDelayMs: number;
  #sendTimer: NodeJS.Timeout | undefined;
  /** Downloads waiting for a place, each answered when it has one. */
  readonly #slotWaiters: (() => void)[] = [];
  /** Each other file as last taken in, by path in the devices folder. */
  readonly #takenIn: TakenInFiles;
  readonly #toSend = new Set<string>();
  /**
   * Operations on the folder that outlived their time, by the folder path
   * they work on: the file is passed over until the operation ends, and no
   * second one is started on it.
   */
  readonly #underWay = new Map<string, Promise<unknown>>();

  constructor(options: RecordsCopyOptions) {
    this.device = options.device;
    this.folderDevicesDir = options.folderDevicesDir;
    this.localDevicesDir = options.localDevicesDir;
    this.#download =
      options.download ??
      (async (file) => {
        await fs.promises.readFile(file);
      });
    this.#downloadMs = options.downloadMs ?? DOWNLOAD_MS;
    this.#folderMs = options.folderMs ?? FOLDER_MS;
    this.#isKept =
      options.isKeptByNameOnly ?? ((_file, stats) => keptByNameOnly(stats));
    this.#kinds = options.kinds;
    this.#now = options.now ?? Date.now;
    this.#onError = options.onError ?? (() => undefined);
    this.#positions = options.positions;
    this.#sendDelayMs = options.sendDelayMs ?? SEND_DELAY_MS;
    this.#takenIn = options.takenIn ?? rowsInMemory();
  }

  /**
   * Takes in what the folder has and sends what it lacks, every file of
   * every kind, in the background: the first look a launch takes, which
   * seeds a local copy that has nothing yet and carries on sending from the
   * positions.
   */
  start(): void {
    void this.takeIn(this.#kinds).then(() => {
      void this.#enqueue(() => this.#sendEveryOwn());
    });
  }

  /** The path of a file in the local copy, from its path in the devices folder. */
  localPath(file: string): string {
    return path.join(this.localDevicesDir, file);
  }

  /** The path of a file in the workspace folder, from its path in the devices folder. */
  folderPath(file: string): string {
    return path.join(this.folderDevicesDir, file);
  }

  /** This device's file of a kind, by its path in the devices folder. */
  ownFile(kind: CopiedKind, name: string): string {
    return path.posix.join(this.device, kind.folder, name);
  }

  /**
   * Hears of files of the local copy that taking in or a set-aside changed,
   * by path in the devices folder; answers the stop.
   */
  subscribe(listener: (files: ReadonlySet<string>) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Answers once this device's file is in the local copy, as it is in the
   * folder, or once there is none in either: a copy that has it already
   * answers at once, without looking at the folder. One the folder keeps
   * by name only, or that cannot be read within `waitMs`, throws, and is
   * taken in when it arrives, for the next caller.
   */
  async ownReady(file: string, waitMs: number): Promise<void> {
    if (await exists(this.localPath(file))) {
      return;
    }
    const seeded = async () => {
      if (await this.#seedOwn(file)) {
        return true;
      }
      await this.#fetch(file);
      return this.#seedOwn(file);
    };
    if (
      await within(
        seeded().catch(() => false),
        waitMs,
      )
    ) {
      return;
    }
    throw new Error(
      `This device's ${file} in the workspace folder could not be read`,
    );
  }

  /**
   * Takes into the local copy every file of this device's of a kind that
   * the folder has, as taking in does, and answers whether all of them were
   * within `waitMs`: for a change that has to see every line this device
   * wrote, such as clearing them.
   */
  async takeInOwn(kind: CopiedKind, waitMs: number): Promise<boolean> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const taken = await within(
        this.#enqueue(() => this.#takeIn([kind], this.device)),
        deadline - Date.now(),
      );
      if (taken && !taken.behind) {
        return true;
      }
      if (!taken || this.#downloads.size === 0) {
        return false;
      }
      await within(this.fetched(), deadline - Date.now());
      if (Date.now() >= deadline) {
        return false;
      }
    }
  }

  /** Says this device's file changed in the local copy; it is sent soon. */
  wrote(file: string): void {
    if (this.#closed) {
      return;
    }
    this.#toSend.add(file);
    if (this.#sendTimer === undefined) {
      this.#sendTimer = setTimeout(() => {
        this.#sendTimer = undefined;
        void this.#enqueue(() => this.#sendWaiting());
      }, this.#sendDelayMs);
      this.#sendTimer.unref();
    }
  }

  /**
   * Says this device's file is about to be rewritten or removed here, with
   * the bytes it has now, so sending replaces the folder's copy rather than
   * taking back the lines it held. Call it before the rewrite, then `wrote`;
   * synchronous, as the rewrite is, so sending never sees the rewritten
   * file without it. The note is in the local copy, on this computer's disk.
   */
  rewriting(file: string, before: Uint8Array): void {
    const cleared = this.localPath(file) + CLEARED_SUFFIX;
    fs.mkdirSync(path.dirname(cleared), { recursive: true });
    // oxlint-disable-next-line studio/no-sync-content-read -- the note is in the local copy, on this computer's disk, and has to land before the rewrite
    fs.appendFileSync(cleared, wholeLines(before));
  }

  /**
   * Takes into the local copy what the folder's files of `kinds` have that
   * it lacks. Answers once the folder was looked at, whether some file is
   * still to come: one kept by name only is downloaded in the background
   * and taken in once it is here ({@link fetched} answers then), and one
   * whose read outlives its time is passed over until the read ends.
   */
  takeIn(kinds: readonly CopiedKind[]): Promise<TakenIn> {
    return this.#enqueue(() => this.#takeIn(kinds));
  }

  /** Answers once every download asked for so far has ended or been set aside. */
  async fetched(): Promise<void> {
    while (this.#downloads.size > 0) {
      await Promise.allSettled(this.#downloads.values());
    }
  }

  /**
   * Sends what is waiting, for at most `waitMs`: a quit gives sending that
   * long, and what is left is sent by the next launch.
   */
  async flush(waitMs: number): Promise<void> {
    if (this.#sendTimer !== undefined) {
      clearTimeout(this.#sendTimer);
      this.#sendTimer = undefined;
      void this.#enqueue(() => this.#sendWaiting());
    }
    await within(this.#queue, waitMs);
  }

  /** Answers once nothing is waiting to be sent, taken in or downloaded; for tests. */
  async settled(): Promise<void> {
    for (;;) {
      if (this.#sendTimer !== undefined) {
        clearTimeout(this.#sendTimer);
        this.#sendTimer = undefined;
        void this.#enqueue(() => this.#sendWaiting());
      }
      const queue = this.#queue;
      await queue;
      await this.fetched();
      await Promise.allSettled(this.#seeding.values());
      if (
        queue === this.#queue &&
        this.#toSend.size === 0 &&
        this.#downloads.size === 0
      ) {
        return;
      }
    }
  }

  /** Stops: nothing more is sent or taken in by this copy, and nothing waits for what was under way. */
  close(): void {
    this.#closed = true;
    clearTimeout(this.#sendTimer);
    this.#sendTimer = undefined;
    this.#toSend.clear();
    this.#listeners.clear();
    for (const waiter of this.#slotWaiters.splice(0)) {
      waiter();
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(() => work());
    this.#queue = run.catch((error: unknown) => {
      this.#report(error);
    });
    return run;
  }

  #report(error: unknown): void {
    if (!(error instanceof FolderHeldUpError)) {
      this.#onError(error);
    }
  }

  #tell(files: ReadonlySet<string>): void {
    if (files.size === 0) {
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(files);
      } catch (error) {
        this.#onError(error);
      }
    }
  }

  /**
   * Runs an operation on a path in the folder for at most `waitMs`. One that
   * outlives it throws {@link FolderHeldUpError} and is left to end on its
   * own; until it does, every operation on that path throws at once, so a
   * read the service holds up holds up one file and starts no second read
   * of it. Once it ends the folder is looked at again.
   */
  async #inFolder<T>(
    key: string,
    operation: () => Promise<T>,
    waitMs = this.#folderMs,
  ): Promise<T> {
    if (this.#underWay.has(key)) {
      throw new FolderHeldUpError(key);
    }
    const running = operation();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<typeof LATE>((resolve) => {
      timer = setTimeout(() => resolve(LATE), waitMs);
    });
    try {
      const first = await Promise.race([running, late]);
      if (first === LATE) {
        this.#underWay.set(key, running);
        void running
          .catch(() => undefined)
          .finally(() => {
            this.#underWay.delete(key);
            if (!this.#closed) {
              this.start();
            }
          });
        throw new FolderHeldUpError(key);
      }
      return first;
    } finally {
      clearTimeout(timer);
    }
  }

  #folderStat(file: string): Promise<fs.Stats | undefined> {
    return this.#inFolder(file, () => statIfThere(file));
  }

  #folderRead(file: string): Promise<Buffer> {
    return this.#inFolder(file, () => fs.promises.readFile(file));
  }

  #folderRange(file: string, start: number, end: number): Promise<Buffer> {
    return this.#inFolder(file, () => readRange(file, start, end));
  }

  /** The names in a folder of the workspace's: `undefined` where it could not be listed in time. */
  async #folderNames(dir: string): Promise<string[] | undefined> {
    try {
      return await this.#inFolder(dir, () => namesIn(dir));
    } catch {
      return undefined;
    }
  }

  /**
   * Whether a file in the folder is kept by name only, so not to be read
   * here: one downloaded a moment ago reads as here, whatever its stats
   * say, so a service slow to show it is not downloaded over and over.
   */
  #keptNow(file: string, stats: fs.Stats): boolean {
    const fetchedAt = this.#fetchedAt.get(file);
    if (fetchedAt !== undefined && Date.now() - fetchedAt < FETCHED_MS) {
      return false;
    }
    return this.#isKept(this.folderPath(file), stats);
  }

  #kindOf(file: string): { kind: CopiedKind; name: string } | undefined {
    const [, ...rest] = file.split("/");
    const name = rest.at(-1) ?? "";
    const folder = rest.slice(0, -1).join("/");
    const kind = this.#kinds.find(
      (each) => each.folder === folder && each.covers(name),
    );
    return kind && { kind, name };
  }

  /**
   * Downloads a file kept by name only, then takes it in. A file asked for
   * again while its download is under way joins it. Other devices' files
   * take one of a few places, each for at most the download time; this
   * device's go at once, since a store waits to open on them.
   */
  #fetch(file: string): Promise<void> {
    let download = this.#downloads.get(file);
    if (!download) {
      download = this.#downloadInTurn(file).finally(() => {
        this.#downloads.delete(file);
      });
      this.#downloads.set(file, download);
    }
    return download;
  }

  async #downloadInTurn(file: string): Promise<void> {
    const own = file.startsWith(`${this.device}/`);
    if (!own) {
      while (this.#downloading >= DOWNLOADS_AT_ONCE && !this.#closed) {
        await new Promise<void>((resolve) => this.#slotWaiters.push(resolve));
      }
      this.#downloading += 1;
    }
    try {
      if (this.#closed) {
        return;
      }
      const from = this.folderPath(file);
      await this.#inFolder(
        from,
        async () => {
          await this.#download(from);
          this.#fetchedAt.set(file, Date.now());
        },
        this.#downloadMs,
      );
    } catch (error) {
      this.#report(error);
      return;
    } finally {
      if (!own) {
        this.#downloading -= 1;
        this.#slotWaiters.shift()?.();
      }
    }
    const kind = this.#kindOf(file);
    if (kind) {
      void this.takeIn([kind.kind]);
    }
    if (own) {
      this.wrote(file);
    }
  }

  async #takeIn(
    kinds: readonly CopiedKind[],
    onlyDevice?: DeviceId,
  ): Promise<TakenIn> {
    if (this.#closed) {
      return { behind: false };
    }
    let behind = false;
    const changed = new Set<string>();
    const devices = onlyDevice
      ? [onlyDevice]
      : await this.#folderNames(this.folderDevicesDir);
    behind ||= devices === undefined;
    for (const device of devices ?? []) {
      if (!DEVICE_FOLDER.test(device)) {
        continue;
      }
      for (const kind of kinds) {
        const names = await this.#folderNames(
          path.join(this.folderDevicesDir, device, kind.folder),
        );
        if (names === undefined) {
          behind = true;
          continue;
        }
        for (const name of names) {
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by close() while a file was taken in
          if (this.#closed) {
            return { behind };
          }
          if (!kind.covers(name)) {
            continue;
          }
          const file = path.posix.join(device, kind.folder, name);
          const own = device === this.device && kind.isOwn(name);
          try {
            const result = own
              ? await this.#takeInOwn(file, kind)
              : await this.#takeInOther(file);
            behind ||= result === "later";
            if (result === "changed") {
              changed.add(file);
            }
          } catch (error) {
            behind = true;
            this.#report(error);
          }
        }
        for (const file of await this.#goneFrom(device, kind, names)) {
          changed.add(file);
        }
      }
    }
    this.#tell(changed);
    return { behind };
  }

  /**
   * Another device's files the folder no longer has: that device removed
   * them, so the local copy does too. Only a file taken in from the folder
   * goes; this device's own are settled by sending.
   */
  async #goneFrom(
    device: string,
    kind: CopiedKind,
    names: readonly string[],
  ): Promise<string[]> {
    const listed = new Set(names);
    const gone: string[] = [];
    const dir = path.join(this.localDevicesDir, device, kind.folder);
    for (const name of (await namesIn(dir)) ?? []) {
      const file = path.posix.join(device, kind.folder, name);
      if (
        listed.has(name) ||
        !kind.covers(name) ||
        (device === this.device && kind.isOwn(name)) ||
        this.#takenIn.get(file) === undefined
      ) {
        continue;
      }
      await fs.promises.rm(this.localPath(file), { force: true });
      this.#takenIn.delete(file);
      gone.push(file);
    }
    return gone;
  }

  /**
   * This device's file, seeded where the local copy has none. Past that,
   * where the folder's copy is no longer what was last sent (a restore, an
   * older build's write, a launch that wrote before the seed), a kind whose
   * lines merge takes in the lines it lacks, and sending settles the rest.
   */
  async #takeInOwn(
    file: string,
    kind: CopiedKind,
  ): Promise<"changed" | "later" | "same"> {
    const local = this.localPath(file);
    const cleared = await readIfThere(local + CLEARED_SUFFIX);
    if (!(await exists(local)) && cleared === undefined) {
      return (await this.#seedOwn(file)) ? "changed" : "later";
    }
    if (await this.#folderAsSent(file)) {
      return "same";
    }
    this.wrote(file);
    if (kind.diverged !== "merge") {
      return "same";
    }
    const from = this.folderPath(file);
    const stats = await this.#folderStat(from);
    if (!stats) {
      return "same";
    }
    if (this.#keptNow(file, stats)) {
      void this.#fetch(file);
      return "later";
    }
    const theirs = wholeLines(await this.#folderRead(from));
    const mine = (await readIfThere(local)) ?? new Uint8Array();
    const missing = linesMissing(theirs, [mine, cleared ?? new Uint8Array()]);
    if (missing.length === 0) {
      return "same";
    }
    await fs.promises.appendFile(local, Buffer.concat(missing));
    return "changed";
  }

  /** Whether the folder's copy of this device's file is, by its size and tail, what was last sent. */
  async #folderAsSent(file: string): Promise<boolean> {
    const position = this.#positions.get(file);
    const stats = await this.#folderStat(this.folderPath(file));
    if (!position || !stats || stats.size !== position.size) {
      return false;
    }
    if (this.#keptNow(file, stats)) {
      return true;
    }
    const sent = await this.#folderRange(
      this.folderPath(file),
      Math.max(0, position.size - TAIL_BYTES),
      position.size,
    );
    return tailHash(sent) === position.tail;
  }

  /**
   * Puts this device's file in the local copy from the folder, cloned where
   * the volume can, or empty where the folder has none, when the local copy
   * has none. Answers whether it is there now; false for a file kept by name
   * only, whose download is asked for.
   */
  #seedOwn(file: string): Promise<boolean> {
    let seeding = this.#seeding.get(file);
    if (!seeding) {
      seeding = (async () => {
        const from = this.folderPath(file);
        const stats = await this.#folderStat(from);
        if (!stats) {
          // Begun empty, so a folder copy that turns up later (an older
          // build's) is settled by sending, never cloned under a store
          // already writing from seq 0.
          await placeNew(this.localPath(file), (temp) =>
            fs.promises.writeFile(temp, ""),
          );
          return true;
        }
        if (this.#keptNow(file, stats)) {
          void this.#fetch(file);
          return false;
        }
        await placeNew(this.localPath(file), (temp) =>
          this.#inFolder(from, () =>
            fs.promises.copyFile(from, temp, fs.constants.COPYFILE_FICLONE),
          ),
        );
        return true;
      })().finally(() => this.#seeding.delete(file));
      this.#seeding.set(file, seeding);
    }
    return seeding;
  }

  /**
   * Another device's file (or a sync engine's copy of one of this device's):
   * its whole lines, as the folder has them. A file that no longer begins
   * with what the local copy has was rewritten by its device (a clear), and
   * the local copy follows it, shorter included.
   */
  async #takeInOther(file: string): Promise<"changed" | "later" | "same"> {
    const from = this.folderPath(file);
    const stats = await this.#folderStat(from);
    if (!stats) {
      return "same";
    }
    const to = this.localPath(file);
    const last = this.#takenIn.get(file);
    if (
      last?.size === stats.size &&
      last.mtimeMs === stats.mtimeMs &&
      (await exists(to))
    ) {
      return "same";
    }
    if (this.#keptNow(file, stats)) {
      void this.#fetch(file);
      return "later";
    }
    const mine = await readIfThere(to);
    let result: "changed" | "same" = "same";
    if (mine === undefined) {
      await placeNew(to, async (temp) => {
        await this.#inFolder(from, () =>
          fs.promises.copyFile(from, temp, fs.constants.COPYFILE_FICLONE),
        );
        const copied = await fs.promises.readFile(temp);
        await fs.promises.truncate(temp, wholeLength(copied));
      });
      result = "changed";
    } else {
      const theirs = wholeLines(await this.#folderRead(from));
      if (startsWith(theirs, mine)) {
        if (theirs.length > mine.length) {
          await fs.promises.appendFile(to, theirs.subarray(mine.length));
          result = "changed";
        }
      } else {
        await replaceFile(to, theirs);
        result = "changed";
      }
    }
    this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    return result;
  }

  async #sendWaiting(): Promise<void> {
    const files = [...this.#toSend];
    this.#toSend.clear();
    for (const file of files) {
      if (this.#closed) {
        return;
      }
      try {
        await this.#send(file);
      } catch (error) {
        this.#report(error);
      }
    }
  }

  /** Every file of this device's in the local copy, sent where the folder lacks some of it. */
  async #sendEveryOwn(): Promise<void> {
    for (const kind of this.#kinds) {
      const dir = path.join(this.localDevicesDir, this.device, kind.folder);
      for (const name of (await namesIn(dir)) ?? []) {
        const base = name.endsWith(CLEARED_SUFFIX)
          ? name.slice(0, -CLEARED_SUFFIX.length)
          : name;
        if (kind.covers(base) && kind.isOwn(base)) {
          this.#toSend.add(path.posix.join(this.device, kind.folder, base));
        }
      }
    }
    await this.#sendWaiting();
  }

  /** Brings the folder's copy of one of this device's files up to the local copy. */
  async #send(file: string): Promise<void> {
    const found = this.#kindOf(file);
    if (!found) {
      return;
    }
    const local = this.localPath(file);
    const to = this.folderPath(file);
    const cleared = await readIfThere(local + CLEARED_SUFFIX);
    const read = await readIfThere(local);
    const position = this.#positions.get(file);
    if (read === undefined && cleared === undefined) {
      // Nothing here: the local copy is seeded from the folder by taking in.
      return;
    }
    const mine = wholeLines(read ?? new Uint8Array());
    const stats = await this.#folderStat(to);
    const kept = stats !== undefined && this.#keptNow(file, stats);

    if (cleared !== undefined) {
      if (kept && !(position !== undefined && stats.size === position.size)) {
        void this.#fetch(file);
        return;
      }
      const theirs =
        stats && !kept ? wholeLines(await this.#folderRead(to)) : undefined;
      const missing = theirs ? linesMissing(theirs, [cleared, mine]) : [];
      if (missing.length > 0) {
        await fs.promises.mkdir(path.dirname(local), { recursive: true });
        await fs.promises.appendFile(local, Buffer.concat(missing));
        return this.#send(file);
      }
      if (read === undefined) {
        if (stats) {
          await this.#inFolder(to, () => fs.promises.rm(to, { force: true }));
        }
        this.#positions.delete(file);
      } else {
        await this.#inFolder(to, () => replaceFile(to, mine));
        this.#keep(file, mine);
      }
      await fs.promises.rm(local + CLEARED_SUFFIX, { force: true });
      return;
    }

    if (!stats) {
      if (mine.length > 0) {
        await this.#inFolder(to, () => replaceFile(to, mine));
      }
      this.#keep(file, mine);
      return;
    }
    const mineKeeps =
      position !== undefined &&
      mine.length >= position.size &&
      tailOf(mine.subarray(0, position.size)) === position.tail;
    if (mineKeeps && kept && stats.size === position.size) {
      // Holding what was sent, which the local copy carries on from: a
      // rename replaces it without downloading it, where an append would.
      if (mine.length > position.size) {
        await this.#inFolder(to, () => replaceFile(to, mine));
        this.#keep(file, mine);
      }
      return;
    }
    if (mineKeeps && !kept && stats.size >= position.size) {
      const sent = await this.#folderRange(
        to,
        Math.max(0, position.size - TAIL_BYTES),
        position.size,
      );
      const extra = await this.#folderRange(to, position.size, stats.size);
      if (
        tailHash(sent) === position.tail &&
        startsWith(mine.subarray(position.size), extra)
      ) {
        const rest = mine.subarray(position.size + extra.length);
        if (rest.length > 0) {
          await this.#inFolder(to, () => appendExactly(to, rest, stats.size));
        }
        this.#keep(file, mine);
        return;
      }
    }
    // No position, or the folder's copy moved on its own: compare the two whole.
    if (kept) {
      void this.#fetch(file);
      return;
    }
    const theirs = await this.#folderRead(to);
    if (startsWith(mine, theirs)) {
      if (mine.length > theirs.length) {
        await this.#inFolder(to, () =>
          appendExactly(to, mine.subarray(theirs.length), theirs.length),
        );
      }
      this.#keep(file, mine);
      return;
    }
    await this.#diverged(file, found.kind, found.name, mine, theirs);
  }

  /**
   * The folder's copy of this device's file is not what this device sent
   * and holds lines the local copy lacks: a downgrade that wrote in place,
   * a restore, a seed that missed lines. Its lines are kept, as the kind
   * says, and the folder's copy is then replaced by the local one, as
   * `openLog` starts a new log rather than merging two.
   */
  async #diverged(
    file: string,
    kind: CopiedKind,
    name: string,
    mine: Uint8Array,
    theirs: Uint8Array,
  ): Promise<void> {
    const whole = wholeLines(theirs);
    const missing = linesMissing(whole, [mine]);
    const local = this.localPath(file);
    if (missing.length > 0) {
      if (kind.diverged === "merge") {
        await fs.promises.appendFile(local, Buffer.concat(missing));
      } else {
        let at = this.#now();
        const asideOf = (when: number) =>
          path.posix.join(path.posix.dirname(file), asideName(name, when));
        while (await exists(this.localPath(asideOf(at)))) {
          at += 1;
        }
        const aside = asideOf(at);
        await placeNew(this.localPath(aside), (temp) =>
          fs.promises.writeFile(temp, whole),
        );
        const asideInFolder = this.folderPath(aside);
        await this.#inFolder(asideInFolder, () =>
          replaceFile(asideInFolder, whole),
        );
        this.#keep(aside, whole);
        this.#tell(new Set([aside]));
      }
    }
    const now = wholeLines((await readIfThere(local)) ?? new Uint8Array());
    const to = this.folderPath(file);
    await this.#inFolder(to, () => replaceFile(to, now));
    this.#keep(file, now);
  }

  #keep(file: string, sent: Uint8Array): void {
    this.#positions.set(file, { size: sent.length, tail: tailOf(sent) });
  }
}

/** An operation on the workspace folder that outlived its time, left to end on its own. */
class FolderHeldUpError extends Error {
  constructor(key: string) {
    super(`${key} in the workspace folder is held up`);
  }
}

const LATE = Symbol("late");

/** What `promise` answers within `waitMs`, or undefined past it. */
async function within<T>(
  promise: Promise<T>,
  waitMs: number,
): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), Math.max(0, waitMs));
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}
function tailOf(bytes: Uint8Array): string {
  return tailHash(bytes);
}

/** The bytes up to and including the last newline. */
function wholeLines(bytes: Uint8Array): Uint8Array {
  return bytes.subarray(0, wholeLength(bytes));
}

function wholeLength(bytes: Uint8Array): number {
  return bytes.lastIndexOf(NEWLINE) + 1;
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  return (
    bytes.length >= prefix.length &&
    Buffer.from(bytes.buffer, bytes.byteOffset, prefix.length).equals(prefix)
  );
}

/** The whole lines of `bytes` (newline included) that none of `others` has. */
function linesMissing(
  bytes: Uint8Array,
  others: readonly Uint8Array[],
): Buffer[] {
  const have = new Set<string>();
  for (const other of others) {
    for (const line of splitLines(other)) {
      have.add(line.toString("latin1"));
    }
  }
  const missing: Buffer[] = [];
  for (const line of splitLines(bytes)) {
    const key = line.toString("latin1");
    if (!have.has(key)) {
      have.add(key);
      missing.push(line);
    }
  }
  return missing;
}

function splitLines(bytes: Uint8Array): Buffer[] {
  const lines: Buffer[] = [];
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  let start = 0;
  for (;;) {
    const end = buffer.indexOf(NEWLINE, start);
    if (end === -1) {
      return lines;
    }
    if (end > start) {
      lines.push(buffer.subarray(start, end + 1));
    }
    start = end + 1;
  }
}

async function exists(file: string): Promise<boolean> {
  return (await statIfThere(file)) !== undefined;
}

async function statIfThere(file: string): Promise<fs.Stats | undefined> {
  try {
    return await fs.promises.stat(file);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

async function readIfThere(file: string): Promise<Buffer | undefined> {
  try {
    return await fs.promises.readFile(file);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

async function readRange(
  file: string,
  start: number,
  end: number,
): Promise<Buffer> {
  const handle = await fs.promises.open(file, "r");
  try {
    const bytes = Buffer.alloc(Math.max(0, end - start));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The names in `dir`: none when it is not there, `undefined` when it could not be listed. */
async function namesIn(dir: string): Promise<string[] | undefined> {
  try {
    return await fs.promises.readdir(dir);
  } catch (error) {
    return isMissing(error) ? [] : undefined;
  }
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

function tempBeside(file: string): string {
  return path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomBytes(4).toString("hex")}.tmp`,
  );
}

/**
 * Makes a file that is not there yet from what `fill` writes to a temporary
 * one, never over one that appeared meanwhile: a write here that got in
 * first is kept, and sending settles the two.
 */
async function placeNew(
  file: string,
  fill: (temp: string) => Promise<void>,
): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temp = tempBeside(file);
  try {
    await fill(temp);
    await fs.promises.link(temp, file).catch((error: unknown) => {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      ) {
        throw error;
      }
    });
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}

/** Replaces a file whole through a temporary file and a rename, which never downloads the one it replaces. */
async function replaceFile(file: string, bytes: Uint8Array): Promise<void> {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const temp = tempBeside(file);
  try {
    const handle = await fs.promises.open(temp, "w");
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.promises.rename(temp, file);
  } catch (error) {
    await fs.promises.rm(temp, { force: true });
    throw error;
  }
}

/** Appends to a file only while it is `size` long, as sending last saw it. */
async function appendExactly(
  file: string,
  bytes: Uint8Array,
  size: number,
): Promise<void> {
  const handle = await fs.promises.open(file, "a");
  try {
    const { size: now } = await handle.stat();
    if (now !== size) {
      throw new Error(`${file} changed while it was sent to`);
    }
    await handle.write(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
