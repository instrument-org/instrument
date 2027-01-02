import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ms from "ms";

import { cloneOrCopyFile } from "../clone-or-copy-file";
import { openOwnFileToRead } from "../own-file";
import { DEVICE_ID_PATTERN, type DeviceId } from "../records/device-id";
import { isFolderCopyName } from "../records/file-names";
import { highestSeqOn } from "../records/read-lines";
import { tailHash } from "../records/record-writer";
import {
  keptByNameOnly,
  nameBehindPlaceholder,
  placeholderFileSize,
  placeholderOf,
} from "../workspace-files";
import { type Removed } from "./copier-protocol";
import { FolderGate, FolderHeldUpError } from "./folder-gate";
import {
  rowsInMemory,
  type SentPosition,
  type SentPositions,
  type TakenInFiles,
} from "./sent-positions";
import { realClearTimeout, realSetTimeout } from "./real-timers";

/**
 * A local copy of a folder of a workspace's records, and the two jobs that
 * keep it and the workspace folder in step. Every reader and writer in the
 * app uses the local copy (`<machine folder>/records/devices/` laid out like
 * `.instrument/devices/`, `records/chats/` like `.instrument/chats/`); the
 * folder carries the files between computers. Files are grouped at the top
 * of each side by a {@link CopiedLayout}: by device, or by chat.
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
 *   once it is here. One that was here at the size and time it was taken in
 *   at, and is now by name only at the same ones, may have changed: iCloud
 *   Drive shows a file another device changed so until its new bytes are
 *   downloaded, which it can take a minute or more to do unasked. It shows
 *   one it evicted the same way, so such a file is asked for once
 *   (`#mayHaveChanged`).
 *
 * Both run one file operation at a time, in the background, so a read or
 * write the sync service holds up waits on one thread and never on a path a
 * person waits on. Each operation on the folder goes through a
 * {@link FolderGate}, which gives it a time limit and passes over its file
 * while it is past it. In the app the copy runs in a process of its own
 * (`copier-main.ts`), killed at quit; the next launch carries on from the
 * positions.
 */

/** One kind of file the copy keeps, in each group's folder or a folder under it. */
export interface CopiedKind {
  /** Names the kind between processes: a synced store's domain, `activity`, a kind of a chat's file. */
  id: string;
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
  /** The folder in a group's folder its files are in, `""` for the group's folder itself. */
  folder: string;
  /** Whether a name is one this device writes in a group it writes in, rather than a copy a sync engine made or another device's. */
  isOwn(name: string): boolean;
  /**
   * How a file of the kind changes: `lines` are appended to by their one
   * writer (the default); `whole` is rewritten whole by its one writer;
   * `once` is written once, by any device, and never changed, so whichever
   * side lacks it gets it.
   */
  mode?: "lines" | "once" | "whole";
  /**
   * Whether the device that writes a file of lines may also take lines out
   * of it, or remove it ({@link rewriteOwnFile}). No device does to any
   * other kind, so there a folder copy with less than the local one, or
   * none, is a sync service's or a person's doing, and is not followed.
   */
  losesLines?: boolean;
  /** Whether its files are also in folders under `folder`, each named by its path there. */
  nested?: boolean;
  /** Whether only this device's files are copied: sent, and never taken in from another device, for files only a phone reads. */
  ownOnly?: boolean;
  /**
   * Whether a system file in its folders (`.DS_Store`, a `._<name>` with
   * no `<name>` beside it) is one of its files, as anything a person sent
   * is; elsewhere they are left out ({@link isTemporaryOrSystemName}).
   */
  keepsSystemFiles?: boolean;
}

/** How a copy's files are grouped at the top of each side: a folder per device, or per chat. */
export interface CopiedLayout {
  /** Whether a name at the top of either side is a group the copy keeps. */
  isGroup(name: string): boolean;
  /** Whether this device writes in a group, where `isOwn` then picks its files. */
  writesIn(group: string): boolean;
  /** Where a group is in the local copy: under its name there by default. */
  localGroupDir?(group: string): string;
  /** Whether a group is left alone, on its way out of both sides. */
  passesOver?(group: string): boolean;
  /**
   * Whether a group is held: its files are taken in, and it is neither
   * placed, sent, nor taken out of the local copy where the folder no longer
   * lists it.
   */
  isHeld?(group: string): boolean;
  /**
   * Told the folder no longer lists some group, before any group's local copy
   * is moved aside or kept for it, so whatever makes `isHeld` say otherwise can be
   * read first.
   */
  goneFromFolder?(): Promise<void>;
  /**
   * Whether a group stays in the local copy whatever the folder lists of it:
   * every file the folder lacks is sent, other devices' included.
   */
  staysHere?(group: string): boolean;
  /**
   * Whether a group's folder in the local copy is made only by moving it
   * there whole (a chat placed from `arriving/`), so the copy never makes
   * one by writing into it: one gone meanwhile went to the Trash or aside.
   */
  placedWhole?: boolean;
  /**
   * Told once a look went through a group: whether some file of it is
   * still to come, and whether one is that is not written once (a blob or
   * an attachment, which may follow the group).
   */
  lookedAt?(
    group: string,
    behind: { any: boolean; records: boolean },
  ): Promise<void>;
  /** Every group on its way into the local copy, whose folder there is not made yet. */
  arriving?(): Promise<string[]>;
  /**
   * Whether another folder copied into the same local copy lists a group (a
   * split folder's other half), so one this folder doesn't list was not
   * removed.
   */
  isElsewhere?(group: string): Promise<boolean>;
  /**
   * Whether files written once are sent for a group; for every group by
   * default. Another device's are left out of a split folder's halves, which
   * would each fill up with all of the other's pictures.
   */
  sendsOnceIn?(group: string): Promise<boolean>;
  /**
   * Whether a group the folder no longer lists goes from the local copy
   * too, once some file of it was sent or taken in: a chat trashed on
   * another device. Not where the folder is missing, or lost most of its
   * groups at once (`unlistedDir`).
   */
  followsRemoval?: boolean;
  /**
   * Whether lines of one of this device's files that the folder was never
   * sent, given with the file's first line, keep a group the folder no
   * longer lists: the group is then sent again whole.
   */
  staysFor?(name: string, first: Uint8Array, unsent: Uint8Array): boolean;
}

/** A folder per device, this device's own the one it writes in: `.instrument/devices/`. */
function devicesLayout(device: DeviceId): CopiedLayout {
  return {
    isGroup: (name) => DEVICE_FOLDER.test(name),
    writesIn: (group) => group === device,
  };
}

/** What taking in found: whether some file could not be taken in yet, so may say more than the copy does. */
export interface TakenIn {
  behind: boolean;
}

/**
 * What a synced store and the activity log use of the devices folder's
 * local copy: a {@link RecordsCopy} in their own process (tests, scripts),
 * or, in the app, the copier's, through `CopierClient`.
 */
export interface DevicesCopy {
  readonly folderDir: string;
  readonly localDir: string;
  /** Whether the copy watches the workspace folder itself and says what it took in, so a store need not watch it. */
  readonly watchesFolder: boolean;
  /** Answers once every download asked for so far has ended or been set aside. */
  fetched(): Promise<void>;
  localPath(file: string): string;
  /** This device's file of a kind, by its path in the devices folder. */
  ownFile(kind: CopiedKind, name: string): string;
  /**
   * Answers once this device's file is in the local copy, as it is in the
   * folder, or once there is none in either; throws where it could not be
   * read within `waitMs`.
   */
  ownReady(file: string, waitMs: number): Promise<void>;
  /** Hears of files of the local copy that taking in or a set-aside changed; answers the stop. */
  subscribe(listener: (files: ReadonlySet<string>) => void): () => void;
  /** Takes into the local copy what the folder's files of `kinds` have that it lacks. */
  takeIn(kinds: readonly CopiedKind[]): Promise<TakenIn>;
  /** Takes in every file of this device's of a kind, answering whether all were within `waitMs`. */
  takeInOwn(kind: CopiedKind, waitMs: number): Promise<boolean>;
}

/** The end of a queue of work, one file operation at a time. */
export interface WorkQueue {
  tail: Promise<unknown>;
}

export interface RecordsCopyOptions {
  device: DeviceId;
  /** Downloads a file kept by name only; a read of it by default. */
  download?: (file: string) => Promise<void>;
  /**
   * Brings down the listing of a folder kept by name only, and of the
   * folders under it, but none of their files; a listing of it by default.
   */
  downloadListing?: (dir: string) => Promise<void>;
  /** How long a download may take before its place goes to the next. */
  downloadMs?: number;
  /** How many downloads of other devices' files run at once. */
  downloadsAtOnce?: number;
  /** How many downloads of this device's own files run at once, apart from other devices'. */
  ownDownloadsAtOnce?: number;
  /** How long any other operation on the folder may take before its file is passed over. */
  folderMs?: number;
  /** The folder in the workspace's `.instrument/` this copies: `devices`, `chats`. */
  folderDir: string;
  /** Whether `folderDir`, not there, may still arrive from another computer: it is never made while it may, and what would be sent waits. */
  folderMayArrive?: () => boolean;
  /** The gate every operation on the workspace folder goes through, shared by the copies of one process. */
  gate?: FolderGate;
  /** Whether a file's contents are only in the cloud (`keptByNameOnly`). */
  isKeptByNameOnly?: (file: string, stats: fs.Stats) => boolean;
  kinds: readonly CopiedKind[];
  /** How the files are grouped: by device unless named. */
  layout?: CopiedLayout;
  /** The local copy of `folderDir`, in `<machine folder>/records/`. */
  localDir: string;
  now?: () => number;
  /** Told of a failure, with the file it was of where there was one. */
  onError?: (error: unknown, file?: string) => void;
  /** Told of each write to the folder's copy of a file or, taking one in, to the local one. */
  onWrote?: (write: CopyWrite) => void;
  positions: SentPositions;
  /** The work queue, shared by the copies of two folders into one local copy, so no two of them write a file of it at once. */
  queue?: WorkQueue;
  /** How long a write here is gathered before it is sent. */
  sendDelayMs?: number;
  /** How long a file written once goes unchanged before it is sent, so one still being written is not sent in part. */
  steadyMs?: number;
  /** Each other file as last taken in; in memory by default. */
  takenIn?: TakenInFiles;
  /** When the newest version of a file taken in from another folder of the same local copy was written: an older one here is passed over. */
  takenInElsewhere?: (file: string) => number | undefined;
  /**
   * Where the local copy of a group the folder no longer lists is moved,
   * whole, until the group is back in the folder (put back from the Trash
   * where it was trashed); with none it goes.
   */
  removedDir?: string;
  /**
   * Where `removeGroup` keeps what only the folder had of a group it takes
   * out, until `putBackGroup` has put the group back.
   */
  trashedFromFolderDir?: string;
  /**
   * Where a note is kept, by the group's name, of each group the folder
   * stopped listing along with most of the others ({@link isMostOf}): the
   * folder's fault, so the group stays in the local copy until the folder
   * lists it again. With none, every group the folder stops listing goes.
   */
  unlistedDir?: string;
  /**
   * The workspace's own record in the workspace folder (`workspace.json`).
   * While it is not there the workspace folder is missing or emptied:
   * nothing it lacks was removed, and nothing is sent, so no folder of the
   * workspace's is made again in its place. With none given, the folder is
   * always taken to be there.
   */
  workspaceRecord?: string;
}

/**
 * Whether `gone` groups of `all` going at once is the folder losing them (a
 * sync service that emptied it, a new folder in its place) and not another
 * device deleting them: more than half, and three at least. Nothing says
 * which it is, and the two mistakes cost differently. A real clear-out read
 * as a fault leaves chats listed here to be deleted again; a fault read as a
 * clear-out takes most chats off the list. Below three it is always a
 * delete, or deleting the last chat or two elsewhere would never arrive.
 */
function isMostOf(gone: number, all: number): boolean {
  return gone >= 3 && gone > all / 2;
}

/**
 * How long after a group is moved aside the folder going missing says it was
 * already going then, a service taking it away a group at a time.
 */
export const GOING_MS = ms("10 minutes");

/** Whether the workspace's record is in the workspace folder, one the service keeps by name only included. */
async function hasWorkspaceRecord(record: string): Promise<boolean> {
  return (await exists(record)) || (await exists(placeholderOf(record)));
}

/** One write the copy made, for the log's account of what copying costs the disk. */
export interface CopyWrite {
  bytes: number;
  /** The kind of file (`CopiedKind.id`). */
  kind: string;
  /**
   * Lines added to its end, a file copied to the side that lacks it (each
   * try, one that then fails included), or the whole file written again:
   * over a folder copy the service had evicted, for a file rewritten whole,
   * after lines were cleared, over a copy that diverged, or taken in from
   * the folder. One macOS cloned counts, with no bytes.
   */
  why:
    | "added"
    | "cleared"
    | "copied"
    | "diverged"
    | "evicted"
    | "taken-in"
    | "whole";
}

const SEND_DELAY_MS = ms("500 milliseconds");
/**
 * The least time after a file is written whole over an evicted copy until it
 * may be again. A service short of space can evict it moments later, and a
 * chat under way adds lines every second, each of which would write and
 * upload the whole log.
 */
const EVICTED_REWRITE_MS = ms("1 minute");
/** How much of a file is written whole a minute, on average: a larger file waits longer, 17 minutes for 17 MB. */
const EVICTED_REWRITE_BYTES_A_MINUTE = 1_000_000;

/** How long a file of `size` waits between whole writes over an evicted copy. */
function evictedRewriteWait(size: number): number {
  return Math.max(
    EVICTED_REWRITE_MS,
    (size / EVICTED_REWRITE_BYTES_A_MINUTE) * ms("1 minute"),
  );
}
const STEADY_MS = ms("2 seconds");
/** How long a file just downloaded is read as here. */
const FETCHED_MS = ms("1 minute");
const FOLDER_MS = ms("5 seconds");
const DOWNLOAD_MS = ms("1 minute");
/** How many other devices' files download at once, by default. */
const DOWNLOADS_AT_ONCE = 2;
/**
 * How many of this device's own files download at once, by default: more
 * than other devices', since a store waits to open on them, and few enough
 * that reseeding a computer's thousands of evicted files starts no more
 * download processes than this.
 */
const OWN_DOWNLOADS_AT_ONCE = 8;
const TAIL_BYTES = 4096;
const NEWLINE = 0x0a;
const DEVICE_FOLDER = new RegExp(`^${DEVICE_ID_PATTERN}$`);
/** Beside a file of this device's rewritten here: the lines it had before, until the folder's copy is replaced. */
const CLEARED_SUFFIX = ".cleared";

