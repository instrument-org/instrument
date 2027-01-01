import fs from "node:fs";
import path from "node:path";
import { unique } from "radashi";

import { type StoreId } from "../../schemas/store-id";
import { lookWhileInFront } from "../in-front";
import { watchedFolderGone } from "../watched-folder-gone";
import { watch as fsWatch } from "../watcher-worker/client";
import { keptByNameOnly } from "../workspace-files";
import { type DeviceId } from "./device-id";
import { parseRecordFileName } from "./file-names";
import { readLog, readSettings } from "./read-records";

/**
 * Noticing what another device's files bring to the workspace's chats while
 * the app runs: its logs and settings files growing, a log or a chat it
 * started. A sync engine puts them in the
 * record folders behind the app's back, and nothing else here reads a chat's
 * folder again once it is folded.
 *
 * Four things look, all of them only at the record folders, which hold
 * nothing but what the app and its other devices write:
 *
 * - The copier says which files it took in (`filesArrived`), so an arrival
 *   does not wait on the system's file events, which can come minutes late
 *   or never, nor on a window being in front.
 * - One recursive watch on the chats folder where the system watches a
 *   tree with one handle (macOS, Windows). On Linux, where a recursive
 *   watch costs a handle per folder, the chats folder itself is watched for
 *   chats coming and going, and a chat's folder only while something shows
 *   it (`attend`).
 * - A look at every chat by the rule of `in-front.ts`, so a change a watch
 *   missed is late rather than lost.
 * - Each look stats a chat's files against what the last one saw and reads
 *   only the bytes a file gained, for which messages they name, or the whole
 *   of one replaced.
 *
 * This device's own files are left to its writes, which keep its fold
 * current and say what they changed, but for one the copier took into a
 * chat already here (`filesArrived`): a log the local copy lacked, as after a
 * restore, or a copy of one set aside. An arrival only says what moved; it
 * never starts a turn. A chat's folder found gone, whoever took it, is said
 * apart from an arrival (`onGone`).
 */

/** What another device's files brought one chat, as one look found it. */
export interface Arrival {
  /** The chat's folder name, its id. */
  chat: string;
  /** Messages whose records arrived, and whether they were taken out. */
  messages: {
    id: StoreId.Message;
    removed: boolean;
    sessionId: StoreId.Session;
  }[];
  /** A folder this process had not seen before: a chat another device started. */
  new: boolean;
  /** Records other than a message's arrived: a header, a stop, a setting, a file gone. */
  session: boolean;
}

interface RecordArrivalsOptions {
  /** The workspace's chats folder, a record folder per chat. */
  chatsDir: string;
  device: DeviceId;
  /** Told of each chat whose folder changed, one look at a time. */
  onArrival: (arrival: Arrival) => Promise<void> | void;
  /**
   * Told of each chat whose folder a look found gone: a trash here or on
   * another device, a delete in a file manager.
   */
  onGone?: (chat: string) => Promise<void> | void;
  /** Told of a look or a watch that failed. */
  onError?: (error: unknown) => void;
  /**
   * Whether a chat's folder is one the app has not read: `start` leaves it
   * out of what it takes as seen and looks at it at once, so it arrives as
   * new. None are, where it is not given.
   */
  unread?: (chat: string) => boolean;
  platform?: NodeJS.Platform;
  /** How long a burst of watch events is gathered before a look. */
  settleMs?: number;
  /** Whether to watch at all; off in tests that drive `look` themselves. */
  watch?: boolean;
  /** Starts a folder's watch: `watch` (`watcher-worker/client.ts`), or a test's own to fire events by hand. */
  watchFs?: WatchFs;
}

/** The part of `fs.watch` a watch here uses. */
type WatchFs = (
  dir: string,
  options: { recursive: boolean },
  listener: (event: string, filename: null | string) => void,
) => {
  close(): void;
  on(event: "error", listener: (error: Error) => void): unknown;
};

/** What the last look saw of one file. */
interface Seen {
  /** Which file it was: one replaced whole takes its name with another. */
  ino: number;
  mtimeMs: number;
  /** How far its records were read, for another device's log or settings file. */
  offset: number;
  size: number;
}

const SETTLE_MS = 250;

