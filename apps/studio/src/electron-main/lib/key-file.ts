import { is } from "@electron-toolkit/utils";
import { safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";

import { hasKeyring } from "./keyring";

/**
 * How every key store in a workspace's `keys/` folder is written: plain JSON
 * in a development run, and JSON encrypted with this computer's key
 * (`safeStorage`, base64) otherwise. The stores and anything reading another
 * workspace's keys go through these, so both read one format.
 */
export const KEY_FILE_EXTENSION = is.dev ? "json" : "json.enc";

/** Each key store's name, and so its file's in the keys folder. */
export const KEY_STORE_NAMES = {
  appCredentials: "app-credentials",
  appOAuth: "app-oauth",
  chatgptAccount: "chatgpt-account",
  grokAccount: "grok-account",
  providerConfigs: "providers",
  session: is.dev ? "session-dev" : "session",
};

/** The key store `name`'s file, as its store names it. */
export function keyFileName(name: string): string {
  return `${name}.${KEY_FILE_EXTENSION}`;
}

// safeStorage encrypts and decrypts asynchronously, and a store reads and
// writes its file synchronously, at the process's exit too. So the key files
// are decrypted as the app starts (`openKeyring`), and a value is encrypted as
// soon as it is set (`keyFileWriter`): what follows are the texts already
// through safeStorage, by what they came from.

/** The JSON of each encrypted text, or undefined for one that can't be decrypted. */
const opened = new Map<string, string | undefined>();
/** The encrypted text of each JSON a store is to write. */
const sealed = new Map<string, string>();
let isKeyringOpen = is.dev;

/**
 * Asks this computer for the key the key files are encrypted with, which may
 * have a Mac ask the person, and decrypts `files`, so the stores on them can
 * be read. Says whether there is a keyring. A file that is missing or can't be
 * read is left to its store.
 */
export async function openKeyring(
  files: readonly string[] = [],
): Promise<boolean> {
  if (is.dev) {
    return true;
  }
  if (!(await hasKeyring())) {
    return false;
  }
  await Promise.all(
    files.map(async (file) => {
      const text = await fs.promises
        .readFile(file, "utf8")
        // oxlint-disable-next-line studio/no-read-error-as-missing -- nothing is answered or written from here: the store on the file reads it itself, and fails as it does
        .catch(() => undefined);
      if (text !== undefined) {
        await openText(text);
      }
    }),
  );
  isKeyringOpen = true;
  return true;
}

async function openText(text: string): Promise<void> {
  if (text === "" || opened.has(text)) {
    return;
  }
  opened.set(text, await readSealed(text).catch(() => undefined));
}

/** The JSON an encrypted text holds. Rejects when it can't be decrypted. */
export async function readSealed(text: string): Promise<string> {
  if (is.dev) {
    return text;
  }
  const { result } = await safeStorage.decryptStringAsync(
    Buffer.from(text, "base64"),
  );
  return result;
}

/** `json` encrypted, or undefined where there is no keyring to encrypt with (a Linux desktop without one, or CI). */
async function seal(json: string): Promise<string | undefined> {
  if (is.dev) {
    return json;
  }
  if (!isKeyringOpen) {
    return undefined;
  }
  return (await safeStorage.encryptStringAsync(json)).toString("base64");
}

/**
 * The JSON a key file's text holds, from what is decrypted already. Throws
 * for a text that can't be decrypted or that this launch hasn't.
 */
export function decodeKeyFile(value: string): string {
  if (is.dev) {
    return value;
  }
  if (!isKeyringOpen) {
    throw new Error("Encryption is not available");
  }
  const json = opened.get(value);
  if (json === undefined) {
    throw new Error("The key file can't be decrypted");
  }
  return json;
}

/** What the person is told when a key or sign-in can't be kept. */
export const KEYS_NOT_SAVABLE =
  "Your computer’s keyring isn’t available, so Instrument can’t save this. Unlock it, then try again.";

/** Whether there is a keyring to encrypt a key file with. */
export function canSaveKeys(): boolean {
  return isKeyringOpen;
}

/**
 * Throws when a change to the key store `name` in `dir` would be lost, for a
 * store that says so rather than keep the change until the app quits. A
 * removal (`removes`) is lost only where a file holds something to remove.
 */
export function requireSavableKeys({
  dir,
  name,
  removes = false,
}: {
  dir: () => string;
  name: string;
  removes?: boolean;
}): void {
  if (canSaveKeys()) {
    return;
  }
  if (removes) {
    const file = fs.statSync(path.join(dir(), keyFileName(name)), {
      throwIfNoEntry: false,
    });
    if (file === undefined || file.size === 0) {
      return;
    }
  }
  throw new Error(KEYS_NOT_SAVABLE);
}

/**
 * A key store's `serialize`, and the `prepare` that encrypts a value as it is
 * set, for `serialize` to answer. Where there is nothing encrypted (a Linux
 * desktop without a keyring, or a launch its keyring was not reachable in),
 * `serialize` answers what the file in `dir` already holds, so the write the store
 * makes puts back the same bytes: a file encrypted on a launch that had the
 * keyring is still there, whole, on the next one that does. Nothing where
 * there is no file yet, since the store writes its defaults on the first
 * read at boot and throwing there would keep the app from opening. What was
 * being saved lasts until the app quits.
 */
export function keyFileWriter({
  dir,
  log,
  name,
}: {
  /** The keys folder the store's file is in, read when a write happens. */
  dir: () => string;
  log: { error: (...data: unknown[]) => void };
  /** The store's name, one of `KEY_STORE_NAMES`. */
  name: string;
}): {
  prepare: (value: unknown) => Promise<void>;
  serialize: (value: unknown) => string;
} {
  // This store's latest encrypted values, the last of them in its file or on
  // its way there. Older ones are dropped, so a token renewed every hour
  // leaves nothing behind.
  const recent: { json: string; text: string }[] = [];
  const prepare = async (value: unknown) => {
    const json = JSON.stringify(value);
    if (is.dev) {
      return;
    }
    let text = sealed.get(json);
    if (text === undefined) {
      try {
        text = await seal(json);
      } catch (error) {
        log.error(`Could not encrypt the key store ${name}`, error);
      }
      if (text === undefined) {
        return;
      }
      sealed.set(json, text);
      opened.set(text, json);
    }
    // One set again is the latest again, not the next to be dropped.
    const again = recent.findIndex((each) => each.json === json);
    if (again !== -1) {
      recent.splice(again, 1);
    }
    recent.push({ json, text });
    const dropped = recent.length > KEPT_VALUES ? recent.shift() : undefined;
    if (dropped) {
      sealed.delete(dropped.json);
      opened.delete(dropped.text);
    }
  };
  const serialize = (value: unknown) => {
    const json = JSON.stringify(value);
    const encoded = is.dev ? json : sealed.get(json);
    if (encoded !== undefined) {
      setAsideUndecodable(path.join(dir(), keyFileName(name)), log);
      return encoded;
    }
    // A store opening its file writes its defaults before anything is set.
    if (!isKeyringOpen) {
      log.error("Encryption is not available");
    }
    try {
      // oxlint-disable-next-line studio/no-sync-content-read -- a store's serialize is synchronous, and the keys folder is in this computer's machine folder, never a synced one
      return fs.readFileSync(path.join(dir(), keyFileName(name)), "utf8");
    } catch (error) {
      // A file that is there but failed to read (busy, no permission) is
      // still the keys a launch with the keyring wrote, and answering empty
      // would write over them. conf's own read throws the same way.
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return "";
      }
      throw error;
    }
  };
  return { prepare, serialize };
}

