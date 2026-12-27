// oxlint-disable-next-line no-restricted-imports -- the one module that makes an electron-store
import ElectronStore, { type Options } from "electron-store";
import fs from "node:fs";
import path from "node:path";
import { type z } from "zod";

import { logger } from "@/electron-main/lib/electron-logger";
import {
  copyUnreadable,
  removeUnreadableCopies,
} from "@instrument-org/workspace/launch";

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
  /** Copies aside a file that would not read, for the write replacing it, and says whether to make that write. */
  keepUnread: () => boolean;
  /** Notes that the file has it, once a write of it has landed. */
  landed: () => void;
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
/** The files that would not read when last looked at, and not copied since, each with why. */
const unread = new Map<string, "damaged" | "refused">();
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
 * so a later write, at once or not, is never overtaken. Says whether the
 * value is done with, written or dropped (`keepUnread`). A failed write, or
 * one over a file that could not be copied aside, leaves the value waiting,
 * so reads still answer it and the next flush writes it again.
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
    if (entry.keepUnread()) {
      fs.renameSync(temporary, file);
      entry.landed();
    }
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

/** Whether a read failed on opening the file, which may be whole, rather than on what is in it. */
const isRefusal = (error: unknown) => error instanceof Error && "code" in error;

/** conf's own serialize, for a store that names none. */
const confSerialize = (value: unknown) =>
  JSON.stringify(value, undefined, "\t");

/** What every store is made from. */
type StoreOptions<T extends Record<string, unknown>> = Pick<
  Options<T>,
  "cwd" | "name"
> &
  (KeyFileOptions<T> | SchemaOptions<T>);

/** A store whose file is plain JSON. */
interface SchemaOptions<T> {
  /** Reads the file's JSON. What it makes of an empty object is what the store holds before anything is set. */
  schema: z.ZodType<T>;
}

/** A store of keys, whose file `lib/key-file.ts` encrypts and reads. */
type KeyFileOptions<T extends Record<string, unknown>> = Pick<
  Options<T>,
  "defaults"
> &
  Required<Pick<Options<T>, "deserialize" | "fileExtension" | "serialize">> & {
    /** What `serialize` needs done first and can't wait for, started as a value is set. */
    prepare: (value: T) => Promise<void>;
  };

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
 * A file that would not read, damaged or refused, answers the store's
 * defaults, and stays as it is until something is set. It is copied aside
 * (`copyUnreadable`) before that write replaces it, and one that can't be
 * copied is not replaced. A refused file may be whole, so one that still has
 * what this store last wrote answers that, and any other that reads again by
 * the time of the write stays, and what was set over the defaults is dropped.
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
export class Store<
  // electron-store's own constraint, which the stores' interfaces satisfy.
  // oxlint-disable-next-line typescript/no-explicit-any -- electron-store's own constraint
  T extends Record<string, any>,