export class RecordArrivals {
  readonly #attended = new Map<string, { count: number; stop: () => void }>();
  readonly #chatsDir: string;
  readonly #device: DeviceId;
  readonly #dirty = new Set<string>();
  #everything = false;
  /** Each chat's files as the last look saw them, by folder name. */
  readonly #files = new Map<string, Map<string, Seen>>();
  #looking: Promise<void> = Promise.resolve();
  readonly #onArrival: RecordArrivalsOptions["onArrival"];
  readonly #onGone: NonNullable<RecordArrivalsOptions["onGone"]>;
  readonly #onError: (error: unknown) => void;
  /** This device's files the copier took in, by chat, which the next look at the chat reads. */
  readonly #ownArrived = new Map<string, Set<string>>();
  readonly #platform: NodeJS.Platform;
  readonly #settleMs: number;
  #settleTimer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;
  #stopLooking: (() => void) | undefined;
  readonly #watch: boolean;
  readonly #watchFs: WatchFs;
  #stopWatch: (() => void) | undefined;
  readonly #unread: (chat: string) => boolean;

  constructor({
    chatsDir,
    device,
    onArrival,
    onError = () => undefined,
    onGone = () => undefined,
    platform = process.platform,
    settleMs = SETTLE_MS,
    unread = () => false,
    watch = true,
    watchFs = fsWatch,
  }: RecordArrivalsOptions) {
    this.#chatsDir = chatsDir;
    this.#device = device;
    this.#onArrival = onArrival;
    this.#onError = onError;
    this.#onGone = onGone;
    this.#platform = platform;
    this.#settleMs = settleMs;
    this.#unread = unread;
    this.#watch = watch;
    this.#watchFs = watchFs;
  }