/** The name a folder's copy of `name` is kept under when it moved on its own: read as a copy of `name` by every build. */
function asideName(name: string, at: number): string {
  return name.replace(/\.jsonl$/, `-aside-${at.toString(36)}.jsonl`);
}

/** Whether `name` is one this device's file of the kind was set aside under ({@link asideName}). */
function isOwnAside(kind: CopiedKind, name: string): boolean {
  const original = name.replace(/-aside-[0-9a-z]+\.jsonl$/, ".jsonl");
  return original !== name && kind.isOwn(original);
}

export class RecordsCopy implements DevicesCopy {
  readonly device: DeviceId;
  readonly watchesFolder = false;
  readonly folderDir: string;
  readonly localDir: string;
  #closed = false;
  readonly #download: (file: string) => Promise<void>;
  readonly #downloadListing: (dir: string) => Promise<void>;
  readonly #downloadMs: number;
  readonly #downloadsAtOnce: number;
  readonly #ownDownloadsAtOnce: number;
  /** How many downloads of this device's own files are taking a place. */
  #ownDownloading = 0;
  /** Downloads asked for and not ended or set aside, by path in the devices folder: a second ask joins the first. */
  readonly #downloads = new Map<string, Promise<void>>();
  /** How many downloads of other devices' files are taking a place. */
  #downloading = 0;
  /** Files whose download failed, until one goes through or a look finds their group whole. */
  readonly #notDownloaded = new Set<string>();
  /** When each file was last downloaded within `FETCHED_MS`, by path in the devices folder. */
  readonly #fetchedAt = new Map<string, number>();
  readonly #folderMs: number;
  readonly #gate: FolderGate;
  readonly #isKept: (file: string, stats: fs.Stats) => boolean;
  readonly #kinds: readonly CopiedKind[];
  readonly #layout: CopiedLayout;
  readonly #listeners = new Set<(files: ReadonlySet<string>) => void>();
  readonly #now: () => number;
  readonly #onError: (error: unknown, file?: string) => void;
  /** Files in the folder last found as an iCloud Drive placeholder (`placeholderOf`), by path there. */
  readonly #placeholders = new Set<string>();
  readonly #onWrote: (write: CopyWrite) => void;
  readonly #positions: SentPositions;
  /** When each file was last written whole over an evicted copy (`evictedRewriteWait`). */
  readonly #rewrittenAt = new Map<string, number>();
  /** Files with lines held back: until they may be written whole again, or the workspace folder, or their group in it, is back. */
  readonly #heldBack = new Set<string>();
  /** The work queue: one file operation at a time. */
  readonly #queue: WorkQueue;
  /** Work that goes ahead of the queue's: run before its next work, or between the files of a look under way. */
  readonly #first: (() => Promise<void>)[] = [];
  readonly #seeding = new Map<string, Promise<boolean>>();
  readonly #sendDelayMs: number;
  #sendTimer: NodeJS.Timeout | undefined;
  readonly #steadyMs: number;
  /** Files written once that were still changing, each sent again once it may have stopped. */
  readonly #steadyTimers = new Map<string, NodeJS.Timeout>();
  /** Downloads of other devices' files waiting for a place, each answered when it has one. */
  readonly #slotWaiters: (() => void)[] = [];
  /** Downloads of this device's own files waiting for a place. */
  readonly #ownSlotWaiters: (() => void)[] = [];
  /** Each other file as last taken in, by path in the devices folder. */
  readonly #takenIn: TakenInFiles;
  readonly #takenInElsewhere: (file: string) => number | undefined;
  /**
   * Other devices' files whose bytes were here in this run at the size and
   * time each was taken in at, and whether each was asked for since for
   * being by name only at them ({@link #mayHaveChanged}).
   */
  readonly #seenHere = rowsInMemory<{ asked: boolean }>();
  readonly #toSend = new Set<string>();
  readonly #stopGate: () => void;
  readonly #removedDir: string | undefined;
  readonly #trashedFromFolderDir: string | undefined;
  readonly #unlistedDir: string | undefined;
  readonly #folderMayArrive: () => boolean;
  readonly #workspaceRecord: string | undefined;
  /** Whether the workspace folder was missing when last looked for ({@link #workspaceIsThere}). */
  #folderMissing = false;
  /** Groups `putBackGroup` is sending, which send while their kept folder is still there. */
  readonly #puttingBack = new Set<string>();