> extends ElectronStore<T> {
  // Declared without an initializer: electron-store reads and may write the
  // store while its constructor runs, before a field initializer would.
  /** Whether the defaults replaced a file that would not read. */
  declare private isReplaced: boolean | undefined;
  /** What a file that would not read answers, set as `serialize` is. */
  declare private readonly defaults: Partial<T> | undefined;
  declare private last: undefined | { stamp: string | undefined; value: T };
  /** What this store last wrote and the file's stamp after, for a read that is refused; only where reads are remembered. */
  declare private written: undefined | { stamp: string | undefined; value: T };
  /** The store's serialize, set once conf has opened the file. */
  declare private readonly serialize: ((value: T) => string) | undefined;
  declare private readonly prepare: ((value: T) => Promise<void>) | undefined;

  /**
   * Takes only the options a later write keeps to: conf's own encryption,
   * schema and watch act inside its synchronous write, which a later write
   * does not go through.
   */
  constructor(options: StoreOptions<T>) {
    if ("schema" in options) {
      const { schema, ...stored } = options;
      const defaults = schema.parse({});
      super({
        ...stored,
        defaults,
        deserialize: (text) => schema.parse(JSON.parse(text)),
      });
      this.defaults = defaults;
      this.serialize = confSerialize;
    } else {
      const { prepare, ...stored } = options;
      super(stored);
      this.defaults = options.defaults ?? {};
      this.prepare = prepare;
      this.serialize = options.serialize;
    }
  }

  override get store(): T {
    const pending = waiting.get(this.path);
    if (pending) {
      // Every store on a file is the one store opened again, so of one type.
      return structuredClone(pending.value) as T;
    }
    if (!remembers(this.path)) {
      this.last = undefined;
      return this.read().value;
    }
    // Stamped before reading, so a write landing in between is read again.
    const stamp = stampOf(this.path);
    if (this.last && this.last.stamp === stamp) {
      return structuredClone(this.last.value);
    }
    const { isSettled, value } = this.read();
    this.last = isSettled
      ? { stamp, value: structuredClone(value) }
      : undefined;
    return value;
  }

  override set store(value: T) {
    if (this.serialize === undefined && unread.has(this.path)) {
      // conf, writing the defaults as it opens a file that would not read.
      return;
    }
    if (this.serialize === undefined || isExiting || !remembers(this.path)) {
      nextWrite(this.path);
      waiting.delete(this.path);
      this.writeNow(value);
      return;
    }
    // A copy, so a caller changing the object it set changes nothing waiting.
    const kept = structuredClone(value);
    const { serialize } = this;
    waiting.set(this.path, {
      isWriting: false,
      keepUnread: () => this.keepUnread(),
      landed: () => {
        this.landed(kept);
      },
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

  /**
   * Whether what the store holds, as of its last read, started from its
   * defaults because its file would not read, and not from what the person
   * chose.
   */
  get answersDefaults(): boolean {
    return this.isReplaced === true || unread.has(this.path);
  }

  /**
   * Sets the store back to its defaults and removes every copy kept of its
   * file, for what the person asked to be cleared.
   */
  override clear(): void {
    unread.delete(this.path);
    removeUnreadableCopies(this.path);
    super.clear();
  }

  /**
   * Copies aside a file that would not read, and says whether a write may
   * replace it: not one that was refused and reads now, since what was set
   * was set over the defaults, without what is in it. Throws for one still
   * refused, and for one that can't be copied.
   */
  private keepUnread(): boolean {
    if (!unread.has(this.path)) {
      return true;
    }
    if (unread.get(this.path) === "refused" && this.readsAgain()) {
      unread.delete(this.path);
      // Every value waiting was built on the defaults too.
      waiting.delete(this.path);
      logger.error(
        `Dropped what was set in the store ${this.path} while its file was refused`,
      );
      this.events.dispatchEvent(new Event("change"));
      return false;
    }
    const copy = copyUnreadable(this.path);
    unread.delete(this.path);
    if (copy !== undefined) {
      this.isReplaced = true;
      logger.info(
        `Kept the store ${this.path}, which would not read, as ${copy}`,
      );
    }
    return true;
  }

  private landed(value: T): void {
    // A key store's write with no keyring puts back what its file had.
    if (remembers(this.path)) {
      this.written = { stamp: stampOf(this.path), value };
    }
  }

  /** Whether a file that was refused reads now. Throws for one still refused. */
  private readsAgain(): boolean {
    try {
      // Empty for a file that has gone.
      return Object.keys(super.store).length > 0;
    } catch (error) {
      if (isRefusal(error)) {
        throw error;
      }
      return false;
    }
  }

  /**
   * The file's value, or what answers for one that would not read, and whether
   * the same file reads the same the next time: one that was refused (another
   * program holding it) may not, nor may one conf is still opening, which has
   * no defaults to answer yet.
   */
  private read(): { isSettled: boolean; value: T } {
    try {
      const value = super.store;
      unread.delete(this.path);
      return { isSettled: true, value };
    } catch (error) {
      const isRefused = isRefusal(error);
      if (
        isRefused &&
        this.written &&
        this.written.stamp === stampOf(this.path)
      ) {
        return { isSettled: false, value: structuredClone(this.written.value) };
      }
      if (!unread.has(this.path)) {
        logger.error(`Could not read the store ${this.path}`, error);
      }
      unread.set(this.path, isRefused ? "refused" : "damaged");
      return {
        isSettled: !isRefused && this.defaults !== undefined,
        // Conf adds the defaults itself while it opens the file.
        value: structuredClone(this.defaults ?? {}) as T,
      };
    }
  }

  /** Writes `value` at once, through electron-store's own write. */
  private writeNow(value: T): void {
    if (this.keepUnread()) {
      super.store = value;
      this.landed(structuredClone(value));
    }
  }
}

/** Opens each store there is afresh, for the test that holds every one to keeping a damaged file. */
export const storeOpeners: (() => { path: string; store: object })[] = [];

/**
 * A store, opened the first time it is asked for, which `opened` then hears.
 * The only way to make one, so every store is in {@link storeOpeners}.
 */
export function defineStore<
  // oxlint-disable-next-line typescript/no-explicit-any -- electron-store's own constraint
  T extends Record<string, any>,
>(
  options: () => StoreOptions<T>,
  opened?: (store: Store<T>) => void,
): () => Store<T> {
  let store: Store<T> | undefined;
  const open = () => new Store<T>(options());
  storeOpeners.push(open);
  return () => {
    if (store === undefined) {
      store = open();
      opened?.(store);
    }
    return store;
  };
}
