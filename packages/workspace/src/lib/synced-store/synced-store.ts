import fs from "node:fs";
import path from "node:path";
import ms from "ms";
import { isEqual } from "radashi";

import { DEVICE_ID_PATTERN, type DeviceId } from "../records/device-id";
import { RecordWriter } from "../records/record-writer";
import {
  type CopiedKind,
  type DevicesCopy,
} from "../local-records/records-copy";
import { kindOfDomain } from "../local-records/device-files";
import { readBytes } from "../workspace-files";
import { type SyncedDomain } from "./domains";
import { watchSynced } from "./watch-synced";
import { SyncedFold } from "./synced-fold";
import {
  isSyncedFileName,
  highestSyncedSeq,
  recordsFor,
  SYNCED_FORMAT,
  type SyncedOp,
  type SyncedRecord,
  syncedFileName,
} from "./synced-record";

/**
 * A synced store: keys and values every device sharing a workspace writes
 * and reads, kept as one append-only file per device
 * (`.instrument/devices/<device>/<domain>.jsonl`, `synced-record.ts`) so a
 * sync engine never has two versions of one file to choose between. Each
 * key is what its newest record says across every device's file
 * (`SyncedFold`).
 *
 * The store reads every device's file as it opens, appends this device's
 * changes to its own through a `RecordWriter`, and takes in what another
 * device's file gains (`watchSynced`). It holds the whole store in
 * memory, which suits a store of a few hundred keys; one that outgrows that
 * would index its files in `workspace.db`, as the activity log does.
 */
export interface SyncedStore {
  /**
   * Makes the changes, in order, in this device's file, answering once they
   * are on disk. A listener hears of the keys that changed before it answers.
   */
  apply(ops: readonly SyncedOp[]): Promise<void>;
  /**
   * Reads what other devices' files have gained and answers once every one
   * is read as it stands, or throws a {@link SyncedStoreBehindError}. For a
   * write that builds a value on the one the store has: built on an older
   * one, it would take back what another device changed.
   */
  caughtUp(): Promise<void>;
  /** When a key last changed, by its newest record on any device (a delete's included), or undefined for a key never written. */
  changedAt(key: string): Date | undefined;
  /** Stops watching. Writes already asked for still land. */
  close(): void;
  /** When a key was last deleted, on any device, whether or not it was set again since. */
  deletedAt(key: string): Date | undefined;
  /**
   * When the person deleted each key they have not set again since, on any
   * device, whatever a scheduled run did to it by itself after.
   */
  deletedByPerson(): Map<string, Date>;
  /** When each key under `prefix` that was ever deleted last was, on any device, whether or not it was set again since. */
  deletions(prefix?: string): Map<string, Date>;
  /** Every key that has a value, under `prefix` when one is given. */
  entries(prefix?: string): Map<string, unknown>;
  /**
   * Runs a read and the write built on it after every one asked for before
   * has finished, so neither sees the other half done. One run never asks
   * for another, which would wait for itself.
   */
  exclusive<T>(run: () => Promise<T>): Promise<T>;
  get(key: string): unknown;
  /**
   * Reads every other device's file for what it gained since it was last
   * read, answering once it has. Looks run one at a time, and a failed one
   * goes to `onError`.
   */
  look(): Promise<void>;
  /** Hears of the keys each change made here or arriving from elsewhere changed; answers the stop. */
  subscribe(listener: (keys: ReadonlySet<string>) => void): () => void;
}

/** A file another device wrote could not be read in time, so nothing was written over what it may say. */
export class SyncedStoreBehindError extends Error {
  constructor() {
    super(
      "Changes from another computer are still arriving. Try again in a moment.",
    );
  }
}

export interface SyncedStoreOptions {
  /**
   * The local copy of the workspace's devices folder the store reads and
   * writes in `devicesDir`, and its files' kind: the store takes in from
   * the workspace folder through it, and it sends what the store writes.
   * Without one the store reads and writes `devicesDir` itself.
   */
  copy?: { kind: CopiedKind; records: DevicesCopy };
  /** This device, the only writer of its own file. */
  device: DeviceId;
  /** The devices folder the store reads and writes: the local copy's, or a folder of this computer's own. */
  devicesDir: string;
  /** What the store is, and its file's name. */
  domain: SyncedDomain;
  /** The clock, read at each change, so one set after the store opened counts. */
  now?: () => number;
  onError?: (error: unknown) => void;
  platform?: NodeJS.Platform;
  /** How long a burst of watch events is gathered before a look. */
  settleMs?: number;
  /** Whether to watch the devices folder; off in tests that call `look` themselves. */
  watch?: boolean;
}