  /**
   * Makes a folder of the local copy a file goes in. Where the layout
   * places groups whole, a group's own folder is never made here: a write
   * into one gone meanwhile (to the Trash, or aside) fails rather than
   * making it again with only that file in it.
   */
  readonly #makeLocalDir = async (dir: string): Promise<void> => {
    const [group = "", ...rest] = path
      .relative(this.localDir, dir)
      .split(path.sep);
    if (!this.#layout.placedWhole || !this.#layout.isGroup(group)) {
      await makeDirs(dir);
      return;
    }
    let made = path.join(this.localDir, group);
    if (!(await exists(made))) {
      throw new Error(`${group} is no longer in the local copy`);
    }
    for (const part of rest) {
      made = path.join(made, part);
      await fs.promises.mkdir(made).catch((error: unknown) => {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          )
        ) {
          throw error;
        }
      });
    }
  };

  /**
   * Makes a folder of the workspace folder a file is sent to. Where the
   * layout follows removals, a group's own folder there that is gone after
   * something of it was sent or taken in was removed by another device (a
   * chat trashed there), so it is not made again: that would bring the
   * group back with only this device's files in it. None is made while the
   * workspace folder is missing, or the copied folder may still arrive
   * (`folderMayArrive`). Runs inside the gate.
   */
  readonly #makeFolderDir = async (dir: string): Promise<void> => {
    if (
      this.#workspaceRecord !== undefined &&
      !(await hasWorkspaceRecord(this.#workspaceRecord))
    ) {
      throw new FolderHeldUpError(dir);
    }
    if (this.#folderMayArrive() && !(await exists(this.folderDir))) {
      throw new FolderHeldUpError(dir);
    }
    const [group = ""] = path.relative(this.folderDir, dir).split(path.sep);
    if (
      this.#layout.followsRemoval &&
      this.#layout.isGroup(group) &&
      !this.#puttingBack.has(group) &&
      !this.#layout.staysHere?.(group) &&
      (this.#positions.hasUnder(`${group}/`) ||
        this.#takenIn.hasUnder(`${group}/`)) &&
      !(await exists(path.join(this.folderDir, group))) &&
      (await exists(this.folderDir))
    ) {
      throw new GroupRemovedError(group);
    }
    await makeDirs(dir);
  };

  constructor(options: RecordsCopyOptions) {
    this.device = options.device;
    this.folderDir = options.folderDir;
    this.localDir = options.localDir;
    this.#download =
      options.download ??
      (async (file) => {
        await fs.promises.readFile(file);
      });
    this.#downloadListing =
      options.downloadListing ??
      (async (dir) => {
        await fs.promises.readdir(dir, { recursive: true });
      });
    this.#downloadMs = options.downloadMs ?? DOWNLOAD_MS;
    this.#downloadsAtOnce = options.downloadsAtOnce ?? DOWNLOADS_AT_ONCE;
    this.#ownDownloadsAtOnce =
      options.ownDownloadsAtOnce ?? OWN_DOWNLOADS_AT_ONCE;
    this.#folderMayArrive = options.folderMayArrive ?? (() => false);
    this.#folderMs = options.folderMs ?? FOLDER_MS;
    this.#gate = options.gate ?? new FolderGate();
    this.#isKept =
      options.isKeptByNameOnly ?? ((_file, stats) => keptByNameOnly(stats));
    this.#kinds = options.kinds;
    this.#layout = options.layout ?? devicesLayout(options.device);
    this.#now = options.now ?? Date.now;
    this.#onError = options.onError ?? (() => undefined);
    this.#onWrote = options.onWrote ?? (() => undefined);
    this.#positions = options.positions;
    this.#queue = options.queue ?? { tail: Promise.resolve() };
    this.#sendDelayMs = options.sendDelayMs ?? SEND_DELAY_MS;
    this.#steadyMs = options.steadyMs ?? STEADY_MS;
    this.#takenIn = options.takenIn ?? rowsInMemory();
    this.#takenInElsewhere = options.takenInElsewhere ?? (() => undefined);
    this.#removedDir = options.removedDir;
    this.#trashedFromFolderDir = options.trashedFromFolderDir;
    this.#unlistedDir = options.unlistedDir;
    this.#workspaceRecord = options.workspaceRecord;
    // Once an operation the folder held up ends, the folder is looked at again.
    this.#stopGate = this.#gate.onEnded(() => {
      if (!this.#closed) {
        void this.start();
      }
    });
  }

  /**
   * Takes in what the folder has and sends what it lacks, every file of
   * every kind, in the background: the first look a launch takes, which
   * seeds a local copy that has nothing yet and carries on sending from the
   * positions. Answers once both are done.
   */
  start(): Promise<void> {
    // The queue reports a failure of either.
    return this.takeIn(this.#kinds)
      .catch(() => undefined)
      .then(() => this.#enqueue(() => this.#sendEveryOwn()))
      .catch(() => undefined);
  }

  /** The path of a file in the local copy, from its path in the copied folder. */
  localPath(file: string): string {
    const [group = "", ...rest] = file.split("/");
    return path.join(
      this.#layout.localGroupDir?.(group) ?? path.join(this.localDir, group),
      ...rest,
    );
  }

  /** The path of a file in the workspace folder, from its path in the copied folder. */
  folderPath(file: string): string {
    return path.join(this.folderDir, file);
  }

  /** Whether the copy is shut out of the workspace folder: two of its operations are past their time. */
  get isHeldUp(): boolean {
    return this.#gate.isShut;
  }

  /** Whether the workspace folder was missing, or emptied of the workspace's record, when last looked for. */
  get isFolderMissing(): boolean {
    return this.#folderMissing;
  }

  /** The groups with a file being downloaded, or whose download failed and is asked for again at a later look. */
  get downloadingGroups(): Set<string> {
    return new Set(
      [...this.#downloads.keys(), ...this.#notDownloaded].map(
        (file) => file.split("/")[0] ?? "",
      ),
    );
  }

  /** How many of this device's files wait to be sent, and other files to be downloaded. */
  get waiting(): { downloads: number; toSend: number } {
    return {
      downloads: this.#downloads.size,
      toSend: new Set([...this.#toSend, ...this.#heldBack]).size,
    };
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
      if (await this.#seedOwnListed(file)) {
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
      this.#sendTimer = realSetTimeout(() => {
        this.#sendTimer = undefined;
        void this.#enqueue(() => this.#sendWaiting());
      }, this.#sendDelayMs);
      this.#sendTimer.unref();
    }
  }

  /**
   * Sends each file of this device's the local copy has more of than was
   * last sent, found by comparing the local copy with the positions alone,
   * without touching the folder: what a watch on the local copy missed, and
   * what a quit has just written. `atOnce` sends lines held back too
   * (`evictedRewriteWait`), since after a quit nothing would.
   */
  sendChanged({ atOnce = false } = {}): Promise<void> {
    // Ahead of the looks queued, so a quit's moment goes to sending.
    return this.#enqueueFirst(async () => {
      if (atOnce) {
        this.#rewrittenAt.clear();
      }
      // Each still held back is found again below.
      this.#heldBack.clear();
      await this.#listChangedOwn((await namesIn(this.localDir)) ?? []);
      await this.#sendWaiting();
    });
  }

  /** Takes in one group's files of every kind, as a look does; for a watch that names the group. */
  takeInGroup(group: string): Promise<TakenIn> {
    return this.#enqueue(() => this.#takeIn(this.#kinds, group));
  }

  /**
   * Takes in each group with a file whose download failed, as a look does:
   * one whose bytes are here now is read, and one still kept by name only
   * is asked for again. Nothing tells the copy when a download the service
   * finished late lands, so this is how it is taken in between looks.
   */
  async takeInNotDownloaded(): Promise<void> {
    const groups = new Set(
      [...this.#notDownloaded].map((file) => file.split("/")[0] ?? file),
    );
    for (const group of groups) {
      await this.#enqueue(() => this.#takeIn(this.#kinds, group));
    }
  }

  /** Sends every file of one group the folder lacks some of; for a watch on the local copy that names the group. */
  sendGroup(group: string): Promise<void> {
    return this.#enqueue(async () => {
      await this.#listOwn([group]);
      await this.#sendWaiting();
    });
  }

  /**
   * Takes a group out of the workspace folder and forgets what was sent
   * and taken in of it: a chat trashed here, whose local copy is already
   * gone. First every file of it the local copy is not known to have as
   * the folder has it (another device's lines written since the last look,
   * a blob never taken in, a version of this device's own file another
   * build wrote there) is copied into `trashedFromFolderDir`, so putting
   * the group back loses nothing; a file of this device's keeps its sent
   * position, which putting it back reads. So is everything else in the
   * group's folder but temporary files (a system file, a link, a file of no
   * kind), which putting it back moves into the local copy as it is. The
   * group's folder there is made even with nothing in it: it says the
   * group waits to be put back ({@link putBackGroup}). One kept by name only is downloaded, and the
   * group stays in the folder until a later call finds it here; answers
   * whether the group was taken out. Removing downloads only a file it
   * cannot tell it has. A group already taken out is left as it is, so a
   * second removal that read the same note keeps what putting it back reads.
   * While the workspace folder is missing the group waits to be taken out.
   */
  removeGroup(group: string): Promise<boolean> {
    return this.#enqueue(async () => {
      if ((await this.#workspaceIsThere()) === false) {
        return false;
      }
      const dir = this.folderPath(group);
      if (
        (await exists(path.join(this.#keptDir(), group))) &&
        !(await this.#inFolder(dir, () => exists(dir)))
      ) {
        return true;
      }
      const names = await this.#folderNames(dir, true, (name) =>
        this.#keepsSystemFile(group, name),
      );
      if (names === undefined) {
        return false;
      }
      let whole = true;
      const keptOwn = new Map<string, SentPosition>();
      for (const name of names) {
        const file = path.posix.join(group, name);
        const from = this.folderPath(file);
        const stats = await this.#folderStat(from);
        if (!stats?.isFile() || (await this.#hadHere(file, stats))) {
          continue;
        }
        if (this.#keptNow(file, stats)) {
          void this.#fetch(file);
          whole = false;
          continue;
        }
        await this.#cloneOver(from, path.join(this.#keptDir(), file), makeDirs);
        const position = this.#positions.get(file);
        if (position !== undefined) {
          keptOwn.set(file, position);
        }
      }
      whole &&= await this.#keepLeftovers(
        group,
        new Set(names),
        this.#keptDir(),
      );
      if (!whole) {
        return false;
      }
      await fs.promises.mkdir(path.join(this.#keptDir(), group), {
        recursive: true,
      });
      await this.#inFolder(dir, () =>
        fs.promises.rm(dir, { force: true, recursive: true }),
      );
      this.#forgetFiles(group);
      for (const [file, position] of keptOwn) {
        this.#positions.set(file, position);
      }
      this.#forgetNotDownloaded(group);
      await this.#forgetUnlisted(group);
      return true;
    });
  }

  /**
   * Takes a group out of the workspace folder for good, and forgets what was
   * sent and taken in of it: a chat being removed, which the layout passes
   * over (`passesOver`), so nothing of it is taken in or sent meanwhile. A
   * file with a line the local copy does not have answers `changed`, with
   * the group still there, since what the line says may keep it: another
   * device's is taken in by the next look, and what another build of this
   * device's wrote is set aside here now, which only sending does otherwise.
   * Anything else in the group's folder goes with it, unread, but for one
   * going to the Trash (`toTrash`): all the local copy lacks is put in it
   * first, for the Trash to have, or `later` where some of that is still to
   * download.
   */
  removeForGood(
    group: string,
    { toTrash }: { toTrash: boolean },
  ): Promise<Removed> {
    return this.#enqueue(async () => {
      if (this.#gate.isShut) {
        return "later";
      }
      const isThere = await this.#workspaceIsThere();
      const there = isThere ? await this.#folderHas(this.folderDir) : isThere;
      if (!there) {
        // Nothing to take it out of, unless it was there before.
        return there === false &&
          !this.#positions.hasUnder(`${group}/`) &&
          !this.#takenIn.hasUnder(`${group}/`) &&
          !(await this.#wasRemoved(group))
          ? "gone"
          : "later";
      }
      const dir = this.folderPath(group);
      const isListed = await this.#folderHas(dir);
      const names = isListed ? await this.#folderNames(dir, true) : [];
      if (isListed === undefined || names === undefined) {
        return "later";
      }
      for (const name of names) {
        const file = path.posix.join(group, name);
        const found = this.#kindOf(file);
        if (found === undefined || (found.kind.mode ?? "lines") !== "lines") {
          continue;
        }
        const stats = await this.#folderStat(this.folderPath(file));
        if (!stats?.isFile() || (await this.#hadHere(file, stats))) {
          continue;
        }
        if (this.#keptNow(file, stats)) {
          void this.#fetch(file);
          return "later";
        }
        // What was sent and taken in is forgotten with `workspace.db`.
        const mine = await readIfThere(this.localPath(file));
        const theirs = await this.#folderRead(this.folderPath(file));
        if (linesMissing(wholeLines(theirs), mine ? [mine] : []).length > 0) {
          if (mine && this.#isOwnFile(found.group, found.kind, found.name)) {
            await this.#diverged(
              file,
              found.kind,
              found.name,
              wholeLines(mine),
              theirs,
            );
          }
          return "changed";
        }
      }
      if (toTrash && isListed) {
        const local = path.join(this.localDir, group);
        const here = (await exists(local)) ? await entriesUnder(local) : [];
        const whole = await this.#keepLeftovers(
          group,
          new Set(here.map(({ name }) => name)),
          this.localDir,
        );
        if (!whole) {
          return "later";
        }
      }
      await this.#inFolder(dir, () =>
        fs.promises.rm(dir, { force: true, recursive: true }),
      );
      this.#forgetFiles(group);
      this.#forgetNotDownloaded(group);
      await this.#forgetUnlisted(group);
      return "gone";
    });
  }

  /** Whether the folder has a group, or could not be asked in time. */
  async mayHave(group: string): Promise<boolean> {
    return (await this.#folderHas(this.folderPath(group))) !== false;
  }

  /** When the version of a file last taken in from the folder was written. */
  takenInAt(file: string): number | undefined {
    return this.#takenIn.get(file)?.mtimeMs;
  }

  /** Whether the folder was sent every line of one of this device's files. */
  async isSent(file: string): Promise<boolean> {
    // A new file is empty until its first line, and a crash can leave half of one.
    const lines = wholeLength(
      (await readIfThere(this.localPath(file))) ?? new Uint8Array(),
    );
    return lines === (this.#positions.get(file)?.size ?? 0);
  }

  /**
   * Moves files of a group taken into the local copy after its local copy
   * went to the Trash here (`dir`: the group's folder in `arriving/`) in
   * with what {@link removeGroup} keeps, so Put Back brings them back with
   * the rest and nothing of them is deleted.
   */
  keepTakenInAfterTrash(group: string, dir: string): Promise<void> {
    return this.#enqueue(async () => {
      // A move into what removals keep that was cut short, still beside where it was going.
      await this.#mergeInterruptedMoves(this.#keptDir());
      const kept = path.join(this.#keptDir(), group);
      await makeDirs(path.dirname(kept));
      const moving = tempBeside(kept);
      try {
        await fs.promises.rename(dir, moving);
      } catch (error) {
        if (isMissing(error)) {
          return;
        }
        throw error;
      }
      await fs.promises.mkdir(kept, { recursive: true });
      await mergeFolder(moving, kept, (name) =>
        this.#kindOf(path.posix.join(group, name)),
      );
    });
  }

  /**
   * Copies into `keptDir` every entry of a group's folder in the workspace
   * folder that is not one of `listed` (a system file, a
   * link, a file of no kind), so removing the folder deletes nothing a
   * person put there; a link is copied as a link, and a temporary file is
   * left to go. Answers false where one is kept by name only, whose
   * download is asked for.
   */
  async #keepLeftovers(
    group: string,
    listed: ReadonlySet<string>,
    keptDir: string,
  ): Promise<boolean> {
    const dir = this.folderPath(group);
    const entries = await this.#inFolder(dir, () => entriesUnder(dir));
    let whole = true;
    for (const { link, name } of entries) {
      if (listed.has(name) || name.split("/").some(isTemporaryName)) {
        continue;
      }
      const file = path.posix.join(group, name);
      const from = this.folderPath(file);
      const to = path.join(keptDir, file);
      if (link) {
        const target = await this.#inFolder(from, () =>
          fs.promises.readlink(from),
        );
        await makeDirs(path.dirname(to));
        await fs.promises.rm(to, { force: true });
        await fs.promises.symlink(target, to);
        continue;
      }
      const stats = await this.#folderStat(from);
      if (!stats?.isFile()) {
        continue;
      }
      if (this.#keptNow(file, stats)) {
        void this.#fetch(file);
        whole = false;
        continue;
      }
      await this.#cloneOver(from, to, makeDirs);
    }
    return whole;
  }

  /**
   * A group `removeGroup` took out of the folder, back in the local copy
   * (put back from the Trash, by the app or by a person): what it kept of
   * the folder's files goes into the local copy, each file leaving
   * `trashedFromFolderDir` once it is in, and every file of the group goes
   * to the folder, other devices' included. Until then the group sends
   * nothing on its own. The group's folder in `trashedFromFolderDir` goes
   * once the workspace folder has every file of it, so a put back cut
   * short (the copier ended, the folder held up) carries on at the next
   * call. Does nothing until the group's local copy is back, while it is
   * going to the Trash again, or while the workspace folder is missing;
   * answers whether it is done. A group in the local copy with an empty
   * folder there is one the workspace folder never had, and is sent the same.
   */
  putBackGroup(group: string): Promise<boolean> {
    return this.#enqueue(async () => {
      const kept = path.join(this.#keptDir(), group);
      if (
        !(await exists(kept)) ||
        !(await exists(path.join(this.localDir, group))) ||
        this.#layout.passesOver?.(group) ||
        this.#layout.isHeld?.(group) ||
        (await this.#workspaceIsThere()) === false
      ) {
        return false;
      }
      this.#puttingBack.add(group);
      try {
        return await this.#putBack(group, kept);
      } finally {
        this.#puttingBack.delete(group);
      }
    });
  }

  /**
   * Brings a group the layout has just said stays (`staysHere`) back in
   * step: what was moved aside of it, and what was taken in while it was
   * held, go into the local copy, and every file of it the folder lacks is
   * sent. Answers whether the folder could be looked at to do so.
   */
  keepHere(group: string): Promise<boolean> {
    return this.#enqueue(async () => {
      if (
        !(await this.#workspaceIsThere()) ||
        !(await this.#folderHas(this.folderDir))
      ) {
        return false;
      }
      const there = await this.#folderHas(this.folderPath(group));
      if (there) {
        await this.#takeIn(this.#kinds, group);
      } else if (
        there === false &&
        !(await this.#layout.isElsewhere?.(group))
      ) {
        await this.#putBackRemoved(group);
        // Nothing more of it is to come from a folder that has none of it.
        await this.#layout.lookedAt?.(group, { any: false, records: false });
        await this.#sendLacking(group);
      }
      return there !== undefined;
    });
  }

  /** Sends every file of a group's local copy the folder lacks, other devices' included. */
  async #sendLacking(group: string): Promise<void> {
    await this.#forgetUnlisted(group);
    for (const name of (await filesUnder(this.localPath(group), (each) =>
      this.#keepsSystemFile(group, each),
    )) ?? []) {
      const file = path.posix.join(group, name);
      if (
        this.#kindOf(file) &&
        !(await this.#folderStat(this.folderPath(file)))
      ) {
        // The folder has none of it, whatever was sent or taken in before.
        this.#positions.delete(file);
        this.#takenIn.delete(file);
        this.#seenHere.delete(file);
      }
    }
    await this.#sendOthers(group);
    await this.#listOwn([group]);
    await this.#sendWaiting();
  }

  /**
   * Finishes a move into `removedDir` or `trashedFromFolderDir` that stopped
   * after its folder was renamed aside (`.<group>.<hex>.tmp`) and before
   * the merge. The next removal would otherwise take the source as already
   * gone and drop the only copy.
   */
  finishInterruptedMoves(): Promise<void> {
    return this.#enqueue(() => this.#mergeInterruptedMoves());
  }

  /** Puts back every group `removeGroup` took out whose local copy is back; see {@link putBackGroup}. */
  async putBackWaiting(): Promise<void> {
    for (const group of (await namesIn(this.#keptDir())) ?? []) {
      if (this.#layout.isGroup(group)) {
        // The queue reports a failure, and the next call tries again.
        await this.putBackGroup(group).catch(() => undefined);
      }
    }
  }

  async #putBack(group: string, kept: string): Promise<boolean> {
    const names =
      (await filesUnder(kept, (name) => this.#keepsSystemFile(group, name))) ??
      [];
    for (const name of names) {
      const file = path.posix.join(group, name);
      const found = this.#kindOf(file);
      if (
        found &&
        (found.kind.mode ?? "lines") !== "once" &&
        this.#isOwnFile(found.group, found.kind, found.name)
      ) {
        await this.#putBackOwnKept(
          file,
          found.kind,
          found.name,
          path.join(kept, name),
        );
      } else {
        await this.#putBackKept(file, path.join(kept, name));
      }
      await fs.promises.rm(path.join(kept, name), { force: true });
    }
    if (names.length > 0) {
      // The folder has none of the group: every file of it is sent anew.
      this.#forgetFiles(group);
    }
    await this.#sendLacking(group);
    if (!(await this.#inFolderWhole(group))) {
      return false;
    }
    // What `#keepLeftovers` kept, which sending leaves alone.
    await moveLeftovers(kept, this.localPath(group), this.#makeLocalDir);
    await fs.promises.rm(kept, { force: true, recursive: true });
    return true;
  }

  /** Whether the folder has every file of a group's local copy it is sent, an empty log aside. */
  async #inFolderWhole(group: string): Promise<boolean> {
    for (const name of (await filesUnder(this.localPath(group), (each) =>
      this.#keepsSystemFile(group, each),
    )) ?? []) {
      const file = path.posix.join(group, name);
      const found = this.#kindOf(file);
      if (
        !found ||
        (found.kind.ownOnly === true &&
          !this.#isOwnFile(found.group, found.kind, found.name)) ||
        (await statIfThere(this.localPath(file)))?.size === 0
      ) {
        continue;
      }
      if (!(await this.#folderStat(this.folderPath(file)))) {
        return false;
      }
    }
    return true;
  }

  /** Where `removeGroup` keeps what only the folder had of a group it took out. */
  #keptDir(): string {
    if (this.#trashedFromFolderDir === undefined) {
      throw new Error("This copy keeps nothing of a group it takes out");
    }
    return this.#trashedFromFolderDir;
  }

  /** Whether a group `removeGroup` took out waits to be put back, so sends nothing until it is. */
  async #waitsToBePutBack(group: string): Promise<boolean> {
    return (
      this.#trashedFromFolderDir !== undefined &&
      !this.#puttingBack.has(group) &&
      exists(path.join(this.#trashedFromFolderDir, group))
    );
  }

  /**
   * One file `removeGroup` kept, into the local copy: whole where the local
   * copy lacks it or it is rewritten whole, the lines the local copy lacks
   * of one appended to.
   */
  async #putBackKept(file: string, kept: string): Promise<void> {
    const kind = this.#kindOf(file)?.kind;
    await mergeFile(
      kept,
      path.join(this.localDir, file),
      kind?.mode ?? "lines",
      kind?.diverged,
    );
  }

  /**
   * A version of this device's own file `removeGroup` kept, the local copy
   * being back: a whole file is taken where the local copy is as it was
   * last sent and kept aside where it changed here too, and a log's lines
   * the local copy lacks go where a diverged log's go, as sending settles
   * one an older build wrote to (`#diverged`).
   */
  async #putBackOwnKept(
    file: string,
    kind: CopiedKind,
    name: string,
    kept: string,
  ): Promise<void> {
    const local = this.localPath(file);
    const theirs = await fs.promises.readFile(kept);
    const mine = await readIfThere(local);
    if (mine === undefined) {
      await placeNew(
        local,
        (temp) => fs.promises.writeFile(temp, theirs),
        this.#makeLocalDir,
      );
      this.#tell(new Set([file]));
      return;
    }
    if ((kind.mode ?? "lines") === "whole") {
      if (theirs.equals(mine)) {
        return;
      }
      const position = this.#positions.get(file);
      if (position !== undefined && wholeHash(mine) === position.tail) {
        await replaceFile(local, theirs, this.#makeLocalDir);
        this.#tell(new Set([file]));
      } else {
        await this.#keepAside(file, theirs);
      }
      return;
    }
    if (linesMissing(wholeLines(theirs), [mine]).length > 0) {
      await this.#diverged(file, kind, name, mine, theirs);
    }
  }

  /**
   * Puts in the folder each file of another device's in a group's local
   * copy that the folder lacks: a group put back after it was taken out.
   */
  async #sendOthers(group: string): Promise<void> {
    for (const name of (await filesUnder(
      path.join(this.localDir, group),
      (each) => this.#keepsSystemFile(group, each),
    )) ?? []) {
      const file = path.posix.join(group, name);
      const found = this.#kindOf(file);
      if (
        !found ||
        (found.kind.mode ?? "lines") === "once" ||
        this.#isOwnFile(found.group, found.kind, found.name)
      ) {
        continue;
      }
      const to = this.folderPath(file);
      if (await this.#folderStat(to)) {
        continue;
      }
      const bytes = await fs.promises.readFile(path.join(this.localDir, file));
      await this.#inFolder(to, () =>
        replaceFile(to, bytes, this.#makeFolderDir),
      );
      const stats = await this.#folderStat(to);
      if (stats) {
        this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
      }
    }
  }

  /**
   * Whether the local copy had a folder file as the folder has it now:
   * taken in at its size and time, or, for one of this device's, what was
   * last sent from here, by its size and the hash of its tail (a log) or
   * of the whole (a file rewritten whole). One of this device's kept by
   * name only reads as had at the size it was sent at, as sending reads it.
   */
  async #hadHere(file: string, stats: fs.Stats): Promise<boolean> {
    const found = this.#kindOf(file);
    if (!found) {
      return false;
    }
    const mode = found.kind.mode ?? "lines";
    if (mode === "once") {
      return (
        this.#positions.get(file) !== undefined ||
        this.#takenIn.get(file) !== undefined
      );
    }
    const last = this.#takenIn.get(file);
    if (last?.size === stats.size && last.mtimeMs === stats.mtimeMs) {
      return true;
    }
    if (!this.#isOwnFile(found.group, found.kind, found.name)) {
      return false;
    }
    if (mode === "lines") {
      return this.#folderAsSent(file);
    }
    const position = this.#positions.get(file);
    if (position === undefined) {
      return false;
    }
    if (this.#keptNow(file, stats)) {
      return last === undefined && stats.size === position.size;
    }
    return (
      wholeHash(await this.#folderRead(this.folderPath(file))) === position.tail
    );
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
      realClearTimeout(this.#sendTimer);
      this.#sendTimer = undefined;
      void this.#enqueue(() => this.#sendWaiting());
    }
    await within(this.#queue.tail, waitMs);
  }

  /**
   * Answers once everything this device wrote in the local copy is sent, and
   * nothing is waiting to be taken in or downloaded; for tests.
   */
  async settled(): Promise<void> {
    await this.sendChanged({ atOnce: true });
    for (;;) {
      // What a group put back in the local copy waits with no timer.
      if (this.#sendTimer !== undefined || this.#toSend.size > 0) {
        realClearTimeout(this.#sendTimer);
        this.#sendTimer = undefined;
        void this.#enqueue(() => this.#sendWaiting());
      }
      const queue = this.#queue.tail;
      await queue;
      await this.fetched();
      await Promise.allSettled(this.#seeding.values());
      if (
        queue === this.#queue.tail &&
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
    this.#stopGate();
    realClearTimeout(this.#sendTimer);
    this.#sendTimer = undefined;
    for (const timer of this.#steadyTimers.values()) {
      realClearTimeout(timer);
    }
    this.#steadyTimers.clear();
    this.#toSend.clear();
    this.#heldBack.clear();
    this.#listeners.clear();
    for (const waiter of [
      ...this.#slotWaiters.splice(0),
      ...this.#ownSlotWaiters.splice(0),
    ]) {
      waiter();
    }
  }

  /**
   * Merges each `.<group>.<hex>.tmp` directory in `only`, or in both
   * directories a removal moves into, into the group's own folder there.
   */
  async #mergeInterruptedMoves(only?: string): Promise<void> {
    const dirs =
      only === undefined
        ? [this.#trashedFromFolderDir, this.#removedDir]
        : [only];
    for (const parent of dirs) {
      if (parent === undefined) {
        continue;
      }
      let names: string[];
      try {
        names = await fs.promises.readdir(parent);
      } catch (error) {
        if (isMissing(error)) {
          continue;
        }
        throw error;
      }
      for (const name of names) {
        const group = nameOfTemporary(name);
        if (group === undefined) {
          continue;
        }
        const from = path.join(parent, name);
        if (
          !(await fs.promises.stat(from).catch(() => undefined))?.isDirectory()
        ) {
          continue;
        }
        const to = path.join(parent, group);
        await fs.promises.mkdir(to, { recursive: true });
        await mergeFolder(from, to, (each) =>
          this.#kindOf(path.posix.join(group, each)),
        );
      }
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.tail.then(async () => {
      await this.#runFirst();
      return work();
    });
    this.#queue.tail = run.catch((error: unknown) => {
      this.#report(error);
    });
    return run;
  }

  /** Queues work ahead of what is queued, and of the rest of a look under way. */
  #enqueueFirst(work: () => Promise<void>): Promise<void> {
    const done = new Promise<void>((resolve, reject) => {
      this.#first.push(() => work().then(resolve, reject));
    });
    // Run in turn where nothing is under way to run it sooner.
    void this.#enqueue(() => Promise.resolve());
    return done;
  }

  /** Runs the work queued ahead, from inside the queue's own turn. */
  async #runFirst(): Promise<void> {
    for (let work = this.#first.shift(); work; work = this.#first.shift()) {
      await work().catch((error: unknown) => {
        this.#report(error);
      });
    }
  }

  #report(error: unknown, file?: string): void {
    if (!(error instanceof FolderHeldUpError)) {
      this.#onError(error, file);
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

  /** Runs an operation on a path in the folder through the gate, for at most `waitMs`. */
  #inFolder<T>(
    key: string,
    operation: () => Promise<T>,
    waitMs = this.#folderMs,
  ): Promise<T> {
    return this.#gate.run(key, operation, waitMs);
  }

  /**
   * A file's stats in the folder, or its placeholder's where iCloud Drive
   * evicted it before macOS 14, which `#keptNow` then reads as kept. A
   * placeholder's own size and time say nothing of the file's, so it reads
   * at the size it gives for the file, and where that is the size the file
   * was sent or taken in at, as the file was then: unchanged, and never
   * downloaded for it. One whose size cannot be read is taken as unchanged.
   */
  #folderStat(file: string): Promise<fs.Stats | undefined> {
    return this.#inFolder(file, async () => {
      const stats = await statIfThere(file);
      const placeholder = stats ? undefined : placeholderOf(file);
      const placeholderStats = placeholder && (await statIfThere(placeholder));
      if (!placeholder || !placeholderStats) {
        this.#placeholders.delete(file);
        return stats;
      }
      this.#placeholders.add(file);
      const name = path
        .relative(this.folderDir, file)
        .split(path.sep)
        .join("/");
      const last = this.#takenIn.get(name);
      const lastSize = last?.size ?? this.#positions.get(name)?.size;
      const size =
        placeholderFileSize(
          (await readIfThere(placeholder)) ?? Buffer.alloc(0),
        ) ?? lastSize;
      if (size !== undefined) {
        // The stats are this read's own, so they are the file's to say.
        placeholderStats.size = size;
        if (size === lastSize && last !== undefined) {
          placeholderStats.mtimeMs = last.mtimeMs;
        }
      }
      return placeholderStats;
    });
  }

  #folderRead(file: string): Promise<Buffer> {
    return this.#inFolder(file, () => fs.promises.readFile(file));
  }

  #folderRange(file: string, start: number, end: number): Promise<Buffer> {
    return this.#inFolder(file, () => readRange(file, start, end));
  }

  /**
   * The names in a folder of the workspace's, with every file's path in the
   * folders under it where `nested`: `undefined` where it could not be
   * listed in time.
   */
  async #folderNames(
    dir: string,
    nested = false,
    keepsSystemFile?: (name: string) => boolean,
  ): Promise<string[] | undefined> {
    try {
      return await this.#inFolder(dir, () =>
        nested ? filesUnder(dir, keepsSystemFile) : namesIn(dir),
      );
    } catch (error) {
      if (isKeptError(error)) {
        this.#fetchListing(keptFolderOf(error, dir));
      }
      return undefined;
    }
  }

  /**
   * Brings down the listing of a folder in a group that the service keeps by
   * name only, then takes the group in. A folder another device makes
   * arrives so, and listing it fails until something asks for it. One still
   * kept a moment after it was brought down is left to the next recheck.
   */
  #fetchListing(dir: string): void {
    const folder = path.relative(this.folderDir, dir).split(path.sep).join("/");
    const group = folder.split("/")[0];
    if (!group || group === ".." || this.#downloads.has(folder)) {
      return;
    }
    const fetchedAt = this.#fetchedAt.get(folder);
    if (fetchedAt !== undefined && Date.now() - fetchedAt < FETCHED_MS) {
      this.#notDownloaded.add(folder);
      return;
    }
    void this.#fetch(folder, { group });
  }

  /**
   * Whether a file in the folder is kept by name only, so not to be read
   * here: one downloaded a moment ago reads as here, whatever its stats
   * say, so a service slow to show it is not downloaded over and over.
   */
  #keptNow(file: string, stats: fs.Stats): boolean {
    if (this.#placeholders.has(this.folderPath(file))) {
      return true;
    }
    const fetchedAt = this.#fetchedAt.get(file);
    if (fetchedAt !== undefined && Date.now() - fetchedAt < FETCHED_MS) {
      return false;
    }
    return this.#isKept(this.folderPath(file), stats);
  }

  /**
   * Whether another device's file, at the size and time it was taken in at,
   * may have a version the service has not brought: its bytes were here at
   * them in this run and are not now. Asks for it, once at each size and
   * time, since one the service evicted reads the same and would be
   * downloaded each time it was evicted. One not seen here in this run was
   * most likely evicted before it, and is left. Told by the file itself and
   * not by `#keptNow`: one downloaded a moment ago can have changed again.
   * A placeholder gives the size the file has now, so one at the size it was
   * taken in at is only evicted. Deleting reads none of this (`#hadHere`).
   */
  #mayHaveChanged(file: string, stats: fs.Stats): boolean {
    const from = this.folderPath(file);
    if (this.#placeholders.has(from)) {
      return false;
    }
    const seen = this.#seenHere.get(file);
    if (!this.#isKept(from, stats)) {
      if (!seen) {
        this.#seenHere.set(file, { asked: false });
      }
      return false;
    }
    if (seen?.asked === false) {
      this.#seenHere.set(file, { asked: true });
      void this.#fetch(file);
    }
    return this.#downloads.has(file);
  }

  /** Forgets what was sent and taken in of a group. */
  #forgetFiles(group: string): void {
    this.#positions.deleteUnder(`${group}/`);
    this.#takenIn.deleteUnder(`${group}/`);
    this.#seenHere.deleteUnder(`${group}/`);
  }

  /** A file's kind, its name as the kind names it, and its group, from its path in the copied folder. */
  #kindOf(
    file: string,
  ): { group: string; kind: CopiedKind; name: string } | undefined {
    const [group = "", ...parts] = file.split("/");
    const rest = [
      ...(parts.length > 1 ? [this.#folderBehind(parts[0] ?? "")] : []),
      ...parts.slice(parts.length > 1 ? 1 : 0),
    ];
    const name = rest.at(-1) ?? "";
    const folder = rest.slice(0, -1).join("/");
    for (const kind of this.#kinds) {
      if (kind.nested && kind.folder !== "") {
        const under = rest.join("/");
        const prefix = `${kind.folder}/`;
        if (
          under.startsWith(prefix) &&
          kind.covers(under.slice(prefix.length))
        ) {
          return { group, kind, name: under.slice(prefix.length) };
        }
      } else if (kind.folder === folder && kind.covers(name)) {
        return { group, kind, name };
      }
    }
    return undefined;
  }

  /** The folder of a group a sync service's second one of its name stands for (`blobs` for `blobs (1)`), or the name as it is. */
  #folderBehind(name: string): string {
    if (!/[ (]/.test(name)) {
      return name;
    }
    return (
      this.#kinds.find(
        ({ folder }) => folder !== "" && isFolderCopyName(name, folder),
      )?.folder ?? name
    );
  }

  #forgetNotDownloaded(group: string): void {
    for (const file of this.#notDownloaded) {
      if (file === group || file.startsWith(`${group}/`)) {
        this.#notDownloaded.delete(file);
      }
    }
  }

  /** Whether a system file at `name` in a group's folder is one of a kind's that keeps them. */
  #keepsSystemFile(group: string, name: string): boolean {
    return (
      this.#kindOf(path.posix.join(group, name))?.kind.keepsSystemFiles === true
    );
  }

  /** Whether a file is one of this device's own, which only sending writes in the folder. */
  #isOwnFile(group: string, kind: CopiedKind, name: string): boolean {
    return this.#layout.writesIn(group) && kind.isOwn(name);
  }

  /**
   * Downloads a file kept by name only, then takes it in. A file asked for
   * again while its download is under way joins it. Each download takes one
   * of a few places for at most the download time: other devices' files
   * and this device's take places apart, so a store waiting to open on its
   * own file never waits behind other devices'.
   */
  #fetch(file: string, folder?: KeptFolder): Promise<void> {
    let download = this.#downloads.get(file);
    if (!download) {
      download = this.#downloadInTurn(file, folder).finally(() => {
        this.#downloads.delete(file);
      });
      this.#downloads.set(file, download);
    }
    return download;
  }

  async #downloadInTurn(file: string, folder?: KeptFolder): Promise<void> {
    const found = this.#kindOf(file);
    const own =
      found !== undefined &&
      (found.kind.mode ?? "lines") !== "once" &&
      this.#isOwnFile(found.group, found.kind, found.name);
    const waiters = own ? this.#ownSlotWaiters : this.#slotWaiters;
    while (
      (own
        ? this.#ownDownloading >= this.#ownDownloadsAtOnce
        : this.#downloading >= this.#downloadsAtOnce) &&
      !this.#closed
    ) {
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
    if (own) {
      this.#ownDownloading += 1;
    } else {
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
          await (folder ? this.#downloadListing(from) : this.#download(from));
          const now = Date.now();
          // Only a download within FETCHED_MS says anything.
          for (const [each, at] of this.#fetchedAt) {
            if (now - at >= FETCHED_MS) {
              this.#fetchedAt.delete(each);
            }
          }
          this.#fetchedAt.set(file, now);
          this.#notDownloaded.delete(file);
        },
        this.#downloadMs,
      );
    } catch (error) {
      this.#notDownloaded.add(file);
      this.#report(error, file);
      return;
    } finally {
      if (own) {
        this.#ownDownloading -= 1;
      } else {
        this.#downloading -= 1;
      }
      waiters.shift()?.();
    }
    const group = folder?.group ?? found?.group;
    if (group !== undefined) {
      // The whole group, so a group that waited on this file is placed once
      // it is the last.
      // The queue reports a failure.
      void this.#enqueue(() => this.#takeIn(this.#kinds, group)).catch(
        () => undefined,
      );
    }
    if (own) {
      this.wrote(file);
    }
  }

  async #takeIn(
    kinds: readonly CopiedKind[],
    onlyGroup?: string,
  ): Promise<TakenIn> {
    if (this.#closed) {
      return { behind: false };
    }
    let behind = false;
    const changed = new Set<string>();
    if (onlyGroup !== undefined && this.#layout.followsRemoval) {
      // A watch names a group the folder just dropped as readily as one
      // that changed: read as gone, never as a group with no files.
      const there = await this.#folderHas(this.folderPath(onlyGroup));
      if (there !== true) {
        if (there === false) {
          await this.#followRemovals();
        }
        return { behind: there === undefined };
      }
      await this.#forgetUnlisted(onlyGroup);
    }
    const listed = onlyGroup
      ? [onlyGroup]
      : await this.#folderNames(this.folderDir);
    behind ||= listed === undefined;
    const groups = (listed ?? []).filter((name) => this.#layout.isGroup(name));
    if (
      !onlyGroup &&
      listed !== undefined &&
      this.#layout.followsRemoval === true
    ) {
      await this.#followRemovals(groups);
    }
    for (const group of groups) {
      await this.#runFirst();
      if (this.#layout.passesOver?.(group)) {
        continue;
      }
      await this.#putBackRemoved(group);
      let groupBehind = false;
      let recordsBehind = false;
      const folderCopies = new Set<string>();
      for (const kind of kinds) {
        const once = (kind.mode ?? "lines") === "once";
        if (this.#layout.passesOver?.(group)) {
          // Going to the Trash since the look began: left for it, unplaced.
          groupBehind = true;
          recordsBehind = true;
          break;
        }
        const names = await this.#folderNames(
          path.join(this.folderDir, group, kind.folder),
          kind.nested,
          () => kind.keepsSystemFiles === true,
        );
        if (names === undefined) {
          groupBehind = true;
          recordsBehind ||= !once;
          if (this.#downloads.has(group)) {
            // The group's own folder is on its way: nothing in it can be
            // listed until then.
            recordsBehind = true;
            break;
          }
          continue;
        }
        for (const name of names) {
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by close() while a file was taken in
          if (this.#closed) {
            return { behind: behind || groupBehind };
          }
          if (!kind.covers(name)) {
            continue;
          }
          await this.#runFirst();
          if (this.#layout.passesOver?.(group)) {
            groupBehind = true;
            recordsBehind = true;
            break;
          }
          const file = path.posix.join(group, kind.folder, name);
          try {
            const result = await this.#takeInFile(file, group, kind, name);
            groupBehind ||= result === "later";
            recordsBehind ||= !once && result === "later";
            if (result === "changed") {
              changed.add(file);
            }
          } catch (error) {
            groupBehind = true;
            recordsBehind ||= !once;
            if (isKeptError(error)) {
              // Evicted between its stat and its read.
              void this.#fetch(file);
            } else if (!this.#layout.passesOver?.(group)) {
              // One going to the Trash meanwhile is no failure.
              this.#report(error, file);
            }
          }
        }
        if (kind.losesLines) {
          for (const file of await this.#goneFrom(group, kind, names)) {
            changed.add(file);
          }
        }
        if (kind.folder === "") {
          for (const name of names) {
            if (this.#folderBehind(name) !== name) {
              folderCopies.add(name);
            }
          }
        }
      }
      for (const folder of folderCopies) {
        const from = await this.#takeInFolderCopy(group, folder, kinds);
        groupBehind ||= from.behind;
        for (const file of from.changed) {
          changed.add(file);
        }
      }
      behind ||= groupBehind;
      if (!groupBehind) {
        this.#forgetNotDownloaded(group);
      }
      await this.#layout.lookedAt?.(group, {
        any: groupBehind,
        records: recordsBehind,
      });
      if (this.#layout.staysHere?.(group)) {
        await this.#sendLacking(group);
      }
    }
    this.#tell(changed);
    return { behind };
  }

  /**
   * Takes in what a sync service's second folder of a name in a group has
   * (`blobs (1)/`, made as two computers each made `blobs/`) that the local
   * copy lacks, or an older version of. It is only read: which of the two
   * folders the other computers have under the plain name is not known here.
   */
  async #takeInFolderCopy(
    group: string,
    folder: string,
    kinds: readonly CopiedKind[],
  ): Promise<{ behind: boolean; changed: string[] }> {
    const changed: string[] = [];
    let behind = false;
    for (const kind of kinds) {
      const mode = kind.mode ?? "lines";
      if (kind.folder !== this.#folderBehind(folder) || mode === "lines") {
        continue;
      }
      const names = await this.#folderNames(
        path.join(this.folderDir, group, folder),
        kind.nested,
        () => kind.keepsSystemFiles === true,
      );
      behind ||= names === undefined;
      for (const name of names ?? []) {
        if (
          this.#closed ||
          this.#layout.passesOver?.(group) ||
          !kind.covers(name) ||
          this.#isOwnFile(group, kind, name)
        ) {
          continue;
        }
        await this.#runFirst();
        const from = path.posix.join(group, folder, name);
        const file = path.posix.join(group, kind.folder, name);
        try {
          const result = await this.#takeInCopied(from, file, mode);
          behind ||= result === "later";
          if (result === "changed") {
            changed.push(file);
          }
        } catch (error) {
          behind = true;
          if (isKeptError(error)) {
            void this.#fetch(from);
          } else {
            this.#report(error, from);
          }
        }
      }
    }
    return { behind, changed };
  }

  /** One file of {@link #takeInFolderCopy}: `from` there, `file` in the local copy. */
  async #takeInCopied(
    from: string,
    file: string,
    mode: "once" | "whole",
  ): Promise<"changed" | "later" | "same"> {
    const stats = await this.#folderStat(this.folderPath(from));
    if (!stats?.isFile()) {
      return "same";
    }
    const taken = { mtimeMs: stats.mtimeMs, size: stats.size };
    const isHere = await exists(this.localPath(file));
    const last = this.#takenIn.get(from);
    const newest = Math.max(
      this.#takenIn.get(file)?.mtimeMs ?? -Infinity,
      this.#takenInElsewhere(file) ?? -Infinity,
      last?.mtimeMs ?? -Infinity,
    );
    if (isHere && (mode === "once" || stats.mtimeMs <= newest)) {
      this.#takenIn.set(from, taken);
      return "same";
    }
    if (this.#keptNow(from, stats)) {
      void this.#fetch(from);
      return "later";
    }
    if (isHere) {
      const how = await this.#cloneOver(
        this.folderPath(from),
        this.localPath(file),
      );
      this.#wroteFile(file, "taken-in", how === "cloned" ? 0 : stats.size);
    } else {
      await this.#placeFromFolder(
        file,
        stats.size,
        undefined,
        this.folderPath(from),
      );
    }
    this.#takenIn.set(from, taken);
    return "changed";
  }

  /**
   * Whether a folder of the workspace's is there: undefined where it could
   * not be told in time.
   */
  async #folderHas(dir: string): Promise<boolean | undefined> {
    try {
      return await this.#inFolder(
        dir,
        async () => (await statIfThere(dir))?.isDirectory() ?? false,
      );
    } catch {
      return undefined;
    }
  }

  /**
   * Whether the workspace folder is there, by the workspace's record in it:
   * undefined where it could not be told in time. Asked after a listing, so
   * a folder that went as it was listed is not read as one with less in it.
   */
  async #workspaceIsThere(): Promise<boolean | undefined> {
    const record = this.#workspaceRecord;
    if (record === undefined) {
      return true;
    }
    try {
      const there = await this.#inFolder(record, () =>
        hasWorkspaceRecord(record),
      );
      this.#folderMissing = !there;
      return there;
    } catch {
      return undefined;
    }
  }

  /**
   * Moves out of the local copy each group the folder no longer lists that
   * was sent or taken in before or is still arriving: another device removed
   * it. Not where the folder is missing or lost most of its groups at once,
   * which is a fault of the folder: those stay, noted in `unlistedDir`, so
   * groups added since never make them few enough to read as removed.
   */
  async #followRemovals(inFolder?: readonly string[]): Promise<void> {
    const names = inFolder ?? (await this.#folderNames(this.folderDir));
    const isThere = await this.#workspaceIsThere();
    if (isThere === false) {
      await this.#putBackLatelyRemoved();
    }
    // The groups' own folder missing (a sync service that has not made it
    // yet) says nothing of what was removed either.
    if (
      !isThere ||
      names === undefined ||
      !(await this.#folderHas(this.folderDir))
    ) {
      return;
    }
    const listed = new Set(names.filter((name) => this.#layout.isGroup(name)));
    for (const file of this.#notDownloaded) {
      if (!listed.has(file.split("/")[0] ?? "")) {
        this.#notDownloaded.delete(file);
      }
    }
    const unlisted = new Set(
      this.#unlistedDir && (await namesIn(this.#unlistedDir)),
    );
    for (const group of unlisted) {
      if (listed.has(group) || !(await exists(this.localPath(group)))) {
        await this.#forgetUnlisted(group);
        unlisted.delete(group);
      }
    }
    const arriving = new Set(await this.#layout.arriving?.());
    /** The groups the folder is known to have had, and those of them it no longer lists. */
    let known = 0;
    let gone: string[] = [];
    for (const group of new Set([
      ...((await namesIn(this.localDir)) ?? []),
      ...arriving,
    ])) {
      if (listed.has(group)) {
        known += 1;
        continue;
      }
      if (
        unlisted.has(group) ||
        !(await exists(this.localPath(group))) ||
        // Taken out here, and back from the Trash: sent again, not followed.
        (this.#trashedFromFolderDir !== undefined &&
          (await exists(path.join(this.#trashedFromFolderDir, group)))) ||
        !this.#layout.isGroup(group) ||
        this.#layout.passesOver?.(group) ||
        this.#layout.isHeld?.(group)
      ) {
        continue;
      }
      if (this.#layout.staysHere?.(group)) {
        await this.#sendLacking(group);
        continue;
      }
      if (await this.#layout.isElsewhere?.(group)) {
        continue;
      }
      const prefix = `${group}/`;
      if (
        arriving.has(group) ||
        this.#positions.hasUnder(prefix) ||
        this.#takenIn.hasUnder(prefix) ||
        (await this.#wasRemoved(group))
      ) {
        known += 1;
        gone.push(group);
      }
    }
    if (gone.length > 0 && this.#layout.goneFromFolder) {
      await this.#layout.goneFromFolder();
      const unexplained: string[] = [];
      for (const group of gone) {
        if (
          !this.#layout.isHeld?.(group) &&
          (await this.#folderHas(this.folderPath(group))) === false
        ) {
          unexplained.push(group);
        }
      }
      // Asked again, since the folder can have gone or come back meanwhile.
      if ((await this.#workspaceIsThere()) !== true) {
        return;
      }
      known -= gone.length - unexplained.length;
      gone = unexplained;
    }
    if (this.#unlistedDir !== undefined && isMostOf(gone.length, known)) {
      await this.#noteUnlisted(gone);
      this.#onError(
        new Error(
          `The workspace folder no longer lists ${gone.length} of ${known} chats, which stay on this computer`,
        ),
      );
      await this.#putBackLatelyRemoved();
      return;
    }
    for (const group of gone) {
      if (await this.#staysForUnsent(group)) {
        await this.#putBackRemoved(group);
        await this.#sendLacking(group);
      } else {
        await this.#moveAside(group);
      }
    }
  }

  /** Whether a group in the local copy has a line this device never sent that keeps it (`staysFor`). */
  async #staysForUnsent(group: string): Promise<boolean> {
    if (!this.#layout.staysFor) {
      return false;
    }
    for (const name of (await filesUnder(path.join(this.localDir, group))) ??
      []) {
      const file = path.posix.join(group, name);
      const found = this.#kindOf(file);
      if (
        !found ||
        (found.kind.mode ?? "lines") !== "lines" ||
        !this.#isOwnFile(found.group, found.kind, found.name)
      ) {
        continue;
      }
      const mine = await readIfThere(path.join(this.localDir, file));
      if (mine === undefined) {
        continue;
      }
      const lines = wholeLines(mine);
      const unsent = lines.subarray(this.#positions.get(file)?.size ?? 0);
      const first = lines.subarray(0, lines.indexOf(NEWLINE) + 1);
      if (
        unsent.length > 0 &&
        this.#layout.staysFor(found.name, first, unsent)
      ) {
        return true;
      }
    }
    return false;
  }

  /** Whether the folder stopped listing a group along with most of the others, and has not listed it since. */
  async #isUnlisted(group: string): Promise<boolean> {
    return (
      this.#unlistedDir !== undefined &&
      exists(path.join(this.#unlistedDir, group))
    );
  }

  async #noteUnlisted(groups: readonly string[]): Promise<void> {
    if (this.#unlistedDir !== undefined) {
      await makeDirs(this.#unlistedDir);
      for (const group of groups) {
        await fs.promises.writeFile(path.join(this.#unlistedDir, group), "");
      }
    }
  }

  async #forgetUnlisted(group: string): Promise<void> {
    if (this.#unlistedDir !== undefined) {
      await fs.promises.rm(path.join(this.#unlistedDir, group), {
        force: true,
      });
    }
  }

  /**
   * Brings back what was moved aside in the last `GOING_MS`, now that the
   * folder is found missing or emptied: it was going then, a group at a
   * time. Three at least, as in {@link isMostOf}, since one or two are more
   * likely another device's deletes that came just before.
   */
  async #putBackLatelyRemoved(): Promise<void> {
    if (this.#removedDir === undefined || this.#unlistedDir === undefined) {
      return;
    }
    const lately: string[] = [];
    for (const group of (await namesIn(this.#removedDir)) ?? []) {
      const moved = await statIfThere(path.join(this.#removedDir, group));
      if (
        moved &&
        this.#layout.isGroup(group) &&
        !this.#layout.passesOver?.(group) &&
        !this.#layout.isHeld?.(group) &&
        this.#now() - moved.mtimeMs < GOING_MS
      ) {
        lately.push(group);
      }
    }
    if (lately.length < 3) {
      return;
    }
    await this.#noteUnlisted(lately);
    for (const group of lately) {
      await this.#putBackRemoved(group);
      await this.#layout.lookedAt?.(group, { any: false, records: false });
    }
  }

  /** Whether a group's local copy was moved aside once the folder no longer listed it, and is not back. */
  async #wasRemoved(group: string): Promise<boolean> {
    return (
      this.#removedDir !== undefined &&
      exists(path.join(this.#removedDir, group))
    );
  }

  /**
   * Moves a group's local copy, whole, into `removedDir`, and forgets what
   * was sent and taken in of it, since the folder has none of it now.
   * Nothing is deleted: a write here landing as it moves lands in a file
   * that moved with it, and one that made the group's folder again
   * afterwards (a writer that had not heard yet) is merged into what moved
   * by the next look, never sent ({@link #send}).
   */
  async #moveAside(group: string): Promise<void> {
    const from = this.localPath(group);
    if (this.#removedDir === undefined) {
      await fs.promises.rm(from, { force: true, recursive: true });
    } else {
      const to = path.join(this.#removedDir, group);
      if (await exists(to)) {
        // Renamed out of the local copy first, so a write by path landing
        // as it merges makes the group's folder again, for the next look
        // to merge, rather than going into a file the merge then removes.
        const merging = tempBeside(to);
        await fs.promises.rename(from, merging);
        await mergeFolder(merging, to, (name) =>
          this.#kindOf(path.posix.join(group, name)),
        );
      } else {
        await fs.promises.mkdir(this.#removedDir, { recursive: true });
        await fs.promises.rename(from, to);
        // When it moved, for how long it is kept.
        const now = new Date(this.#now());
        await fs.promises.utimes(to, now, now);
      }
    }
    this.#forgetFiles(group);
  }

  /**
   * Puts back what `#moveAside` moved of a group the folder lists again:
   * into the local copy whole where it has none of the group, file by file
   * where it has some (taken in since), to be sent with it. Tells of each
   * file, this device's own too: the app may have read the group without.
   */
  async #putBackRemoved(group: string): Promise<void> {
    if (this.#removedDir === undefined) {
      return;
    }
    await this.#mergeInterruptedMoves(this.#removedDir);
    const moved = path.join(this.#removedDir, group);
    if (!(await exists(moved))) {
      return;
    }
    const back = (await filesUnder(moved)) ?? [];
    const to = this.localPath(group);
    if (await exists(to)) {
      await mergeFolder(moved, to, (name) =>
        this.#kindOf(path.posix.join(group, name)),
      );
    } else {
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.rename(moved, to);
    }
    await this.#listOwn([group]);
    this.#tell(new Set(back.map((name) => path.posix.join(group, name))));
  }

  /** Takes in one file the folder lists, as its kind and owner say. */
  #takeInFile(
    file: string,
    group: string,
    kind: CopiedKind,
    name: string,
  ): Promise<"changed" | "later" | "same"> {
    const mode = kind.mode ?? "lines";
    if (mode === "once") {
      return this.#takeInOnce(file);
    }
    const own = this.#isOwnFile(group, kind, name);
    if (kind.ownOnly && !own) {
      return Promise.resolve("same");
    }
    if (mode === "whole") {
      return own ? this.#takeInOwnWhole(file) : this.#takeInWhole(file);
    }
    return own ? this.#takeInOwn(file, kind) : this.#takeInOther(file, kind);
  }

  /**
   * Another device's files, of a kind it removes (`losesLines`), that the
   * folder no longer has: the local copy of each goes too, unless the
   * workspace folder itself is gone. Only a file taken in from the folder
   * goes; this device's own are settled by sending.
   */
  async #goneFrom(
    group: string,
    kind: CopiedKind,
    names: readonly string[],
  ): Promise<string[]> {
    const listed = new Set(names);
    const gone: string[] = [];
    const dir = path.join(this.localPath(group), kind.folder);
    for (const name of (await (kind.nested
      ? filesUnder(dir, () => kind.keepsSystemFiles === true)
      : namesIn(dir))) ?? []) {
      const file = path.posix.join(group, kind.folder, name);
      if (
        listed.has(name) ||
        !kind.covers(name) ||
        this.#isOwnFile(group, kind, name) ||
        this.#takenIn.get(file) === undefined
      ) {
        continue;
      }
      if (!(await this.#workspaceIsThere())) {
        return gone;
      }
      await fs.promises.rm(this.localPath(file), { force: true });
      this.#takenIn.delete(file);
      this.#seenHere.delete(file);
      gone.push(file);
    }
    return gone;
  }

  /**
   * A file written once: taken in where the local copy lacks it, cloned
   * where the volume can. One both sides have is only noted, so the next
   * look passes it by.
   */
  async #takeInOnce(file: string): Promise<"changed" | "later" | "same"> {
    if (
      this.#takenIn.get(file) !== undefined &&
      (await exists(this.localPath(file)))
    ) {
      return "same";
    }
    const from = this.folderPath(file);
    const stats = await this.#folderStat(from);
    if (!stats?.isFile()) {
      return "same";
    }
    if (await exists(this.localPath(file))) {
      this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
      return "same";
    }
    if (this.#keptNow(file, stats)) {
      void this.#fetch(file);
      return "later";
    }
    await this.#placeFromFolder(file, stats.size);
    this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    return "changed";
  }

  /** Another device's file rewritten whole: the local copy follows the folder's, whole. */
  async #takeInWhole(file: string): Promise<"changed" | "later" | "same"> {
    const from = this.folderPath(file);
    const stats = await this.#folderStat(from);
    if (!stats?.isFile()) {
      return "same";
    }
    const to = this.localPath(file);
    const last = this.#takenIn.get(file);
    if (
      last?.size === stats.size &&
      last.mtimeMs === stats.mtimeMs &&
      (await exists(to))
    ) {
      return this.#mayHaveChanged(file, stats) ? "later" : "same";
    }
    if (
      stats.mtimeMs <= (this.#takenInElsewhere(file) ?? -Infinity) &&
      (await exists(to))
    ) {
      this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
      return "same";
    }
    if (this.#keptNow(file, stats)) {
      void this.#fetch(file);
      return "later";
    }
    const how = await this.#cloneOver(from, to);
    this.#wroteFile(file, "taken-in", how === "cloned" ? 0 : stats.size);
    this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    this.#seenHere.set(file, { asked: false });
    return "changed";
  }

  /**
   * This device's file rewritten whole: the local copy is the truth, so it
   * is taken in only where the local copy has none (seeding), and sending
   * settles the rest.
   */
  async #takeInOwnWhole(file: string): Promise<"changed" | "later" | "same"> {
    if (await exists(this.localPath(file))) {
      const position = this.#positions.get(file);
      if (position === undefined) {
        this.wrote(file);
        return "same";
      }
      const theirs = await this.#wholeChangedInFolder(file, position);
      return theirs === undefined || theirs === "later"
        ? (theirs ?? "same")
        : this.#takeInChangedWhole(file, position, theirs);
    }
    const from = this.folderPath(file);
    const stats = await this.#folderStat(from);
    if (!stats?.isFile()) {
      return "same";
    }
    if (this.#keptNow(file, stats)) {
      void this.#fetch(file);
      return "later";
    }
    const placed = await this.#placeFromFolder(file, stats.size);
    // Written here meanwhile: that is the file, still to be sent.
    if (!placed) {
      this.wrote(file);
      return "same";
    }
    const bytes = await fs.promises.readFile(this.localPath(file));
    this.#positions.set(file, { size: bytes.length, tail: wholeHash(bytes) });
    this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    return "changed";
  }

  /**
   * The folder's copy of one of this device's whole files where it is not
   * what was last sent from here (another build of the app on this device
   * wrote it there, a downgrade), told by its size and time as sent:
   * `"later"` while it is kept by name only.
   */
  async #wholeChangedInFolder(
    file: string,
    position: SentPosition,
  ): Promise<Buffer | "later" | undefined> {
    const from = this.folderPath(file);
    const stats = await this.#folderStat(from);
    if (!stats?.isFile()) {
      return undefined;
    }
    const last = this.#takenIn.get(file);
    if (last?.size === stats.size && last.mtimeMs === stats.mtimeMs) {
      return undefined;
    }
    if (this.#keptNow(file, stats)) {
      if (last === undefined && stats.size === position.size) {
        // Sent before its size and time were noted: taken as sent.
        this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
        return undefined;
      }
      void this.#fetch(file);
      return "later";
    }
    const theirs = await this.#folderRead(from);
    this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    return wholeHash(theirs) === position.tail ? undefined : theirs;
  }

  /**
   * A whole file of this device's the folder changed since it was sent:
   * taken in where the local copy is as it was sent. Where it changed here
   * too, the local copy is sent over it and the folder's kept in the
   * machine folder's `records/asides/`, outside the local copy.
   */
  async #takeInChangedWhole(
    file: string,
    position: SentPosition,
    theirs: Buffer,
  ): Promise<"changed" | "same"> {
    const local = this.localPath(file);
    const mine = await readIfThere(local);
    if (mine !== undefined && wholeHash(mine) !== position.tail) {
      await this.#keepAside(file, theirs);
      return "same";
    }
    await replaceFile(local, theirs, this.#makeLocalDir);
    this.#wroteFile(file, "taken-in", theirs.length);
    this.#positions.set(file, { size: theirs.length, tail: wholeHash(theirs) });
    return "changed";
  }

  /**
   * Keeps the folder's version of one of this device's whole files in the
   * machine folder's `records/asides/`, the local copy's being sent over it.
   */
  async #keepAside(file: string, theirs: Uint8Array): Promise<void> {
    // Outside the local copy, since a reader of the folder it would be
    // in (the agent reading a chat's notes) would meet it there.
    const aside = path.join(
      path.dirname(this.localDir),
      "asides",
      path.basename(this.localDir),
      path.dirname(file),
      `${path.basename(file)}.aside-${this.#now().toString(36)}`,
    );
    await placeNew(aside, (temp) => fs.promises.writeFile(temp, theirs));
    this.wrote(file);
  }

  /**
   * Puts a folder file in the local copy (or beside it, given `makeDir`)
   * whole, over what is there, cloned where the volume can.
   */
  async #cloneOver(
    from: string,
    to: string,
    makeDir = this.#makeLocalDir,
  ): Promise<"cloned" | "copied"> {
    await makeDir(path.dirname(to));
    const temp = tempBeside(to);
    try {
      const how = await this.#inFolder(from, () => cloneOrCopyFile(from, temp));
      await syncFile(temp);
      await fs.promises.rename(temp, to);
      return how;
    } finally {
      await fs.promises.rm(temp, { force: true });
    }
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
      if (
        cleared !== undefined ||
        (await statIfThere(local))?.size !== this.#positions.get(file)?.size
      ) {
        // Written here past what was sent, with no word of it.
        this.wrote(file);
      }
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
          // A log begun empty, so a folder copy that turns up later (an
          // older build's) is settled by sending, never cloned under a store
          // already writing from seq 0. A whole file is left for its writer,
          // since an empty one is not a file it can read.
          if (this.#kindOf(file)?.kind.mode !== "whole") {
            await placeNew(
              this.localPath(file),
              (temp) => fs.promises.writeFile(temp, ""),
              this.#makeLocalDir,
            );
          }
          return true;
        }
        if (this.#keptNow(file, stats)) {
          void this.#fetch(file);
          return false;
        }
        await this.#placeFromFolder(file, stats.size);
        return true;
      })().finally(() => this.#seeding.delete(file));
      this.#seeding.set(file, seeding);
    }
    return seeding;
  }

  /**
   * `#seedOwn`, listing the folder above the file first where the service
   * keeps it by name only: on a computer new to the workspace it arrives
   * so, and whether the file is there cannot be read until then.
   */
  async #seedOwnListed(file: string): Promise<boolean> {
    try {
      return await this.#seedOwn(file);
    } catch (error) {
      if (!isKeptError(error)) {
        throw error;
      }
    }
    // The nearest folder that can be read is the one without its listing.
    let dir = path.dirname(this.folderPath(file));
    while (dir !== this.folderDir && !(await this.#folderHas(dir))) {
      dir = path.dirname(dir);
    }
    await this.#inFolder(
      dir,
      () => this.#downloadListing(dir),
      this.#downloadMs,
    );
    return this.#seedOwn(file);
  }

  /**
   * Another device's file (or a sync engine's copy of one of this device's):
   * its whole lines, as the folder has them. One that no longer begins with
   * what the local copy has replaces it; but one with only the first of its
   * lines, or none, is followed only where its device takes lines out (a
   * clear, `losesLines`): any other is blank or cut short, and the local
   * copy stays until the folder's has more. One older than what another
   * folder of the same local copy has is only added to it, and not even that
   * where its device takes lines out, which would bring those back.
   */
  async #takeInOther(
    file: string,
    kind: CopiedKind,
  ): Promise<"changed" | "later" | "same"> {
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
      return this.#mayHaveChanged(file, stats) ? "later" : "same";
    }
    if (this.#keptNow(file, stats)) {
      void this.#fetch(file);
      return "later";
    }
    const mine = await readIfThere(to);
    let result: "changed" | "same" = "same";
    if (mine === undefined) {
      await this.#placeFromFolder(file, stats.size, async (temp) => {
        const copied = await fs.promises.readFile(temp);
        await fs.promises.truncate(temp, wholeLength(copied));
      });
      result = "changed";
    } else {
      const theirs = wholeLines(await this.#folderRead(from));
      const isOlder =
        stats.mtimeMs <= (this.#takenInElsewhere(file) ?? -Infinity);
      if (startsWith(theirs, mine)) {
        if (theirs.length > mine.length && !(isOlder && kind.losesLines)) {
          await fs.promises.appendFile(to, theirs.subarray(mine.length));
          this.#wroteFile(file, "added", theirs.length - mine.length);
          result = "changed";
        }
      } else if (!isOlder && (kind.losesLines || !startsWith(mine, theirs))) {
        await replaceFile(to, theirs, this.#makeLocalDir);
        this.#wroteFile(file, "taken-in", theirs.length);
        result = "changed";
      }
    }
    this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    this.#seenHere.set(file, { asked: false });
    return result;
  }

  async #sendWaiting(): Promise<void> {
    const files = [...this.#toSend];
    this.#toSend.clear();
    if (
      files.length > 0 &&
      ((await this.#workspaceIsThere()) === false ||
        (this.#folderMayArrive() && !(await this.#folderHas(this.folderDir))))
    ) {
      // Sent by the first pass over what changed once the folder is back, or
      // here.
      for (const file of files) {
        this.#heldBack.add(file);
      }
      return;
    }
    for (const file of files) {
      if (this.#closed) {
        return;
      }
      try {
        await this.#send(file);
      } catch (error) {
        if (error instanceof GroupRemovedError) {
          // Moved aside or noted as a look would, so nothing of it is sent
          // until the group is back in the folder.
          await this.#followRemovals();
        } else if (isKeptError(error)) {
          // Evicted between its stat and its read: sent once it is here.
          void this.#fetch(file);
        } else {
          this.#report(error, file);
        }
      }
    }
  }

  /**
   * Every file of this device's in the local copy, and every file written
   * once, sent where the folder lacks some of it.
   */
  async #sendEveryOwn(): Promise<void> {
    await this.#listOwn((await namesIn(this.localDir)) ?? []);
    await this.#sendWaiting();
  }

  /** Adds to what waits to be sent every file of `groups` sending settles. */
  async #listOwn(groups: readonly string[]): Promise<void> {
    for (const group of groups) {
      if (!this.#layout.isGroup(group) || !this.#layout.writesIn(group)) {
        continue;
      }
      if (this.#layout.passesOver?.(group)) {
        continue;
      }
      const sendsOnce = (await this.#layout.sendsOnceIn?.(group)) ?? true;
      for (const kind of this.#kinds) {
        const dir = path.join(this.localPath(group), kind.folder);
        const once = (kind.mode ?? "lines") === "once";
        if (once && !sendsOnce) {
          continue;
        }
        for (const name of (await (kind.nested
          ? filesUnder(dir, () => kind.keepsSystemFiles === true)
          : namesIn(dir))) ?? []) {
          const base = name.endsWith(CLEARED_SUFFIX)
            ? name.slice(0, -CLEARED_SUFFIX.length)
            : name;
          if (!kind.covers(base)) {
            continue;
          }
          const file = path.posix.join(group, kind.folder, base);
          if (
            once || isOwnAside(kind, base)
              ? this.#positions.get(file) === undefined &&
                this.#takenIn.get(file) === undefined
              : kind.isOwn(base)
          ) {
            this.#toSend.add(file);
          }
        }
      }
    }
  }

  /** Adds to what waits to be sent (or to `into`) each file of `groups` whose local copy is not what was last sent. */
  async #listChangedOwn(
    groups: readonly string[],
    into: Set<string> = this.#toSend,
  ): Promise<void> {
    for (const group of groups) {
      if (
        !this.#layout.isGroup(group) ||
        !this.#layout.writesIn(group) ||
        this.#layout.passesOver?.(group)
      ) {
        continue;
      }
      const sendsOnce = (await this.#layout.sendsOnceIn?.(group)) ?? true;
      for (const kind of this.#kinds) {
        const mode = kind.mode ?? "lines";
        if (mode === "once" && !sendsOnce) {
          continue;
        }
        const dir = path.join(this.localPath(group), kind.folder);
        for (const name of (await (kind.nested
          ? filesUnder(dir, () => kind.keepsSystemFiles === true)
          : namesIn(dir))) ?? []) {
          const base = name.endsWith(CLEARED_SUFFIX)
            ? name.slice(0, -CLEARED_SUFFIX.length)
            : name;
          if (!kind.covers(base)) {
            continue;
          }
          const file = path.posix.join(group, kind.folder, base);
          // An aside is sent to the folder whose file it is as it is made, and
          // from here to another folder of the same local copy.
          if (mode === "once" || isOwnAside(kind, base)) {
            if (
              this.#positions.get(file) === undefined &&
              this.#takenIn.get(file) === undefined
            ) {
              into.add(file);
            }
            continue;
          }
          if (!kind.isOwn(base)) {
            continue;
          }
          const position = this.#positions.get(file);
          if (name !== base || position === undefined) {
            into.add(file);
          } else if (mode === "whole") {
            const mine = await readIfThere(this.localPath(file));
            if (mine !== undefined && wholeHash(mine) !== position.tail) {
              into.add(file);
            }
          } else if (
            (await statIfThere(this.localPath(file)))?.size !== position.size
          ) {
            into.add(file);
          }
        }
      }
    }
  }

  /** Brings the folder's copy of one of this device's files up to the local copy. */
  async #send(file: string): Promise<void> {
    const found = this.#kindOf(file);
    if (
      !found ||
      this.#layout.passesOver?.(found.group) ||
      this.#layout.isHeld?.(found.group) ||
      // Made again by a write after the group moved aside: merged into it
      // by the next look, and never sent, which would bring the group back.
      (await this.#wasRemoved(found.group)) ||
      (await this.#waitsToBePutBack(found.group))
    ) {
      return;
    }
    if (await this.#isUnlisted(found.group)) {
      this.#heldBack.add(file);
      return;
    }
    const mode = found.kind.mode ?? "lines";
    if (mode === "once" || isOwnAside(found.kind, found.name)) {
      return this.#sendOnce(file);
    }
    if (!this.#isOwnFile(found.group, found.kind, found.name)) {
      return;
    }
    if (mode === "whole") {
      return this.#sendWhole(file);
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
        await this.#makeLocalDir(path.dirname(local));
        await fs.promises.appendFile(local, Buffer.concat(missing));
        return this.#send(file);
      }
      if (read === undefined) {
        if (stats) {
          await this.#inFolder(to, async () => {
            await fs.promises.rm(to, { force: true });
            await fs.promises.rm(placeholderOf(to), { force: true });
          });
        }
        this.#positions.delete(file);
      } else {
        await this.#inFolder(to, () =>
          replaceFile(to, mine, this.#makeFolderDir),
        );
        this.#wroteFile(file, "cleared", mine.length);
        this.#keep(file, mine);
      }
      const note = await readIfThere(local + CLEARED_SUFFIX);
      if (note?.length === cleared.length) {
        await fs.promises.rm(local + CLEARED_SUFFIX, { force: true });
      } else {
        // More was cleared as this was sent, which the note says too.
        this.wrote(file);
      }
      return;
    }

    if (!stats) {
      if (mine.length === 0) {
        // Its writer has made it and not yet written a line. Nothing was
        // sent, and saying it was would have the group, not in the folder
        // yet, read as one another device removed.
        this.#positions.delete(file);
        return;
      }
      await this.#inFolder(to, () =>
        replaceFile(to, mine, this.#makeFolderDir),
      );
      this.#wroteFile(file, "copied", mine.length);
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
        const rewrittenAt = this.#rewrittenAt.get(file);
        if (
          rewrittenAt !== undefined &&
          this.#now() - rewrittenAt < evictedRewriteWait(mine.length)
        ) {
          // Sent by a later pass over what changed (`sendChanged`).
          this.#heldBack.add(file);
          return;
        }
        await this.#inFolder(to, async () => {
          await replaceFile(to, mine, this.#makeFolderDir);
          await fs.promises.rm(placeholderOf(to), { force: true });
        });
        this.#rewrittenAt.set(file, this.#now());
        this.#wroteFile(file, "evicted", mine.length);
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
          this.#wroteFile(file, "added", rest.length);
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
        this.#wroteFile(file, "added", mine.length - theirs.length);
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
        // One set aside by an earlier try whose replace below failed (a
        // sync service holding the file) is used again, so a replace
        // refused pass after pass makes no more of them.
        let aside = await this.#asideHolding(file, name, whole);
        if (aside === undefined) {
          let at = this.#now();
          const asideOf = (when: number) =>
            path.posix.join(path.posix.dirname(file), asideName(name, when));
          while (await exists(this.localPath(asideOf(at)))) {
            at += 1;
          }
          aside = asideOf(at);
          await placeNew(
            this.localPath(aside),
            (temp) => fs.promises.writeFile(temp, whole),
            this.#makeLocalDir,
          );
        }
        const asideInFolder = this.folderPath(aside);
        const sent = this.#positions.get(aside);
        if (sent?.size !== whole.length || sent.tail !== tailOf(whole)) {
          await this.#inFolder(asideInFolder, () =>
            replaceFile(asideInFolder, whole, this.#makeFolderDir),
          );
          this.#keep(aside, whole);
          this.#tell(new Set([aside]));
        }
      }
    }
    const now = wholeLines((await readIfThere(local)) ?? new Uint8Array());
    const to = this.folderPath(file);
    await this.#inFolder(to, () => replaceFile(to, now, this.#makeFolderDir));
    this.#wroteFile(file, "diverged", now.length);
    this.#keep(file, now);
  }

  /** The aside of a file of this device's (`#diverged`) in the local copy that holds `lines` and nothing else, if there is one. */
  async #asideHolding(
    file: string,
    name: string,
    lines: Uint8Array,
  ): Promise<string | undefined> {
    const prefix = asideName(name, 0).replace(/0\.jsonl$/, "");
    const dir = path.dirname(this.localPath(file));
    for (const each of (await namesIn(dir)) ?? []) {
      if (
        each.startsWith(prefix) &&
        each.endsWith(".jsonl") &&
        (await readIfThere(path.join(dir, each)))?.equals(lines)
      ) {
        return path.posix.join(path.posix.dirname(file), each);
      }
    }
    return undefined;
  }

  /**
   * A file written once, or one set aside as two folders of a group merged
   * (`mergeFile`), put in the folder where it lacks it, cloned where
   * the volume can, through a temporary file and a rename so no reader
   * there sees part of it.
   */
  async #sendOnce(file: string): Promise<void> {
    if (
      this.#positions.get(file) !== undefined ||
      this.#takenIn.get(file) !== undefined
    ) {
      return;
    }
    const local = this.localPath(file);
    const mine = await statIfThere(local);
    if (!mine?.isFile()) {
      return;
    }
    if (Date.now() - mine.mtimeMs < this.#steadyMs) {
      // Still being written, as far as this side can tell: sent once it
      // has gone unchanged that long.
      if (!this.#steadyTimers.has(file)) {
        const timer = realSetTimeout(() => {
          this.#steadyTimers.delete(file);
          this.wrote(file);
        }, this.#steadyMs);
        timer.unref();
        this.#steadyTimers.set(file, timer);
      }
      return;
    }
    const to = this.folderPath(file);
    if (!(await this.#folderStat(to))) {
      await this.#inFolder(to, async () => {
        await this.#makeFolderDir(path.dirname(to));
        const temp = tempBeside(to);
        try {
          const how = await cloneOrCopyFile(local, temp);
          this.#wroteFile(file, "copied", how === "cloned" ? 0 : mine.size);
          await syncFile(temp);
          await fs.promises.rename(temp, to);
        } finally {
          await fs.promises.rm(temp, { force: true });
        }
      });
    }
    this.#positions.set(file, { size: mine.size, tail: "" });
  }

  /**
   * A file of this device's rewritten whole: the folder's copy is replaced
   * through a temporary file and a rename once the local copy is not what
   * was last sent, or the folder has none, which never downloads the one it
   * replaces.
   */
  async #sendWhole(file: string): Promise<void> {
    const mine = await readUnlinked(this.localPath(file));
    if (mine === undefined) {
      return;
    }
    const sent = { size: mine.length, tail: wholeHash(mine) };
    const position = this.#positions.get(file);
    if (
      position?.size === sent.size &&
      position.tail === sent.tail &&
      (await this.#folderStat(this.folderPath(file)))
    ) {
      return;
    }
    if (position !== undefined) {
      const theirs = await this.#wholeChangedInFolder(file, position);
      if (theirs === "later") {
        return;
      }
      if (theirs !== undefined) {
        if (
          (await this.#takeInChangedWhole(file, position, theirs)) === "changed"
        ) {
          this.#tell(new Set([file]));
        }
        return;
      }
    }
    const to = this.folderPath(file);
    await this.#inFolder(to, async () => {
      await replaceFile(to, mine, this.#makeFolderDir);
      await fs.promises.rm(placeholderOf(to), { force: true });
    });
    this.#wroteFile(file, "whole", mine.length);
    this.#positions.set(file, sent);
    const stats = await this.#folderStat(to);
    if (stats) {
      this.#takenIn.set(file, { mtimeMs: stats.mtimeMs, size: stats.size });
    }
  }

  /**
   * Puts a folder file in the local copy where that has none, `edit` made to
   * it first, and answers whether it did (`placeNew`). One operation on the
   * folder, so a copy that outlives its time (a large file on a slow disk)
   * still lands, and the look its end starts finds it here. It is copied
   * beside the local copy, since its chat can move from `arriving/` into the
   * local copy meanwhile, and thrown away where the chat went.
   */
  async #placeFromFolder(
    file: string,
    bytes: number,
    edit?: (temp: string) => Promise<void>,
    from = this.folderPath(file),
  ): Promise<boolean> {
    const [group = ""] = file.split("/");
    let isLate = false;
    try {
      return await this.#inFolder(from, async () => {
        const temp = tempBeside(this.localDir);
        const wasHere = await exists(this.localPath(group));
        try {
          await makeDirs(path.dirname(temp));
          const how = await cloneOrCopyFile(from, temp);
          this.#wroteFile(file, "copied", how === "cloned" ? 0 : bytes);
          await edit?.(temp);
          await syncFile(temp);
          if (this.#closed) {
            return false;
          }
          // Deleted, or moved to the Trash or aside, as this copied: its folder
          // would be made again in `arriving/` with only this file in it.
          const isStillHere = await exists(
            wasHere ? this.localPath(group) : this.folderPath(group),
          );
          if (!isStillHere || this.#layout.passesOver?.(group)) {
            throw new Error(`${group} went as ${file} was taken in`);
          }
          const to = this.localPath(file);
          await this.#makeLocalDir(path.dirname(to));
          const isPlaced = await linkNew(temp, to);
          if (isPlaced && isLate) {
            this.#tell(new Set([file]));
          }
          return isPlaced;
        } finally {
          await fs.promises.rm(temp, { force: true });
        }
      });
    } catch (error) {
      isLate = true;
      throw error;
    }
  }

  #wroteFile(file: string, why: CopyWrite["why"], bytes: number): void {
    this.#onWrote({ bytes, kind: this.#kindOf(file)?.kind.id ?? "other", why });
  }

  #keep(file: string, sent: Uint8Array): void {
    this.#heldBack.delete(file);
    this.#positions.set(file, { size: sent.length, tail: tailOf(sent) });
  }
}

