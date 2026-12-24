// oxlint-disable-next-line no-restricted-imports -- the one module that makes an electron-store
import ElectronStore, { type Options } from "electron-store";
import fs from "node:fs";
import path from "node:path";

import { logger } from "@/electron-main/lib/electron-logger";

/** Whether a store's reads of its file may be remembered; none until the app is ready. */
let remembers: (file: string) => boolean = () => false;

/**
 * Lets the stores answer reads from memory, those whose file `canRemember`
 * accepts. Called once the app is ready: before then a key file can't be
 * decrypted, and its store answers empty, so those reads must not be
 * remembered.
 */
export function rememberStoreReads(
  canRemember: (file: string) => boolean,
): void {
  remembers = canRemember;
}

/** How long sets gather before a store's file is written: a burst of sets is one write. */
export const STORE_WRITE_DELAY_MS = 250;

/** A store's value set and not yet on disk. */
type Waiting = {
  /** Whether a write of it is on its way. */
  isWriting: boolean;
  /** Settles once `serialize` can answer it. */
  prepared: Promise<void> | undefined;
  /** The file's text for it, through the store's serialize. */
  serialize: () => string;
  value: Record<string, unknown>;
  /** Writes it at once, through electron-store's own write. */
  writeNow: () => void;
};

/** Each file's value waiting to be written, by its path. */
const waiting = new Map<string, Waiting>();
/** Each file's latest write, so an earlier one still on its way never lands over it. */
const latest = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Writes that failed in a row, which space out the tries after them. */
let failuresInARow = 0;
/** The longest wait before writing again after failed writes. */
const RETRY_MAX_MS = 30_000;
/** Set once the process is exiting, after which every write is made at once. */
let isExiting = false;

const nextWrite = (file: string) => {
  const write = (latest.get(file) ?? 0) + 1;
  latest.set(file, write);
  return write;
};

/**
 * Writes every store's waiting value at once. The process's exit runs it, and
 * so does anything that reads a store's file itself and needs it current.
 */
export function flushStoreWrites(): void {
  clearTimeout(timer);
  timer = undefined;
  const all = [...waiting];
  waiting.clear();
  for (const [file, { writeNow }] of all) {
    nextWrite(file);
    try {
      writeNow();
    } catch (error) {
      logger.error(`Could not write the store ${file}`, error);
    }
  }
}

// On process exit rather than `will-quit`: the quit teardown ends in
// `app.exit`, which skips `will-quit`. A set made by a later exit listener
// (the exception store flushes on exit too) is written at once.
process.on("exit", () => {
  isExiting = true;
  flushStoreWrites();
});

/** Writes each waiting value no write is on its way for, off the main thread. */
function flushLater() {
  timer = undefined;
  for (const [file, entry] of waiting) {
    if (entry.isWriting) {
      continue;
    }
    entry.isWriting = true;
    const write = nextWrite(file);
    const isLatest = () => latest.get(file) === write;
    void writeLater(file, entry, isLatest)
      .then((isWritten) => {
        failuresInARow = 0;
        if (isWritten && waiting.get(file) === entry) {
          waiting.delete(file);
        }
      })
      .catch((error: unknown) => {
        logger.error(`Could not write the store ${file}`, error);
        // Tried again later, as Windows gives up a file another program
        // holds (EBUSY, EPERM) once it lets go.
        failuresInARow += 1;
        if (timer === undefined) {
          timer = setTimeout(
            flushLater,
            Math.min(STORE_WRITE_DELAY_MS * 2 ** failuresInARow, RETRY_MAX_MS),
          );
          timer.unref();
        }
      })
      .finally(() => {
        entry.isWriting = false;
      });
  }
}

/**
 * Writes `entry`'s value to a temporary file beside `file` and renames it
 * into place, in the same turn as `isLatest` says no later write has started,
 * so a later write, at once or not, is never overtaken. Says whether it
 * renamed. A failed write leaves the value waiting, so reads still answer it
 * and the next flush writes it again.
 */
async function writeLater(
  file: string,
  entry: Waiting,
  isLatest: () => boolean,
): Promise<boolean> {
  await entry.prepared;
  const text = entry.serialize();
  const temporary = temporaryOf(file);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  try {
    // `flush` syncs the data before the rename, as conf's own write does.
    await fs.promises.writeFile(temporary, text, { flush: true });
    if (!isLatest()) {
      return false;
    }
    fs.renameSync(temporary, file);
    return true;
  } finally {
    await fs.promises.rm(temporary, { force: true });
  }
}

let temporaries = 0;