/** How many of a store's values stay encrypted in memory: more than are ever waiting on one write. */
const KEPT_VALUES = 8;

/**
 * Copies `file` to `<file>.unreadable-<ms>` when it holds something this
 * launch can't decode, before a write replaces it. A file encrypted under a
 * keyring this launch doesn't reach (a Linux session that came up on another
 * secret store) decodes again on a later launch, and the copy is then the
 * only place its other keys and sign-ins are.
 */
function setAsideUndecodable(
  file: string,
  log: { error: (...data: unknown[]) => void },
): void {
  let text: string;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- a store's serialize is synchronous, and the keys folder is in this computer's machine folder, never a synced one
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  if (text === "") {
    return;
  }
  try {
    JSON.parse(decodeKeyFile(text));
    return;
  } catch {
    // Undecodable: kept below.
  }
  copyAside(file, log);
}

/** What a copy of a file that would not read is named by, before the time it was made. */
const UNREADABLE_COPY = ".unreadable-";

/** Copies `file` to `<file>.unreadable-<ms>`, logging a copy that fails. */
function copyAside(
  file: string,
  log: { error: (...data: unknown[]) => void },
): void {
  const aside = `${file}${UNREADABLE_COPY}${Date.now().toString()}`;
  try {
    // oxlint-disable-next-line studio/no-sync-write, studio/no-sync-content-read -- a store's serialize is synchronous, the file is in this computer's machine folder, never a synced one, and this runs only on a save over a file that can't be read
    fs.copyFileSync(file, aside);
    log.error(`Kept a key file that can't be decoded as ${aside}`);
  } catch (error) {
    log.error(`Could not keep the undecodable key file ${file}`, error);
  }
}