/** How long opening, or a write, waits on other devices' files, which a cloud service may be downloading. */
const WAIT_MS = ms("10 seconds");

/** How many looks a write takes at files that keep changing as they are read. */
const LOOKS = 3;

const DEVICE_FOLDER = new RegExp(`^${DEVICE_ID_PATTERN}$`);

/** Where a store reads and writes in the local copy `records` keeps of a devices folder. */
export function storeFoldersInCopy(
  domain: SyncedDomain,
  records: DevicesCopy,
): Pick<SyncedStoreOptions, "copy" | "devicesDir"> {
  return {
    copy: { kind: kindOfDomain(domain), records },
    devicesDir: records.localDir,
  };
}

/**
 * Opens a store, reading every device's file of it as it stands. With a
 * local copy, it opens from what the copy has, never waiting on the
 * workspace folder, and takes in what the folder has in the background;
 * this device's own file waits only where the copy has none yet (the first
 * launch, a new computer). Without one it reads the folder, downloading any
 * file a cloud service keeps by name only; one still downloading after a
 * while is taken in when it arrives.
 */
export async function openSyncedStore({
  copy,
  device,
  devicesDir,
  domain,
  now = () => Date.now(),
  onError = () => undefined,
  platform = process.platform,
  settleMs,
  watch = true,
}: SyncedStoreOptions): Promise<SyncedStore> {
  const fold = new SyncedFold();
  const listeners = new Set<(keys: ReadonlySet<string>) => void>();
  const ownDir = path.join(devicesDir, device);
  const ownFile = path.join(ownDir, syncedFileName(domain));
  /** Each other file as the last look saw it, by path. */
  const seen = new Map<string, { mtimeMs: number; size: number }>();
  let closed = false;

  const tell = (keys: ReadonlySet<string>) => {
    if (keys.size === 0) {
      return;
    }
    for (const listener of listeners) {
      try {
        listener(keys);
      } catch (error) {
        onError(error);
      }
    }
  };

  const ownCopied = copy?.records.ownFile(copy.kind, syncedFileName(domain));
  if (copy && ownCopied) {
    // The copy has this device's file, or seeds it from the folder: a store
    // opened over a file it could not read would reuse its seqs.
    await copy.records.ownReady(ownCopied, WAIT_MS);
  }

  // This device's file is folded from what its writer writes, as it writes
  // it, and from its bytes on disk as the store opens.
  let ownBytes = await readIfThere(ownFile, copy !== undefined);
  fold.add(ownFile, ownBytes);
  let written = new Set<string>();
  const writer = new RecordWriter<SyncedRecord>(
    ownFile,
    SYNCED_FORMAT,
    {
      bytes: ownBytes,
      lastSeq: highestSyncedSeq(ownBytes),
    },
    {
      onWrite: (bytes, offset) => {
        ownBytes = Buffer.concat([ownBytes.subarray(0, offset), bytes]);
        for (const key of fold.add(ownFile, ownBytes)) {
          written.add(key);
        }
      },
    },
  );

  /**
   * Every file of the store in the devices folder but this device's own, and
   * whether a folder there could not be listed, which may hide some.
   */
  const otherFiles = async () => {
    const files: string[] = [];
    const devices = await namesIn(devicesDir);
    let isPartial = devices === undefined;
    for (const folder of devices ?? []) {
      if (!DEVICE_FOLDER.test(folder)) {
        continue;
      }
      const names = await namesIn(path.join(devicesDir, folder));
      isPartial ||= names === undefined;
      for (const name of names ?? []) {
        const file = path.join(devicesDir, folder, name);
        if (file !== ownFile && isSyncedFileName(name, domain)) {
          files.push(file);
        }
      }
    }
    return { files, isPartial };
  };

  /**
   * Each other device's file that is not as the last read of it left it, and
   * whether some could not be looked at (a folder not listed, a file whose
   * `stat` failed but for its being gone), so may be unread too.
   */
  const unreadFiles = async () => {
    const unread: { file: string; stat: fs.Stats }[] = [];
    const listed = await otherFiles();
    let isPartial = listed.isPartial;
    for (const file of listed.files) {
      const stat = await fs.promises.stat(file).catch((error: unknown) => {
        isPartial ||= !isMissing(error);
        return undefined;
      });
      const last = seen.get(file);
      if (stat && (last?.size !== stat.size || last.mtimeMs !== stat.mtimeMs)) {
        unread.push({ file, stat });
      }
    }
    return { isPartial, unread };
  };

  const foldOthers = async () => {
    if (closed) {
      return;
    }
    const changed = new Set<string>();
    for (const { file, stat } of (await unreadFiles()).unread) {
      // Seen only once read, so a read that failed (a cloud file that would
      // not download, one another program holds) is tried again next look.
      const bytes = await readIfThere(file, copy !== undefined).catch(
        () => undefined,
      );
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by close() while the file was read
      if (closed) {
        return;
      }
      if (bytes === undefined) {
        continue;
      }
      seen.set(file, { mtimeMs: stat.mtimeMs, size: stat.size });
      for (const key of fold.add(file, bytes)) {
        changed.add(key);
      }
    }
    tell(changed);
  };

  /** Whether the last look at the workspace folder left some file not taken in. */
  let behind = false;
  const lookOnce = async () => {
    if (copy && !closed) {
      ({ behind } = await copy.records.takeIn([copy.kind]));
    }
    await foldOthers();
  };

  let looking = Promise.resolve();
  const look = (): Promise<void> => {
    looking = looking.then(lookOnce).catch(onError);
    return looking;
  };
  const foldCopied = (): Promise<void> => {
    looking = looking.then(foldOthers).catch(onError);
    return looking;
  };

  // A file the copy took in or set aside, however the look came about.
  const stopCopied = copy?.records.subscribe((files) => {
    if ([...files].some((file) => copy.kind.covers(path.basename(file)))) {
      void foldCopied();
    }
  });

  // Watching from before the first look, so a change that lands while it
  // reads is looked at again. A copy that watches the workspace folder
  // itself says what it took in instead.
  let stopWatch: (() => void) | undefined;
  if (watch && !copy?.records.watchesFolder) {
    stopWatch = watchSynced({
      devicesDir: copy?.records.folderDir ?? devicesDir,
      domain,
      look: () => void look(),
      onError,
      platform,
      settleMs,
    });
  }

  if (copy) {
    await foldCopied();
    void look();
  } else {
    await inTime(look(), WAIT_MS);
  }

  let running: Promise<unknown> = Promise.resolve();

  return {
    apply: async (ops) => {
      const records = recordsFor(
        ops,
        (key) => fold.newest(key),
        device,
        now(),
        isEqual,
      );
      if (records.length === 0) {
        return;
      }
      fs.mkdirSync(ownDir, { recursive: true });
      const appended = records.map((record) => writer.append(record));
      try {
        await Promise.all(appended);
        await writer.commit();
      } finally {
        const keys = written;
        written = new Set();
        tell(keys);
      }
    },
    caughtUp: async () => {
      const until = Date.now() + WAIT_MS;
      for (let n = 0; n < LOOKS; n += 1) {
        const isLooked = await inTime(look(), until - Date.now());
        if (!isLooked) {
          break;
        }
        if (copy && behind) {
          // A file kept by name only is downloading: looked at again once it is here.
          await inTime(copy.records.fetched(), until - Date.now());
          continue;
        }
        const { isPartial, unread } = await unreadFiles();
        if (unread.length === 0 && !isPartial) {
          return;
        }
      }
      throw new SyncedStoreBehindError();
    },
    changedAt: (key) => fold.newest(key)?.at,
    close: () => {
      closed = true;
      stopWatch?.();
      stopCopied?.();
      listeners.clear();
    },
    deletedAt: (key) => fold.deletedAt(key),
    deletedByPerson: () => fold.deletedByPerson(),
    deletions: (prefix) => fold.deletions(prefix),
    entries: (prefix) => fold.entries(prefix),
    exclusive: (run) => {
      const result = running.then(run);
      running = result.catch(() => undefined);
      return result;
    },
    get: (key) => {
      const record = fold.newest(key);
      return record?.t === "set" ? record.value : undefined;
    },
    look,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * A file's bytes, none when it is not there, failing on any other error. A
 * file of the local copy is on this computer's own disk, so its read takes
 * no turn among the workspace folder's (`readBytes`).
 */
async function readIfThere(file: string, isLocal: boolean): Promise<Buffer> {
  try {
    return await (isLocal ? fs.promises.readFile(file) : readBytes(file));
  } catch (error) {
    if (isMissing(error)) {
      return Buffer.alloc(0);
    }
    throw error;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** Whether the work ended within `forMs`; what has not goes on. */
async function inTime(work: Promise<void>, forMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, forMs));
  });
  try {
    return await Promise.race([work.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The names in `dir`: none when it is not there, `undefined` when it could not be listed. */
async function namesIn(dir: string): Promise<string[] | undefined> {
  return fs.promises
    .readdir(dir)
    .catch((error: unknown) => (isMissing(error) ? [] : undefined));
}
