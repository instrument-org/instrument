import { KEYS_NOT_SAVABLE } from "@instrument-org/shared";
import { noop } from "radashi";
import { type z } from "zod";

import { type KeyFileName } from "../../types";
import { owedAtQuit, underWayUntilSettled } from "../writes-under-way";
import { type ModelAccess } from "./model-access";

type KeyFiles = NonNullable<ModelAccess["keyFiles"]>;

/** How soon a write that failed is tried again, twice as long after each. */
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/** Why nothing is kept in a key file that couldn't be read, as the person reads it. */
export const KEYS_NOT_READ =
  "Couldn’t read what’s saved on this computer. Try again.";

/** Why a change to a key file isn't kept when its write failed, as the person reads it. */
export const KEYS_NOT_WRITTEN =
  "Couldn’t save this on your computer. Try again.";

/** Why a key file wasn't read or saved, in words a person can read. */
export class KeyFileError extends Error {}

/**
 * A key file the host keeps in memory and main seals (`keyFiles`): read
 * once at launch, then answered from memory, each change written whole in
 * the order it was made. The fields this build doesn't know are written
 * back as they were read, and so are the entries it can't read (`entries`).
 */
export interface KeyStore<Shape extends object> {
  /** The value as last read or set; after a read that failed, the fallback, with the file read again for the next use. */
  get<Key extends keyof Shape>(key: Key): Shape[Key];
  /** False where the file couldn't be read, so what it holds is unknown. */
  isRead(): boolean;
  /** Reads the file through main, in place of what the store had. */
  load(keyFiles: KeyFiles | undefined): Promise<void>;
  /**
   * The name of every entry of `key`, those this build can't read included.
   * Fails as `read` does, and where the file was sealed with a keyring that
   * isn't there now: what it holds is there again on a launch that has it.
   */
  names(key: EntriesKey<Shape>): Promise<string[]>;
  /** Called after every change, and after each read. */
  onDidAnyChange(listener: () => void): void;
  /** As `get`, but fails where the file couldn't be read, once it is tried again. */
  read<Key extends keyof Shape>(key: Key): Promise<Shape[Key]>;
  /**
   * Takes away the entries of `key` whose name `matches`, those this build
   * can't read included. Settles once they are gone from the disk, and fails
   * where they aren't, with the entries back in memory. Where there are none,
   * nothing is written.
   */
  remove(
    key: EntriesKey<Shape>,
    matches: (name: string) => boolean,
  ): Promise<void>;
  /**
   * Fails where a change made now couldn't be saved: the file still can't be
   * read, tried again here, or there is no keyring to seal with.
   */
  requireSavable(): Promise<void>;
  /**
   * Settles once the change is on disk, and fails where it isn't, saying why
   * in words a person can read. `get` answers it from the moment it is made,
   * saved or not, but for one made over a file that couldn't be read, which
   * is dropped: it was made of what the file doesn't say. Where the write
   * failed, what `get` answers is written again later, and at the quit.
   */
  set<Key extends keyof Shape>(key: Key, value: Shape[Key]): Promise<void>;
}

type EntriesKey<Shape> = {
  [Key in keyof Shape]: Shape[Key] extends Record<string, unknown>
    ? Key
    : never;
}[keyof Shape] &
  string;

function entriesOf(json: unknown): Record<string, unknown> {
  return typeof json === "object" && json !== null && !Array.isArray(json)
    ? { ...json }
    : {};
}

/**
 * Opens the key file `file`, read with `parse`. A file that can't be
 * unsealed, or that `parse` refuses, reads as `fallback()`, as main's
 * stores did, and a change writes over it (main keeps a copy of one it
 * couldn't unseal). A file main couldn't read at all also reads as
 * `fallback()` until it can be, and is never written over meanwhile.
 *
 * `entries` names the fields that are records of entries, each with the
 * schema of one: an entry it refuses is left out of what `parse` is given,
 * and written back as it was read until it is set or removed by name.
 */
