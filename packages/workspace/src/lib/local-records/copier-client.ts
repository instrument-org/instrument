import fs from "node:fs";
import path from "node:path";
import ms from "ms";

import { type DeviceId } from "../records/device-id";
import {
  type CopierCall,
  type CopierChannel,
  type CopierUncaught,
  type CopyStatus,
  type FromCopier,
  type Removed,
  RemovedSchema,
  type ToCopier,
} from "./copier-protocol";
import { localRecordsLayout } from "./local-layout";
import {
  type CopiedKind,
  type DevicesCopy,
  type TakenIn,
} from "./records-copy";

/** How a copier's process ended; a copier in memory says none of it. */
export interface CopierExit {
  code: number | null;
  /** It could not be started. */
  error?: Error;
  signal: NodeJS.Signals | null;
  /** The end of what it wrote to stderr. */
  stderr: string;
}

/** A copier the client started: its channel, and the process behind it. */
export interface CopierConnection extends CopierChannel<FromCopier, ToCopier> {
  /** Ends the copier at once, without waiting on anything it has under way. */
  kill(): void;
  /** Told once, when the copier has ended, however it ended. */
  onExit(listener: (exit?: CopierExit) => void): void;
}

export interface CopierClientOptions {
  /** How long a look or a wait for downloads is given before it reads as behind. */
  callWaitMs?: number;
  /** Starts a copier: a process in the app, a pair in memory in tests. */
  connect: () => CopierConnection;
  device: DeviceId;
  /** The workspace's `.instrument/`. */
  folderDataDir: string;
  machineDir: string;
  onError?: (error: unknown) => void;
  /** Told when the copier has ended soon after each of several starts in a row: nothing is being copied. */
  onKeepsEnding?: (error: Error) => void;
  /** Told when a copier has run long enough to say it works, at every start that does. */
  onRunsWell?: () => void;
  /** Told what the copier says of its work, for the log. */
  onNote?: (message: string) => void;
  /** Told of an error nothing in the copier caught; `onError` hears it where this is not given. */
  onUncaught?: (uncaught: CopierUncaught) => void;
  /** How long after each end the copier is started again, the last repeated. */
  restartDelaysMs?: readonly number[];
}

/**
 * The records copier as the workspace reaches it: in its host, one that
 * reaches main's own client of the copier (`CopierClient`) through main
 * (`copier-from-main.ts`), so the copier stays the one sender of what this
 * device writes; in the package's tests and evals, a client of its own.
 */
export interface RecordsCopier extends DevicesCopy {
  readonly device: DeviceId;
  /** How far behind the copier last said it is; none before it first said. */
  readonly status: CopyStatus | undefined;
  /** Says a chat `chatTrashing` named is back in the local copy, or never left it. */
  chatPutBack(chat: string): void;
  /** Says the local copy of a chat `chatTrashing` named is in the Trash. */
  chatTrashed(chat: string): void;
  /** Says a chat is going to the Trash here, before its local copy goes. */
  chatTrashing(chat: string): void;
  /** Says whether a chat the copier holds stays. */
  judged(chat: string, stays: boolean): void;
  /** Asks the copier to look at the workspace folder. */
  look(): void;
  /**
   * Takes in what the workspace folder has of one chat, as far as it can be
   * read now. Fails where the copier is not running.
   */
  lookAt(chat: string): Promise<void>;
  /** Answers once a copier has looked through the whole workspace folder. */
  lookedOnce(): Promise<void>;
  /** Hears of the files of a chat, any device's, the copier took in or set aside; answers the stop. */
  onChatFiles(listener: (files: readonly string[]) => void): () => void;
  /** Hears of chats some computer purged that the copier holds, each to be judged (`judged`); answers the stop. */
  onHeldChats(listener: (chats: readonly string[]) => void): () => void;
  /** Hears each status the copier says; answers the stop. */
  onStatus(listener: (status: CopyStatus) => void): () => void;
  /** Takes a chat with a `removing/` note out of the workspace folder for good. */
  removeForGood(chat: string): Promise<Removed>;
  /** Answers once the copier has nothing waiting; for tests. */
  settled(): Promise<void>;
}