/**
 * Removes what a copy of `localDir` that was killed was still copying in from
 * the folder (`#placeFromFolder`). For before a copy of it is made.
 */
export function removeUnfinishedCopies(localDir: string): void {
  const beside = path.dirname(localDir);
  if (!fs.existsSync(beside)) {
    return;
  }
  // oxlint-disable-next-line studio/no-sync-content-read -- a folder of the local copy, on this computer's disk, in the copier's own process
  for (const name of fs.readdirSync(beside)) {
    if (nameOfTemporary(name) === path.basename(localDir)) {
      fs.rmSync(path.join(beside, name), { force: true });
    }
  }
}

/** A send that would have made again a group's folder another device removed from the workspace folder. */
class GroupRemovedError extends Error {
  constructor(group: string) {
    super(`${group} was removed from the workspace folder`);
  }
}

/** What `promise` answers within `waitMs`, or undefined past it. */
async function within<T>(
  promise: Promise<T>,
  waitMs: number,
): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = realSetTimeout(() => resolve(undefined), Math.max(0, waitMs));
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    realClearTimeout(timer);
  }
}

/**
 * Rewrites this device's file of lines in the local copy with `contents`,
 * or removes it given none, first writing beside it (a `.cleared` note) the
 * lines it holds now, so sending replaces the folder's copy rather than
 * taking those lines back. The one way to rewrite such a file: the copier
 * sees an append and a rewrite alike, and only this note tells lines meant
 * to be gone from lines the local copy lost. Synchronous, so sending never
 * sees the rewritten file without its note; both are in the local copy, on
 * this computer's disk.
 */