export function keyStore<Shape extends object>({
  entries,
  fallback,
  file,
  log,
  parse,
}: {
  entries: Record<EntriesKey<Shape>, z.ZodType>;
  fallback: () => Shape;
  file: KeyFileName;
  log: Pick<Console, "error">;
  parse: (json: unknown) => Shape;
}): KeyStore<Shape> {
  let files: KeyFiles | undefined;
  let readFailed = false;
  let reading: Promise<boolean> | undefined;
  let isSealedAway = false;
  let read: Record<string, unknown> = {};
  /** The entries this build can't read, by field and name. */
  let unread: Record<string, Record<string, unknown>> = {};
  let value = fallback();
  let writes: Promise<unknown> = Promise.resolve();
  /** The next try of a write that failed: when, and how to give it up. */
  let nextTry: { cancel: () => void; delay: number } | undefined;
  const entrySchemas = Object.entries<z.ZodType>(entries);
  const listeners: (() => void)[] = [];
  const changed = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  /** The file's JSON without the entries this build can't read, and those apart. */
  const takeApart = (json: unknown) => {
    const refused: typeof unread = {};
    if (typeof json !== "object" || json === null) {
      return { readable: json, refused };
    }
    const readable: Record<string, unknown> = { ...json };
    for (const [field, schema] of entrySchemas) {
      if (readable[field] === undefined) {
        continue;
      }
      const kept: Record<string, unknown> = {};
      const left: Record<string, unknown> = {};
      for (const [name, entry] of Object.entries(entriesOf(readable[field]))) {
        (schema.safeParse(entry).success ? kept : left)[name] = entry;
      }
      readable[field] = kept;
      refused[field] = left;
      const count = Object.keys(left).length;
      if (count > 0) {
        log.error(
          `The key file ${file} holds ${count.toString()} ${field} this build can't read, kept as they are`,
        );
      }
    }
    return { readable, refused };
  };
  /** Answers whether the file could be read. */
  const readFile = async (): Promise<boolean> => {
    let answer: Awaited<ReturnType<KeyFiles["read"]>> | undefined;
    try {
      answer = await files?.read(file);
    } catch (error) {
      if (!readFailed) {
        log.error(`Couldn't read the key file ${file}`, error);
      }
      readFailed = true;
      return false;
    }
    readFailed = false;
    isSealedAway = answer?.kind === "unreadable";
    if (answer?.kind === "read") {
      try {
        const { readable, refused } = takeApart(JSON.parse(answer.json));
        value = parse(readable);
        read = entriesOf(readable);
        unread = refused;
      } catch {
        // What it holds is never logged.
        log.error(`The key file ${file} isn't JSON this build reads`);
      }
    }
    changed();
    return true;
  };
  /** Reads the file again after a read that failed, one read at a time. */
  const readAgain = () =>
    (reading ??= readFile().finally(() => {
      reading = undefined;
    }));
  /**
   * Writes the file whole from memory again later, and at the quit at the
   * latest: a token the service just replaced is refused once the app opens
   * again, and the file may not change by itself for days.
   */
  const saveAgainLater = () => {
    const delay = Math.min(
      (nextTry?.delay ?? FIRST_RETRY_MS / 2) * 2,
      LAST_RETRY_MS,
    );
    nextTry?.cancel();
    // Fails as it did before, which has been logged, and is tried again.
    const again = () => {
      void save().catch(noop);
    };
    const timer = setTimeout(again, delay);
    timer.unref();
    const takeBack = owedAtQuit(again);
    nextTry = {
      cancel: () => {
        clearTimeout(timer);
        takeBack();
      },
      delay,
    };
  };
  const saveIsSettled = () => {
    nextTry?.cancel();
    nextTry = undefined;
  };
  /**
   * Writes the file whole from memory, after the writes asked before it. One
   * that fails is made again later (`saveAgainLater`).
   */
  const save = async () => {
    if (!files) {
      return;
    }
    const into = files;
    const whole: Record<string, unknown> = { ...read, ...value };
    for (const [field, left] of Object.entries(unread)) {
      whole[field] = { ...left, ...entriesOf(whole[field]) };
    }
    const json = JSON.stringify(whole);
    const written = underWayUntilSettled(
      writes.then(() => into.write(file, json)),
    );
    writes = written.catch(() => undefined);
    let saved: boolean;
    try {
      ({ saved } = await written);
    } catch (error) {
      if (!nextTry) {
        log.error(`Couldn't save the key file ${file}`, error);
      }
      if (into === files) {
        saveAgainLater();
      }
      throw new KeyFileError(KEYS_NOT_WRITTEN, { cause: error });
    }
    if (into === files) {
      saveIsSettled();
    }
    if (!saved) {
      throw new KeyFileError(KEYS_NOT_SAVABLE);
    }
  };
  const requireRead = async () => {
    if (readFailed && !(await readAgain())) {
      throw new KeyFileError(KEYS_NOT_READ);
    }
  };
  /** Fails where the file reads as empty for want of the keyring it was sealed with. */
  const requireUnsealed = async () => {
    await requireRead();
    if (isSealedAway && files && !(await files.canSave())) {
      throw new KeyFileError(KEYS_NOT_SAVABLE);
    }
  };
  /** A field's entries, as records the names of which are all that is known. */
  const setEntries = (
    key: EntriesKey<Shape>,
    next: Record<string, unknown>,
  ) => {
    // The entries are the ones this field had, so its shape is unchanged.
    value = { ...value, [key]: next as Shape[EntriesKey<Shape>] };
  };
  return {
    get: (key) => {
      if (readFailed) {
        void readAgain();
      }
      return value[key];
    },
    isRead: () => !readFailed,
    load: async (keyFiles) => {
      saveIsSettled();
      files = keyFiles;
      readFailed = false;
      isSealedAway = false;
      read = {};
      unread = {};
      value = fallback();
      if (!(await readFile())) {
        changed();
      }
    },
    names: async (key) => {
      await requireUnsealed();
      return [
        ...Object.keys(entriesOf(value[key])),
        ...Object.keys(unread[key] ?? {}),
      ];
    },
    onDidAnyChange: (listener) => {
      listeners.push(listener);
    },
    read: async (key) => {
      await requireRead();
      return value[key];
    },
    remove: async (key, matches) => {
      await requireUnsealed();
      const taken = (from: Record<string, unknown>, isTaken: boolean) =>
        Object.fromEntries(
          Object.entries(from).filter(([name]) => matches(name) === isTaken),
        );
      const held = entriesOf(value[key]);
      const refused = unread[key] ?? {};
      const removed = taken(held, true);
      const removedUnread = taken(refused, true);
      if (
        Object.keys(removed).length === 0 &&
        Object.keys(removedUnread).length === 0
      ) {
        return;
      }
      setEntries(key, taken(held, false));
      unread = { ...unread, [key]: taken(refused, false) };
      changed();
      const saving = save();
      const own = writes;
      try {
        await saving;
      } catch (error) {
        // An entry set again meanwhile stands.
        setEntries(key, { ...removed, ...entriesOf(value[key]) });
        unread = { ...unread, [key]: { ...removedUnread, ...unread[key] } };
        changed();
        // A change made meanwhile is written without the entries, so the file
        // is written again after it.
        if (writes !== own) {
          void save().catch(noop);
        }
        throw error;
      }
    },
    // Under way from here: a change follows once it settles.
    requireSavable: () =>
      underWayUntilSettled(
        (async () => {
          await requireRead();
          if (files && !(await files.canSave())) {
            throw new KeyFileError(KEYS_NOT_SAVABLE);
          }
        })(),
      ),
    set: async (key, next) => {
      if (readFailed) {
        void readAgain();
        throw new KeyFileError(KEYS_NOT_READ);
      }
      value = { ...value, [key]: next };
      const refused = unread[String(key)];
      if (refused) {
        // One set by name takes the place of the one that couldn't be read.
        const names = new Set(Object.keys(entriesOf(next)));
        unread = {
          ...unread,
          [String(key)]: Object.fromEntries(
            Object.entries(refused).filter(([name]) => !names.has(name)),
          ),
        };
      }
      changed();
      await save();
    },
  };
}
