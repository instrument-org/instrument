import { KEYS_NOT_SAVABLE } from "@instrument-org/shared";

import { type KeyFileName, type WorkspaceConfig } from "../../types";

type KeyFiles = NonNullable<WorkspaceConfig["keyFiles"]>;

/** Why nothing is kept in a key file that couldn't be read, as the person reads it. */
export const KEYS_NOT_READ =
  "Couldn’t read what’s saved on this computer. Try again.";

/** Why a change to a key file isn't kept when its write failed, as the person reads it. */
export const KEYS_NOT_WRITTEN =
  "Couldn’t save this on your computer. Try again.";

/**
 * A key file the host keeps in memory and main seals (`keyFiles`): read
 * once at launch, then answered from memory, each change written whole in
 * the order it was made. The fields this build doesn't know are written
 * back as they were read.
 */
export interface KeyStore<Shape extends object> {
  /** The value as last read or set; after a read that failed, the fallback, with the file read again for the next use. */
  get<Key extends keyof Shape>(key: Key): Shape[Key];
  /** Reads the file through main, in place of what the store had. */
  load(keyFiles: KeyFiles | undefined): Promise<void>;
  /** Called after every change, and after each read. */
  onDidAnyChange(listener: () => void): void;
  /**
   * Fails where a change made now couldn't be saved: the file still can't be
   * read, tried again here, or there is no keyring to seal with.
   */
  requireSavable(): Promise<void>;
  /**
   * Settles once the change is on disk, and fails where it isn't, saying why
   * in words a person can read. `get` answers it from the moment it is made,
   * saved or not, but for one made over a file that couldn't be read, which
   * is dropped: it was made of what the file doesn't say.
   */
  set<Key extends keyof Shape>(key: Key, value: Shape[Key]): Promise<void>;
}

/**
 * Opens the key file `file`, read with `parse`. A file that can't be
 * unsealed, or that `parse` refuses, reads as `fallback()`, as main's
 * stores did, and a change writes over it (main keeps a copy of one it
 * couldn't unseal). A file main couldn't read at all also reads as
 * `fallback()` until it can be, and is never written over meanwhile.
 */
export function keyStore<Shape extends object>({
  fallback,
  file,
  log,
  parse,
}: {
  fallback: () => Shape;
  file: KeyFileName;
  log: Pick<Console, "error">;
  parse: (json: unknown) => Shape;
}): KeyStore<Shape> {
  let files: KeyFiles | undefined;
  let readFailed = false;
  let reading: Promise<boolean> | undefined;
  let read: Record<string, unknown> = {};
  let value = fallback();
  let writes: Promise<unknown> = Promise.resolve();
  const listeners: (() => void)[] = [];
  const changed = () => {
    for (const listener of listeners) {
      listener();
    }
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
    if (answer?.kind === "read") {
      try {
        const json: unknown = JSON.parse(answer.json);
        value = parse(json);
        if (typeof json === "object" && json !== null) {
          read = { ...json };
        }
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
  return {
    get: (key) => {
      if (readFailed) {
        void readAgain();
      }
      return value[key];
    },
    load: async (keyFiles) => {
      files = keyFiles;
      readFailed = false;
      read = {};
      value = fallback();
      if (!(await readFile())) {
        changed();
      }
    },
    onDidAnyChange: (listener) => {
      listeners.push(listener);
    },
    requireSavable: async () => {
      if (readFailed && !(await readAgain())) {
        throw new Error(KEYS_NOT_READ);
      }
      if (files && !(await files.canSave())) {
        throw new Error(KEYS_NOT_SAVABLE);
      }
    },
    set: async (key, next) => {
      if (readFailed) {
        void readAgain();
        throw new Error(KEYS_NOT_READ);
      }
      value = { ...value, [key]: next };
      changed();
      if (!files) {
        return;
      }
      const into = files;
      const json = JSON.stringify({ ...read, ...value });
      const written = writes.then(() => into.write(file, json));
      writes = written.catch(() => undefined);
      let saved: boolean;
      try {
        ({ saved } = await written);
      } catch (error) {
        log.error(`Couldn't save the key file ${file}`, error);
        throw new Error(KEYS_NOT_WRITTEN, { cause: error });
      }
      if (!saved) {
        throw new Error(KEYS_NOT_SAVABLE);
      }
    },
  };
}