/**
 * Writes the note in the local copy that keeps the copier from taking a
 * chat in again or sending it while it goes to the Trash (`chatTrashing`).
 */
export function writeTrashedNote(machineDir: string, chat: string): void {
  const { trashedDir } = localRecordsLayout(machineDir);
  fs.mkdirSync(trashedDir, { recursive: true });
  fs.writeFileSync(path.join(trashedDir, chat), "");
}

/** Removes the note `writeTrashedNote` wrote, where there is one (`chatPutBack`). */
export function removeTrashedNote(machineDir: string, chat: string): void {
  fs.rmSync(path.join(localRecordsLayout(machineDir).trashedDir, chat), {
    force: true,
  });
}

/**
 * Drops the note of each chat still in the local copy: the process trashing
 * chats ended in the middle of its trash, before it moved, or of its put
 * back, and before it has started again neither is under way. With its note
 * the copier would leave the chat alone, sending and taking in nothing of
 * it, for up to an hour (`TRASHING_MS` in `copier.ts`).
 */
export function dropUnfinishedTrashNotes(machineDir: string): void {
  const { chatsDir, trashedDir } = localRecordsLayout(machineDir);
  fs.mkdirSync(trashedDir, { recursive: true });
  // oxlint-disable-next-line studio/no-sync-content-read -- the notes are in the local copy, on this computer's disk, and have to go before anything trashes a chat
  for (const chat of fs.readdirSync(trashedDir)) {
    if (fs.existsSync(path.join(chatsDir, chat))) {
      fs.rmSync(path.join(trashedDir, chat), { force: true });
    }
  }
}

const RESTART_DELAYS_MS = [ms("1 second"), ms("5 seconds"), ms("30 seconds")];
const CALL_WAIT_MS = ms("1 minute");
/** A copier that ran this long before it ended starts again at the first delay. */
const RAN_WELL_MS = ms("2 minutes");
/** How many ends in a row, none after running well, are a copier that keeps ending. */
const KEEPS_ENDING = 5;

/**
 * The main process's side of the copier (`copier.ts`): what the synced
 * stores and the activity log use of the devices folder's local copy, and
 * what the app tells the copier and hears from it. Nothing here touches the
 * workspace folder: reads and writes are the local copy's, and everything
 * else is a message. The copier is started again whenever it ends, until
 * `stop`; a call under way when it ends is answered as a call to a copier
 * that is behind, and the next copier carries on from the positions in
 * `workspace.db`.
 */
export class CopierClient implements RecordsCopier {
  readonly device: DeviceId;
  readonly folderDir: string;
  readonly localDir: string;
  readonly watchesFolder = true;
  readonly #callWaitMs: number;
  #connection: CopierConnection | undefined;
  readonly #changed = new Set<(files: ReadonlySet<string>) => void>();
  readonly #chatFiles = new Set<(files: readonly string[]) => void>();
  readonly #connect: () => CopierConnection;
  #ends = 0;
  /** Chats the copier said it holds before anything listened. */
  readonly #heldUnheard = new Set<string>();
  readonly #heldListeners = new Set<(chats: readonly string[]) => void>();
  readonly #machineDir: string;
  #nextId = 0;
  readonly #onError: (error: unknown) => void;
  readonly #onKeepsEnding: (error: Error) => void;
  readonly #onRunsWell: () => void;
  readonly #onNote: (message: string) => void;
  readonly #onUncaught: ((uncaught: CopierUncaught) => void) | undefined;
  readonly #pending = new Map<
    number,
    { reject: (error: Error) => void; resolve: (value: unknown) => void }
  >();
  readonly #restartDelaysMs: readonly number[];
  #restartTimer: NodeJS.Timeout | undefined;
  #runsWellTimer: NodeJS.Timeout | undefined;
  #status: CopyStatus | undefined;
  readonly #statusListeners = new Set<(status: CopyStatus) => void>();
  #stopped = false;