export function rewriteOwnFile(
  localFile: string,
  contents: string | undefined,
): void {
  let before: Uint8Array | undefined;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- the file is in the local copy, on this computer's disk, and the note has to land before the rewrite
    before = fs.readFileSync(localFile);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
  }
  if (before !== undefined) {
    const cleared = localFile + CLEARED_SUFFIX;
    // oxlint-disable-next-line studio/no-sync-content-read -- the note is in the local copy, on this computer's disk, and has to land before the rewrite
    fs.appendFileSync(cleared, wholeLines(before));
  }
  if (contents === undefined) {
    fs.rmSync(localFile, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(localFile), { recursive: true });
  const temp = `${localFile}.rewriting`;
  fs.writeFileSync(temp, contents);
  fs.renameSync(temp, localFile);
}

function tailOf(bytes: Uint8Array): string {
  return tailHash(bytes);
}

/** A hash of a whole file, for one rewritten whole, whose tail says nothing of its start. */
function wholeHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Whether a failure is a read of a file kept by name only, in a process
 * that turned off downloading on read: macOS fails it with EDEADLK, which
 * Node names by its number.
 */
function isKeptError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (("code" in error && error.code === "EDEADLK") ||
      (process.platform === "darwin" &&
        "errno" in error &&
        error.errno === -11))
  );
}