/**
 * A key store's `deserialize`: `parse` reads the decoded JSON, and a file
 * that can't be decoded or parsed answers `fallback()`, empty. The store
 * answers from memory while its file is unchanged (`stores/store.ts`), and
 * a failed file is also remembered by its contents, for a read that memory
 * does not answer: the failure is logged once, with `lost` (what the person finds
 * missing) in the line, and the same contents answer `fallback()` without
 * being decrypted again until the file changes, which saving to the store
 * (signing in again, adding the key again) does.
 */
export function keyFileDeserializer<T>({
  fallback,
  log,
  lost,
  name,
  parse,
}: {
  fallback: () => T;
  log: { error: (...data: unknown[]) => void };
  /** What reads as gone while the file can't be read: "ChatGPT sign-ins". */
  lost: string;
  /** The store, as a log line names it: "the ChatGPT account store". */
  name: string;
  parse: (json: unknown) => T;
}): (value: string) => T {
  let unreadable: string | undefined;
  return (value) => {
    // An empty file is a store that has had nothing set.
    if (value === unreadable || (value === "" && isKeyringOpen)) {
      return fallback();
    }
    try {
      return parse(JSON.parse(decodeKeyFile(value)));
    } catch (error) {
      // Until the keyring is open no file can be decrypted, so only a failure
      // with it open says the file itself is unreadable.
      if (isKeyringOpen) {
        unreadable = value;
      }
      log.error(
        `Can't read ${name}, so ${lost} read as gone until they are saved again. A key file encrypted by another build of the app, or before this computer's keyring was reset, can't be decrypted here.`,
        error,
      );
      return fallback();
    }
  };
}

/**
 * An encrypted file that has no store. A file whose contents would not read
 * (`keepUnread`) may read again on a later launch, as when the keychain was
 * refused in this one, so it stays until there is something to write in its
 * place, and a copy of it after that.
 */
export function sealedFile(log: { error: (...data: unknown[]) => void }): {
  /** Removes the file and every copy kept of it, read or not, at once: for what the person asked to be cleared. Logs what would not go. */
  clear: (file: string) => void;
  /** Says the file on disk would not read, for what is written after. */
  keepUnread: () => void;
  /**
   * Writes the file. The last call wins: one still being encrypted when
   * another starts writes nothing. Undefined removes the file, at once.
   * Answers whether the file is as asked; with no keyring it is left as it is.
   */
  write: (file: string, json: string | undefined) => Promise<boolean>;
} {
  let latest = 0;
  let isUnread = false;
  return {
    clear: (file) => {
      latest += 1;
      isUnread = false;
      const folder = path.dirname(file);
      try {
        fs.rmSync(file, { force: true });
        // oxlint-disable-next-line studio/no-sync-content-read -- the file is in this computer's machine folder, never a synced one, and this runs only as the person clears site data
        const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
        for (const name of names) {
          if (name.startsWith(`${path.basename(file)}${UNREADABLE_COPY}`)) {
            fs.rmSync(path.join(folder, name), { force: true });
          }
        }
      } catch (error) {
        log.error(`Could not clear ${file}`, error);
      }
    },
    keepUnread: () => {
      isUnread = true;
    },
    write: async (file, json) => {
      latest += 1;
      const write = latest;
      if (json === undefined) {
        if (isUnread) {
          return false;
        }
        fs.rmSync(file, { force: true });
        return true;
      }
      const text = await seal(json);
      if (text === undefined || write !== latest) {
        return false;
      }
      const temporary = `${file}.${String(process.pid)}.${String(write)}.tmp`;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      try {
        await fs.promises.writeFile(temporary, text, { mode: 0o600 });
        if (write !== latest) {
          return false;
        }
        if (isUnread) {
          copyAside(file, log);
          isUnread = false;
        }
        fs.renameSync(temporary, file);
        return true;
      } finally {
        await fs.promises.rm(temporary, { force: true });
      }
    },
  };
}