  constructor(options: CopierClientOptions) {
    this.device = options.device;
    this.folderDir = path.join(options.folderDataDir, "devices");
    this.#machineDir = options.machineDir;
    this.localDir = localRecordsLayout(options.machineDir).devicesDir;
    this.#callWaitMs = options.callWaitMs ?? CALL_WAIT_MS;
    this.#connect = options.connect;
    this.#onError = options.onError ?? (() => undefined);
    this.#onKeepsEnding = options.onKeepsEnding ?? (() => undefined);
    this.#onRunsWell = options.onRunsWell ?? (() => undefined);
    this.#onNote = options.onNote ?? (() => undefined);
    this.#onUncaught = options.onUncaught;
    this.#restartDelaysMs = options.restartDelaysMs ?? RESTART_DELAYS_MS;
  }

  /** Starts the copier, as the app launches. */
  start(): void {
    try {
      dropUnfinishedTrashNotes(this.#machineDir);
    } catch (error) {
      this.#onError(error);
    }
    this.#startCopier();
  }

  #startCopier(): void {
    if (this.#stopped || this.#connection) {
      return;
    }
    const startedAt = Date.now();
    let connection: CopierConnection;
    try {
      connection = this.#connect();
    } catch (error) {
      this.#onError(error);
      this.#ended(startedAt, error);
      return;
    }
    this.#connection = connection;
    this.#runsWellTimer = setTimeout(this.#onRunsWell, RAN_WELL_MS).unref();
    connection.onMessage((message) => {
      this.#heard(message);
    });
    connection.onExit((exit) => {
      if (this.#connection === connection) {
        this.#connection = undefined;
        clearTimeout(this.#runsWellTimer);
        const error = endedError(Date.now() - startedAt, exit);
        this.#onError(error);
        this.#ended(startedAt, error);
      }
    });
  }

  /**
   * Gives the copier at most `waitMs` to send what this device wrote and it
   * has not (the quit's own last records), then ends it: what is left is
   * sent by the next launch.
   */
  async flushThenStop(waitMs: number): Promise<void> {
    await this.#call({ op: "flush", waitMs }, waitMs).catch(() => undefined);
    this.stop();
  }

  /** Ends the copier at once and starts no other. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#restartTimer);
    clearTimeout(this.#runsWellTimer);
    const connection = this.#connection;
    this.#connection = undefined;
    this.#failPending();
    connection?.kill();
  }

  /** How far behind the copier last said it is; none before it first said. */
  get status(): CopyStatus | undefined {
    return this.#status;
  }

  /**
   * Hears of the log and settings files of a chat, any device's, that the
   * copier took in or set aside (`chat/name`), which no write here made;
   * answers the stop.
   */
  onChatFiles(listener: (files: readonly string[]) => void): () => void {
    this.#chatFiles.add(listener);
    return () => {
      this.#chatFiles.delete(listener);
    };
  }

  /**
   * Hears of chats some computer purged that the copier holds, each to be
   * judged (`judged`): those it said before anything listened too. Answers
   * the stop.
   */
  onHeldChats(listener: (chats: readonly string[]) => void): () => void {
    this.#heldListeners.add(listener);
    if (this.#heldUnheard.size > 0) {
      listener([...this.#heldUnheard]);
      this.#heldUnheard.clear();
    }
    return () => {
      this.#heldListeners.delete(listener);
    };
  }

  /** Says whether a chat the copier holds stays. */
  judged(chat: string, stays: boolean): void {
    this.#send({ chat, stays, t: "judged" });
  }

  /**
   * Answers once a copier has looked through the whole workspace folder:
   * the local copy then has every device's files the folder had that could
   * be read.
   */
  lookedOnce(): Promise<void> {
    if (this.#status?.lookedOnce) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const stop = this.onStatus((status) => {
        if (status.lookedOnce) {
          stop();
          resolve();
        }
      });
    });
  }