/** A file beside `target` that no other write is using. */
function temporaryOf(target: string) {
  temporaries += 1;
  return `${target}.${process.pid.toString()}.${temporaries.toString()}.tmp`;
}

/** The file's identity, size and modification time, or nothing where it is missing. */
function stampOf(file: string): string | undefined {
  const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  return stat && `${stat.ino}:${stat.size}:${stat.mtimeNs}`;
}

/** conf's own serialize, for a store that names none. */
const confSerialize = (value: unknown) =>
  JSON.stringify(value, undefined, "\t");

/**
 * electron-store, whose reads come from memory while the file is the one it
 * last read or wrote, and whose writes land on disk a beat later.
 *
 * electron-store reads, decrypts and deserializes (Zod, for every store here)
 * the whole file on every `get`; this one checks the file's stamp instead, so
 * a write from anywhere else (another instance of the app on the same folder,
 * a migration, an edit by hand) is still read. Every read answers its own
 * copy, as electron-store's do, since `set` changes the object it read and
 * change listeners compare old and new. A write moves the stamp, so the read
 * after it goes through the store's own deserialize, as a read of a value
 * written elsewhere does.
 *
 * electron-store writes the whole file on every `set`, synchronously, which
 * has held the main thread for seconds. This one keeps the value set in
 * memory and writes the file {@link STORE_WRITE_DELAY_MS} later, off the main
 * thread, one write for every set in between; the process's exit writes what
 * is still waiting. Until it lands, every store on the file reads the waiting
 * value, and a write from elsewhere in between is written over, as the
 * synchronous write a moment later would have. A crash loses what was
 * waiting.
 *
 * A store whose reads are not remembered (every store until the app is ready,
 * a key store with no keyring) writes at once, as do the writes conf makes
 * while it opens the file: a key store's serialize then writes back what its
 * file holds, so a waiting value would answer reads with what never lands.
 */
export default class Store<
  // electron-store's own constraint, which the stores' interfaces satisfy.
  // oxlint-disable-next-line typescript/no-explicit-any -- electron-store's own constraint
  T extends Record<string, any>,
> extends ElectronStore<T> {
  // Declared without an initializer: electron-store reads and may write the
  // store while its constructor runs, before a field initializer would.
  declare private last: undefined | { stamp: string | undefined; value: T };
  /** The store's serialize, set once conf has opened the file. */
  declare private readonly serialize: ((value: T) => string) | undefined;
  declare private readonly prepare: ((value: T) => Promise<void>) | undefined;

  /**
   * Takes only the options a later write keeps to: conf's own encryption,
   * schema and watch act inside its synchronous write, which a later write
   * does not go through.
   */
  constructor(
    options: Pick<
      Options<T>,
      | "cwd"
      | "defaults"
      | "deserialize"
      | "fileExtension"
      | "name"
      | "serialize"
    > & {
      /** What `serialize` needs done first and can't wait for, started as a value is set. */
      prepare?: (value: T) => Promise<void>;
    },
  ) {
    const { prepare, ...stored } = options;
    super(stored);
    this.prepare = prepare;
    this.serialize = options.serialize ?? confSerialize;
  }

  override get store(): T {
    const pending = waiting.get(this.path);
    if (pending) {
      // Every store on a file is the one store opened again, so of one type.
      return structuredClone(pending.value) as T;
    }
    if (!remembers(this.path)) {
      this.last = undefined;
      return super.store;
    }
    // Stamped before reading, so a write landing in between is read again.
    const stamp = stampOf(this.path);
    if (this.last && this.last.stamp === stamp) {
      return structuredClone(this.last.value);
    }
    const value = super.store;
    this.last = { stamp, value: structuredClone(value) };
    return value;
  }

  override set store(value: T) {
    if (this.serialize === undefined || isExiting || !remembers(this.path)) {
      nextWrite(this.path);
      waiting.delete(this.path);
      super.store = value;
      return;
    }
    // A copy, so a caller changing the object it set changes nothing waiting.
    const kept = structuredClone(value);
    const { serialize } = this;
    waiting.set(this.path, {
      isWriting: false,
      prepared: this.prepare?.(kept),
      serialize: () => serialize(kept),
      value: kept,
      writeNow: () => {
        this.writeNow(kept);
      },
    });
    if (timer === undefined) {
      timer = setTimeout(flushLater, STORE_WRITE_DELAY_MS);
      timer.unref();
    }
    // What conf's own setter does after its write.
    this.events.dispatchEvent(new Event("change"));
  }

  /** Writes `value` at once, through electron-store's own write. */
  private writeNow(value: T): void {
    super.store = value;
  }
}