/** A folder kept by name only whose listing is brought down, by the group it is in. */
type KeptFolder = { group: string };

/** The folder a listing of `dir` found kept by name only: the one the error names, under `dir` or `dir` itself. */
function keptFolderOf(error: unknown, dir: string): string {
  const named =
    error instanceof Error && "path" in error ? error.path : undefined;
  return typeof named === "string" && named.startsWith(dir + path.sep)
    ? named
    : dir;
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

/**
 * {@link readIfThere} for a file in a folder the agent may write, a chat's
 * handoff notes: a link at the file or at its folder, or anything else that
 * is not a file, reads as not there, since the copy goes to the workspace
 * folder and a link could lead to a file the agent may not read.
 */
async function readUnlinked(file: string): Promise<Buffer | undefined> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await openOwnFileToRead({ file, folder: path.dirname(file) });
  } catch (error) {
    if (
      isMissing(error) ||
      (error instanceof Error &&
        "code" in error &&
        (error.code === "ELOOP" || error.code === "EISDIR"))
    ) {
      return undefined;
    }
    throw error;
  }
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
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

/**
 * Whether a name is one no person or device writes as a record: a file the
 * app is still writing under a temporary name beside where it goes
 * (`.<name>.<8 hex>.tmp`, a blob's `.~<name>.tmp`), or a file the system
 * leaves in a folder (`.DS_Store`, AppleDouble's `._<name>`). Any other
 * name, a person's `.env` among them, is a file like any.
 */