  /** Hears each status the copier says; answers the stop. */
  onStatus(listener: (status: CopyStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => {
      this.#statusListeners.delete(listener);
    };
  }

  /**
   * Says a chat is going to the Trash here, before its local copy goes: a
   * note in the local copy keeps the copier from taking it in again or
   * sending it. Once the local copy is gone (`chatTrashed`) the copier takes
   * the chat out of the workspace folder, then the note.
   */
  chatTrashing(chat: string): void {
    writeTrashedNote(this.#machineDir, chat);
  }

  /** Says the local copy of a chat `chatTrashing` named is in the Trash. */
  chatTrashed(chat: string): void {
    this.#send({ chat, t: "trashed" });
  }

  /**
   * Says a chat `chatTrashing` named is back in the local copy, or never
   * left it: its note goes, and it is sent again whole. Called before the
   * local copy comes back from the Trash, and again after. The message only
   * makes it sooner: what Trash took out of the workspace folder is on disk
   * (`trashed-from-folder/`), and the copier puts back any chat it finds
   * there whose local copy is back, at its start and every pass.
   */
  chatPutBack(chat: string): void {
    removeTrashedNote(this.#machineDir, chat);
    this.#send({ chat, t: "putBack" });
  }

  /**
   * Says a chat is back, as `chatPutBack` does, and leaves its note alone:
   * for the workspace's host, which takes the note away itself, so a note
   * it writes after cannot be taken away by a message still on its way.
   */
  sendPutBack(chat: string): void {
    this.#send({ chat, t: "putBack" });
  }

  /**
   * Takes in what the workspace folder has of one chat, as far as it can be
   * read now. Fails where the copier is not running.
   */
  async lookAt(chat: string): Promise<void> {
    await this.#call({ chat, op: "lookAt" }, this.#callWaitMs);
  }

  /** Takes a chat with a `removing/` note out of the workspace folder for good. */
  async removeForGood(chat: string): Promise<Removed> {
    const answer = await this.#call(
      { chat, op: "removeForGood" },
      this.#callWaitMs,
    );
    return RemovedSchema.catch("later").parse(answer);
  }

  /** Asks the copier to look at the workspace folder: a window came forward. */
  look(): void {
    this.#send({ t: "look" });
  }

  localPath(file: string): string {
    return path.join(this.localDir, file);
  }

  ownFile(kind: CopiedKind, name: string): string {
    return path.posix.join(this.device, kind.folder, name);
  }

  async ownReady(file: string, waitMs: number): Promise<void> {
    if (fs.existsSync(this.localPath(file))) {
      return;
    }
    try {
      await this.#call(
        { file, op: "ownReady", waitMs },
        waitMs + ms("1 second"),
      );
    } catch (error) {
      throw new Error(
        `This device's ${file} in the workspace folder could not be read`,
        { cause: error },
      );
    }
  }

  async takeIn(kinds: readonly CopiedKind[]): Promise<TakenIn> {
    try {
      const answer = await this.#call(
        { kinds: kinds.map((kind) => kind.id), op: "takeIn" },
        this.#callWaitMs,
      );
      return { behind: isRecord(answer) && answer.behind === true };
    } catch {
      return { behind: true };
    }
  }