  /**
   * Takes what every chat's folder has now as seen, without reading it,
   * since the app folds a chat from its folder when it first reads it, and
   * starts watching. A folder the app has not read (`unread`), as one the
   * copier brought in after the chat index was read, is looked at instead,
   * and arrives as new.
   */
  async start(): Promise<void> {
    const unread: string[] = [];
    for (const chat of await this.#chatNames()) {
      if (this.#unread(chat)) {
        unread.push(chat);
        continue;
      }
      const files = new Map<string, Seen>();
      for (const name of await namesIn(path.join(this.#chatsDir, chat))) {
        const stat = await this.#stat(chat, name);
        if (stat && this.#looksAt(name)) {
          files.set(name, {
            ino: stat.ino,
            mtimeMs: stat.mtimeMs,
            offset: stat.size,
            size: stat.size,
          });
        }
      }
      this.#files.set(chat, files);
    }
    if (this.#watch && !this.#stopped) {
      this.#startWatch();
      this.#stopLooking = lookWhileInFront(() => void this.look());
    }
    if (unread.length > 0) {
      void this.look(unread);
    }
  }

  /** Stops watching and looking. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#settleTimer);
    this.#stopLooking?.();
    this.#stopWatch?.();
    for (const { stop } of this.#attended.values()) {
      stop();
    }
    this.#attended.clear();
  }

  /**
   * Watches one chat's folder while something shows it, where the chats
   * folder is not watched as a tree; elsewhere the tree's watch covers it.
   * Starting a watch looks once at a chat the looks already know, for
   * what arrived unwatched.
   */
  attend(chat: string): () => void {
    if (!this.#watch || this.#stopped || this.#recursive()) {
      return () => undefined;
    }
    const known = this.#attended.get(chat);
    if (known) {
      known.count += 1;
    } else {
      this.#attended.set(chat, {
        count: 1,
        stop: this.#watchFolder(path.join(this.#chatsDir, chat), false, () =>
          this.#mark(chat),
        ),
      });
      // What arrived while nothing watched it, for a fold kept from before.
      // Only a chat the looks know of: one they never saw has no fold to
      // catch up, and a look at a folder not made yet would say it gone.
      if (this.#files.has(chat)) {
        void this.look([chat]);
      }
    }
    let released = false;
    return () => {
      const entry = this.#attended.get(chat);
      if (released || !entry) {
        return;
      }
      released = true;
      entry.count -= 1;
      if (entry.count === 0) {
        entry.stop();
        this.#attended.delete(chat);
      }
    };
  }

  /**
   * Looks at the chats whose files the copier took in (`chat/name`). One of
   * this device's, which a look otherwise leaves to this device's writes,
   * is read in a chat a look already knows; a chat no look has seen is
   * folded whole when first read.
   */
  filesArrived(files: Iterable<string>): void {
    const chats = new Set<string>();
    for (const file of files) {
      const [chat, name, ...deeper] = file.split("/");
      if (chat === undefined || name === undefined || deeper.length > 0) {
        continue;
      }
      if (this.#looksAt(name)) {
        // One still on its way has no folder here yet, which a look would
        // say is gone.
        if (
          this.#files.has(chat) ||
          fs.existsSync(path.join(this.#chatsDir, chat))
        ) {
          chats.add(chat);
        }
        continue;
      }
      if (
        !this.#files.has(chat) ||
        parseRecordFileName(name)?.device !== this.#device
      ) {
        continue;
      }
      const names = this.#ownArrived.get(chat) ?? new Set<string>();
      names.add(name);
      this.#ownArrived.set(chat, names);
      chats.add(chat);
    }
    if (chats.size > 0) {
      void this.look([...chats]);
    }
  }

  /**
   * Looks at the chats named, or at every chat, behind any look under way,
   * and tells of each one whose folder changed or went. Every chat is the
   * folders there now and the ones the last look saw, so a folder that went
   * while no watch said so is found gone.
   */
  look(chats?: readonly string[]): Promise<void> {
    const next = this.#looking.then(async () => {
      if (this.#stopped) {
        return;
      }
      const looked =
        chats ?? unique([...(await this.#chatNames()), ...this.#files.keys()]);
      for (const chat of looked) {
        try {
          const arrival = await this.#lookAt(chat);
          if (arrival === "gone") {
            await this.#onGone(chat);
          } else if (arrival) {
            await this.#onArrival(arrival);
          }
        } catch (error) {
          this.#onError(error);
        }
      }
    });
    this.#looking = next.catch(this.#onError);
    return this.#looking;
  }

  async #lookAt(chat: string): Promise<"gone" | Arrival | undefined> {
    const dir = path.join(this.#chatsDir, chat);
    const names = await namesIn(dir);
    const known = this.#files.get(chat);
    if (names.length === 0 && !fs.existsSync(dir)) {
      this.#files.delete(chat);
      return "gone";
    }
    const arrival: Arrival = {
      chat,
      messages: [],
      new: known === undefined,
      session: false,
    };
    const files = known ?? new Map<string, Seen>();
    this.#files.set(chat, files);
    let changed = arrival.new;
    const ownArrived = this.#ownArrived.get(chat);
    this.#ownArrived.delete(chat);
    for (const name of names) {
      if (!this.#looksAt(name) && !ownArrived?.has(name)) {
        continue;
      }
      const stat = await this.#stat(chat, name);
      const seen = files.get(name);
      if (
        !stat ||
        (seen &&
          seen.ino === stat.ino &&
          seen.size === stat.size &&
          seen.mtimeMs === stat.mtimeMs) ||
        // A file whose new bytes are only in the cloud would hold the look
        // until it came down, which can be never; a look once it has reads it.
        (!arrival.new && stat.inCloud)
      ) {
        continue;
      }
      changed = true;
      if (arrival.new) {
        // Folded whole when first read, so there is nothing to name.
        files.set(name, {
          ino: stat.ino,
          mtimeMs: stat.mtimeMs,
          offset: stat.size,
          size: stat.size,
        });
        continue;
      }
      // Read whole where it was replaced, whatever its size: the messages it
      // brought can be anywhere in it.
      const from =
        seen?.ino === stat.ino && stat.size >= seen.offset ? seen.offset : 0;
      files.set(name, {
        ino: stat.ino,
        mtimeMs: stat.mtimeMs,
        offset: await this.#read(dir, name, from, arrival),
        size: stat.size,
      });
    }
    for (const name of files.keys()) {
      if (!names.includes(name)) {
        files.delete(name);
        arrival.session = true;
        changed = true;
      }
    }
    return changed ? arrival : undefined;
  }

  /** Reads a file from `from` for the messages it names, answering how far it read. */
  async #read(
    dir: string,
    name: string,
    from: number,
    arrival: Arrival,
  ): Promise<number> {
    const parsed = parseRecordFileName(name);
    let bytes: Buffer;
    try {
      const handle = await fs.promises.open(path.join(dir, name), "r");
      try {
        const { size } = await handle.stat();
        bytes = Buffer.alloc(Math.max(0, size - from));
        await handle.read(bytes, 0, bytes.length, from);
      } finally {
        await handle.close();
      }
    } catch {
      return from;
    }
    const cursor = { lastSeq: -1, offset: from };
    if (parsed?.kind !== "log") {
      const read = readSettings(bytes, cursor);
      if (read.records.length > 0) {
        arrival.session = true;
      }
      return read.cursor.offset;
    }
    const read = readLog(bytes, cursor);
    if (read.kind === "refused") {
      return from + bytes.length;
    }
    for (const { record } of read.records) {
      switch (record.t) {
        case "message":
          arrival.messages.push({
            id: record.message.id,
            removed: false,
            sessionId: parsed.session,
          });
          break;
        case "part":
          arrival.messages.push({
            id: record.part.metadata.messageId,
            removed: false,
            sessionId: parsed.session,
          });
          break;
        case "retract":
          for (const id of record.messages) {
            arrival.messages.push({
              id,
              removed: true,
              sessionId: parsed.session,
            });
          }
          break;
        case "answer":
        case "ask":
        case "cardEdit":
        case "delete":
        case "deviceAnswer":
        case "deviceAsk":
        case "deviceDone":
        case "putBack":
        case "rollover":
        case "session":
        case "sites":
        case "stop":
        case "tick":
        case "turnBegan":
        case "turnEnded":
          arrival.session = true;
      }
    }
    return read.cursor.offset;
  }

  /** Whether a look reads this file: another device's log or settings file. */
  #looksAt(name: string): boolean {
    const parsed = parseRecordFileName(name);
    return parsed !== undefined && parsed.device !== this.#device;
  }

  /** Which file it is, its size and time, and whether its contents are only in the cloud (`keptByNameOnly`). */
  async #stat(
    chat: string,
    name: string,
  ): Promise<
    { inCloud: boolean; ino: number; mtimeMs: number; size: number } | undefined
  > {
    try {
      const stats = await fs.promises.stat(
        path.join(this.#chatsDir, chat, name),
      );
      return {
        inCloud: keptByNameOnly(stats),
        ino: stats.ino,
        mtimeMs: stats.mtimeMs,
        size: stats.size,
      };
    } catch {
      return undefined;
    }
  }

  async #chatNames(): Promise<string[]> {
    try {
      const entries = await fs.promises.readdir(this.#chatsDir, {
        withFileTypes: true,
      });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  #recursive(): boolean {
    return this.#platform === "darwin" || this.#platform === "win32";
  }

  #startWatch(): void {
    try {
      fs.mkdirSync(this.#chatsDir, { recursive: true });
    } catch (error) {
      this.#onError(error);
      return;
    }
    const recursive = this.#recursive();
    this.#stopWatch = this.#watchFolder(
      this.#chatsDir,
      recursive,
      (filename) => {
        if (filename === null) {
          this.#markEverything();
          return;
        }
        const [chat, name, ...deeper] = filename.split(/[\\/]/);
        if (chat === undefined || chat === "" || deeper.length > 0) {
          return;
        }
        if (name === undefined || this.#looksAt(name)) {
          this.#mark(chat);
        }
      },
    );
  }

  /** Watches a folder, answering how to stop. A watch that fails is said and closed. */
  #watchFolder(
    dir: string,
    recursive: boolean,
    onEvent: (filename: null | string) => void,
  ): () => void {
    let watcher: ReturnType<WatchFs>;
    try {
      watcher = this.#watchFs(dir, { recursive }, (_event, filename) => {
        if (watchedFolderGone(dir, filename)) {
          this.#onError(new Error(`${dir} is gone`));
          watcher.close();
          return;
        }
        onEvent(filename);
      });
    } catch (error) {
      this.#onError(error);
      return () => undefined;
    }
    watcher.on("error", (error) => {
      this.#onError(error);
      watcher.close();
    });
    return () => {
      watcher.close();
    };
  }

  #mark(chat: string): void {
    this.#dirty.add(chat);
    this.#settle();
  }

  #markEverything(): void {
    this.#everything = true;
    this.#settle();
  }

  #settle(): void {
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => {
      const everything = this.#everything;
      const chats = [...this.#dirty];
      this.#everything = false;
      this.#dirty.clear();
      void this.look(everything ? undefined : chats);
    }, this.#settleMs);
  }
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(dir);
  } catch {
    return [];
  }
}