function isTemporaryOrSystemName(name: string): boolean {
  return isTemporaryName(name) || name === ".DS_Store" || name.startsWith("._");
}

/** Whether a name is one the app writes a file under while it is still writing it: `.<name>.<8 hex>.tmp`, a blob's `.~<name>.tmp`. */
export function isTemporaryName(name: string): boolean {
  return /^\..+\.[0-9a-f]{8}\.tmp$/.test(name) || /^\.~.+\.tmp$/.test(name);
}

/** The name a `tempBeside` one is for: the group a folder renamed aside as a merge of it was cut short is of. */
function nameOfTemporary(name: string): string | undefined {
  return /^\.(.+)\.[0-9a-f]{8}\.tmp$/.exec(name)?.[1];
}

/**
 * Every file in `dir` and the folders under it, by its path there: none
 * when it is not there, `undefined` when it could not be listed. One kept
 * by name only throws ({@link isKeptError}). A
 * temporary or system file ({@link isTemporaryOrSystemName}) is left out,
 * and so is every file in a temporary folder, but an iCloud Drive
 * placeholder is listed as the name it stands for. A system file at a
 * path `keepsSystemFile` names is listed, but for a `._<name>` beside
 * `<name>`: the AppleDouble file macOS writes for it where a volume keeps
 * no extended attributes.
 */