  async takeInOwn(kind: CopiedKind, waitMs: number): Promise<boolean> {
    try {
      return (
        (await this.#call(
          { kind: kind.id, op: "takeInOwn", waitMs },
          waitMs + ms("1 second"),
        )) === true
      );
    } catch {
      return false;
    }
  }

  async fetched(): Promise<void> {
    await this.#call({ op: "fetched" }, this.#callWaitMs).catch(
      () => undefined,
    );
  }

  /** Answers once the copier has nothing waiting; for tests. */
  async settled(): Promise<void> {
    await this.#call({ op: "settled" });
  }

  subscribe(listener: (files: ReadonlySet<string>) => void): () => void {
    this.#changed.add(listener);
    return () => {
      this.#changed.delete(listener);
    };
  }

  #send(message: ToCopier): void {
    if (!this.#connection) {
      // The copier that starts next sends every file of this device's from
      // its position, and looks at the whole folder.
      return;
    }
    try {
      this.#connection.send(message);
    } catch (error) {
      this.#onError(error);
    }
  }

  /** A call the copier answers by its id, failing once it ends or `waitMs` passes first. */
  #call(call: CopierCall, waitMs?: number): Promise<unknown> {
    const connection = this.#connection;
    if (!connection) {
      return Promise.reject(new Error("The copier is not running"));
    }
    const id = this.#nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer =
        waitMs === undefined
          ? undefined
          : setTimeout(() => {
              this.#pending.delete(id);
              reject(new Error(`The copier did not answer ${call.op} in time`));
            }, waitMs);
      this.#pending.set(id, {
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      });
      try {
        connection.send({ call, id, t: "call" });
      } catch (error) {
        this.#pending
          .get(id)
          ?.reject(error instanceof Error ? error : new Error(String(error)));
        this.#pending.delete(id);
      }
    });
  }

  #heard(message: FromCopier): void {
    switch (message.t) {
      case "answer": {
        const pending = this.#pending.get(message.id);
        this.#pending.delete(message.id);
        if (message.error === undefined) {
          pending?.resolve(message.value);
        } else {
          pending?.reject(new Error(message.error));
        }
        break;
      }
      case "changed": {
        const files = new Set(message.files);
        for (const listener of this.#changed) {
          try {
            listener(files);
          } catch (error) {
            this.#onError(error);
          }
        }
        break;
      }
      case "chatFiles":
        for (const listener of this.#chatFiles) {
          try {
            listener(message.files);
          } catch (error) {
            this.#onError(error);
          }
        }
        break;
      case "held":
        if (this.#heldListeners.size === 0) {
          for (const chat of message.chats) {
            this.#heldUnheard.add(chat);
          }
        }
        for (const listener of this.#heldListeners) {
          try {
            listener(message.chats);
          } catch (error) {
            this.#onError(error);
          }
        }
        break;
      case "note":
        this.#onNote(message.message);
        break;
      case "error":
        if (message.uncaught && this.#onUncaught) {
          this.#onUncaught(message.uncaught);
        } else {
          this.#onError(new Error(`The copier: ${message.message}`));
        }
        break;
      case "status":
        this.#status = message.status;
        for (const listener of this.#statusListeners) {
          try {
            listener(message.status);
          } catch (error) {
            this.#onError(error);
          }
        }
        break;
    }
  }

  #failPending(): void {
    for (const pending of this.#pending.values()) {
      pending.reject(new Error("The copier ended"));
    }
    this.#pending.clear();
  }

  /** The copier ended on its own: what it had under way fails, and it starts again after a while. */
  #ended(startedAt: number, error: unknown): void {
    this.#failPending();
    if (this.#stopped) {
      return;
    }
    this.#ends = Date.now() - startedAt >= RAN_WELL_MS ? 1 : this.#ends + 1;
    if (this.#ends === KEEPS_ENDING) {
      this.#onKeepsEnding(
        new Error("The records copier keeps ending", { cause: error }),
      );
    }
    const delays = this.#restartDelaysMs;
    const delay = delays[Math.min(this.#ends - 1, delays.length - 1)] ?? 0;
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = undefined;
      this.#startCopier();
    }, delay);
    this.#restartTimer.unref();
  }
}

/** Says how a copier that was not stopped ended, for the log. */
function endedError(ranMs: number, exit: CopierExit | undefined): Error {
  const how = exit?.signal
    ? ` by ${exit.signal}`
    : exit?.code === null || exit?.code === undefined
      ? ""
      : ` with code ${exit.code}`;
  const stderr = exit?.stderr.trim();
  return new Error(
    `The copier ended${how} after ${ms(ranMs)}${stderr ? `, its stderr ending:\n${stderr}` : ""}`,
    { cause: exit?.error },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