async function filesUnder(
  dir: string,
  keepsSystemFile: (name: string) => boolean = () => false,
): Promise<string[] | undefined> {
  try {
    const entries = await fs.promises.readdir(dir, {
      recursive: true,
      withFileTypes: true,
    });
    const namesBy = new Map<string, Set<string>>();
    for (const entry of entries) {
      const name = nameBehindPlaceholder(entry.name) ?? entry.name;
      const names = namesBy.get(entry.parentPath) ?? new Set<string>();
      names.add(name);
      namesBy.set(entry.parentPath, names);
    }
    const files = new Set<string>();
    for (const entry of entries) {
      const name = nameBehindPlaceholder(entry.name) ?? entry.name;
      if (!entry.isFile()) {
        continue;
      }
      const relative = path
        .relative(dir, path.join(entry.parentPath, name))
        .split(path.sep);
      const file = relative.join("/");
      if (relative.some(isTemporaryName)) {
        continue;
      }
      const appleDouble =
        name.startsWith("._") &&
        (namesBy.get(entry.parentPath)?.has(name.slice(2)) ?? false);
      if (
        relative.some(isTemporaryOrSystemName) &&
        (appleDouble || !keepsSystemFile(file))
      ) {
        continue;
      }
      files.add(file);
    }
    return [...files];
  } catch (error) {
    if (isKeptError(error)) {
      throw error;
    }
    return isMissing(error) ? [] : undefined;
  }
}

/**
 * The names in `dir`, an iCloud Drive placeholder's as the name it stands
 * for: none when it is not there, `undefined` when it could not be listed.
 * One kept by name only throws ({@link isKeptError}).
 */
export async function namesIn(dir: string): Promise<string[] | undefined> {
  try {
    const names = await fs.promises.readdir(dir);
    return [
      ...new Set(names.map((name) => nameBehindPlaceholder(name) ?? name)),
    ];
  } catch (error) {
    if (isKeptError(error)) {
      throw error;
    }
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
 * Windows flushes only a descriptor open for writing. Read from the OS this
 * runs on when the module loads, so a test standing in for another
 * platform still flushes the way this one can.
 */
const FLUSH_NEEDS_WRITE = process.platform === "win32";

/**
 * Flushes a file's bytes to disk: done before a copy takes its name, or a
 * position says it was copied, so neither stands for bytes a power loss
 * took. Opened for writing, which Windows needs to flush.
 */
async function syncFile(file: string): Promise<void> {
  // The copy keeps its source's mode, which can be read-only (a git
  // object, a locked file). Elsewhere a read-only descriptor flushes.
  if (FLUSH_NEEDS_WRITE) {
    await fs.promises.chmod(file, 0o666);
  }
  const handle = await fs.promises.open(file, FLUSH_NEEDS_WRITE ? "r+" : "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Makes a folder and every folder above it that is missing. */
async function makeDirs(dir: string): Promise<void> {
  await fs.promises.mkdir(dir, { recursive: true });
}

/**
 * Makes a file that is not there yet from what `fill` writes to a temporary
 * one, never over one that appeared meanwhile: a write here that got in
 * first is kept, and sending settles the two. The file is on disk before
 * it takes its name, so one a power loss cut short is never read as whole.
 * `makeDir` makes its folder. False when one was there first.
 */
async function placeNew(
  file: string,
  fill: (temp: string) => Promise<void>,
  makeDir: (dir: string) => Promise<void> = makeDirs,
): Promise<boolean> {
  await makeDir(path.dirname(file));
  const temp = tempBeside(file);
  try {
    await fill(temp);
    await syncFile(temp);
    return await linkNew(temp, file);
  } finally {
    await fs.promises.rm(temp, { force: true });
  }
}

/** Gives a temporary file its name too, unless there is a file at it: false then. */
async function linkNew(temp: string, file: string): Promise<boolean> {
  try {
    await fs.promises.link(temp, file);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return false;
    }
    throw error;
  }
}

/**
 * Replaces a file whole through a temporary file and a rename, which never
 * downloads the one it replaces. `makeDir` makes its folder.
 */
async function replaceFile(
  file: string,
  bytes: Uint8Array,
  makeDir: (dir: string) => Promise<void> = makeDirs,
): Promise<void> {
  await makeDir(path.dirname(file));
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

/**
 * Merges one file into another: the whole of it where `to` lacks it or it
 * is rewritten whole, the lines `to` lacks of one appended to. Lines whose
 * `seq` is not above every one in `to` go where the kind's `diverged` says:
 * appended for `merge`, and for `set-aside` kept whole beside `to` under
 * {@link asideName}, since a read of `to` would skip them.
 */
async function mergeFile(
  from: string,
  to: string,
  mode: "lines" | "once" | "whole",
  diverged: CopiedKind["diverged"] = "merge",
): Promise<void> {
  const theirs = await fs.promises.readFile(from);
  const mine = await readIfThere(to);
  if (mine === undefined) {
    await placeNew(to, (temp) => fs.promises.writeFile(temp, theirs));
  } else if (mode === "whole") {
    await replaceFile(to, theirs);
  } else if (mode === "lines") {
    if (startsWith(theirs, mine)) {
      if (theirs.length > mine.length) {
        await fs.promises.appendFile(to, theirs.subarray(mine.length));
      }
      return;
    }
    const missing = linesMissing(wholeLines(theirs), [mine]);
    if (missing.length === 0) {
      return;
    }
    const lastSeq = highestSeqOn(mine);
    if (
      diverged === "set-aside" &&
      to.endsWith(".jsonl") &&
      missing.some((line) => highestSeqOn(line) <= lastSeq)
    ) {
      let at = Date.now();
      const asideOf = (when: number) =>
        path.join(path.dirname(to), asideName(path.basename(to), when));
      while (await exists(asideOf(at))) {
        at += 1;
      }
      await placeNew(asideOf(at), (temp) =>
        fs.promises.writeFile(temp, wholeLines(theirs)),
      );
      return;
    }
    await fs.promises.appendFile(to, Buffer.concat(missing));
  }
}

/**
 * Merges every file of one folder into another ({@link mergeFile}, each
 * as its kind changes, a note of cleared lines as lines) and removes it.
 */
async function mergeFolder(
  from: string,
  to: string,
  kindOf: (name: string) => { kind: CopiedKind } | undefined,
): Promise<void> {
  for (const name of (await filesUnder(
    from,
    (each) => kindOf(each)?.kind.keepsSystemFiles === true,
  )) ?? []) {
    const found = kindOf(name);
    const isCleared = name.endsWith(CLEARED_SUFFIX);
    const mode = isCleared
      ? "lines"
      : found
        ? (found.kind.mode ?? "lines")
        : "once";
    await mergeFile(
      path.join(from, name),
      path.join(to, name),
      mode,
      isCleared ? "merge" : found?.kind.diverged,
    );
  }
  await moveLeftovers(from, to);
  await fs.promises.rm(from, { force: true, recursive: true });
}

/**
 * Moves into `to` every entry under `from` that is not a folder and that
 * `to` has nothing at, links as links: what a listing of files left out
 * (a system file, a link), so removing `from` deletes none of it. One `to`
 * has already goes with `from`. `makeDir` makes a folder in `to`.
 */
async function moveLeftovers(
  from: string,
  to: string,
  makeDir: (dir: string) => Promise<void> = makeDirs,
): Promise<void> {
  for (const { name } of await entriesUnder(from)) {
    const target = path.join(to, name);
    if (await fs.promises.lstat(target).catch(() => undefined)) {
      continue;
    }
    await makeDir(path.dirname(target));
    await fs.promises.rename(path.join(from, name), target);
  }
}

/**
 * Every entry in `dir` and the folders under it that is not a folder, by
 * its path there, iCloud Drive placeholders by the name they stand for:
 * none when `dir` is not there.
 */
async function entriesUnder(
  dir: string,
): Promise<{ link: boolean; name: string }[]> {
  try {
    const entries = await fs.promises.readdir(dir, {
      recursive: true,
      withFileTypes: true,
    });
    return entries
      .filter((entry) => !entry.isDirectory())
      .map((entry) => ({
        link: entry.isSymbolicLink(),
        name: path
          .relative(
            dir,
            path.join(
              entry.parentPath,
              nameBehindPlaceholder(entry.name) ?? entry.name,
            ),
          )
          .split(path.sep)
          .join("/"),
      }));
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
}

/**
 * Moves every entry of one local folder of a chat's into another and
 * removes it, losing nothing of either: an entry `to` lacks is moved there
 * as it is (a link as a link); a note of cleared lines gets the lines `to`
 * lacks of it appended, and a log `isLog` names gets them appended where
 * they read after `to`'s and is kept beside it as a copy where they would
 * not (`mergeFile`); an entry the same in
 * both goes; and where the two differ, `from`'s takes the name and `to`'s
 * is kept under `asidesDir` by its path there, as `#keepAside` keeps one.
 */
export async function mergeFolderKeepingBoth(
  from: string,
  to: string,
  {
    asidesDir,
    isLog,
    now = Date.now,
  }: {
    asidesDir: string;
    isLog: (name: string) => boolean;
    now?: () => number;
  },
): Promise<void> {
  const entries = await fs.promises.readdir(from, {
    recursive: true,
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      continue;
    }
    const source = path.join(entry.parentPath, entry.name);
    const relative = path.relative(from, source);
    const target = path.join(to, relative);
    const there = await fs.promises.lstat(target).catch(() => undefined);
    if (!there) {
      await makeDirs(path.dirname(target));
      await fs.promises.rename(source, target);
      continue;
    }
    if (entry.isFile() && there.isFile()) {
      if (isLog(entry.name) || entry.name.endsWith(CLEARED_SUFFIX)) {
        await mergeFile(
          source,
          target,
          "lines",
          isLog(entry.name) ? "set-aside" : "merge",
        );
        continue;
      }
      const [mine, theirs] = await Promise.all([
        fs.promises.readFile(target),
        fs.promises.readFile(source),
      ]);
      if (mine.equals(theirs)) {
        continue;
      }
    }
    const aside = path.join(
      asidesDir,
      `${relative}.aside-${now().toString(36)}`,
    );
    await makeDirs(path.dirname(aside));
    await fs.promises.rename(target, aside);
    await fs.promises.rename(source, target);
  }
  await fs.promises.rm(from, { force: true, recursive: true });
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
