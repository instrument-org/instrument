import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { vi } from "vitest";

import { type ChatId, ChatIdSchema } from "../../../schemas/chat-id";
import { type StoreId } from "../../../schemas/store-id";
import { judgeChat, judgeChatNow } from "../../chat-deletion";
import { createWriteQueue } from "../../create-write-queue";
import { NO_PURGES } from "../../purged-chats";
import { RecordArrivals } from "../../records/arrivals";
import { putBackKeptByUnarchive } from "../../records/put-back-kept-by-unarchive";
import { ChatRecords } from "../../records/chat-records";
import { type DeviceId } from "../../records/device-id";
import { settingsFileName } from "../../records/file-names";
import { recordLine } from "../../records/record";
import { type TurnOutcome } from "../../records/recorded-turns";
import { type SessionTurn, sessionTurns } from "../../records/session-turns";
import {
  assistantMessage,
  messageId,
  messageRecord,
  partId,
  sessionId,
  textPart,
  userMessage,
} from "../../records/test-records";
import { putBackRecords, trashRecords } from "../chat-trash";
import { runCopier } from "../copier";
import { type CopierConnection, CopierClient } from "../copier-client";
import { type FromCopier, type ToCopier } from "../copier-protocol";
import { localRecordsLayout } from "../local-layout";
import {
  kill,
  runAs,
  type SimulatedFiles,
  type SimulatedProcess,
} from "./simulated-files";

/** When the rounds' clocks begin. */
export const ROUND_START_MS = Date.parse("2026-12-01T12:00:00.000Z");

/** Longer than a round, for what the copier does by the clock and a round has it do by hand. */
const NEVER_MS = 2 ** 31 - 1;

/** Each chat's own session. */
const SESSION = sessionId(1);

/**
 * A computer with the app on it: the main process, with the chats' records and
 * what notices another device's files, and the copier in a process of its own,
 * over this computer's machine folder and the workspace folder every computer
 * shares. All of it is the app's own code but the parts named here:
 *
 * - The Trash is a folder, `trash/`.
 * - `trashChat` and `putBackChat`, which a computer on a build that deletes by
 *   the Trash runs, are only the steps of theirs that move the records
 *   (`chat-trash.ts`), and what the app does around them to the chat's
 *   records, since the rest stops agents and tabs a round has none of.
 * - `delete-chat.ts` and the chat index's part in it are written out again
 *   below in a few lines each, over this computer's records, since the app's
 *   own keep one workspace's for the whole process.
 */
export class SimulatedComputer {
  /** Files in the workspace folder whose contents are only in the cloud here. */
  readonly evicted = new Set<string>();
  /** How many times the app has been started here. */
  launches = 0;
  readonly layout: ReturnType<typeof localRecordsLayout>;
  readonly name: string;
  readonly device: DeviceId;
  readonly trashDir: string;
  #arrivals: RecordArrivals | undefined;
  #client: CopierClient | undefined;
  readonly #clockMs: () => number;
  #copier: SimulatedProcess;
  /** The chats the app has judged deleted. */
  readonly #deleted = new Set<ChatId>();
  /** One delete, put back or arrival of a chat at a time, as `delete-chat.ts` has them. */
  #inTurn = createWriteQueue();
  /** Closes `workspace.db`. */
  readonly #closeDatabase: () => void;
  /** `workspace.db`, in memory, so open from one copier to the next. */
  readonly #database = new DatabaseSync(":memory:");
  #endCopier: () => void = () => undefined;
  readonly #files: SimulatedFiles;
  readonly #folderDir: string;
  readonly #machineDir: string;
  #main: SimulatedProcess;
  readonly #onError: (error: unknown) => void;
  readonly #onStopping: (chat: ChatId) => () => void;
  #records: ChatRecords | undefined;
  /** The chats with a turn under way in the app. */
  #running = new Set<ChatId>();
  /** Whether this computer's build deletes a chat by moving it to the Trash, and knows no other way. */
  readonly usesTrash: boolean;

  constructor({
    clockMs,
    device,
    files,
    folderDir,
    machineDir,
    name,
    onError,
    onStopping,
    usesTrash,
  }: {
    /** This computer's clock, which can be off. */
    clockMs: () => number;
    device: DeviceId;
    files: SimulatedFiles;
    /** The workspace's `.instrument/`. */
    folderDir: string;
    machineDir: string;
    name: string;
    /** Told what the chats' records report. */
    onError: (error: unknown) => void;
    /** Told as a delete begins to stop the chat's turn, answering what to call once that is written. */
    onStopping: (chat: ChatId) => () => void;
    usesTrash: boolean;
  }) {
    this.name = name;
    this.device = device;
    this.layout = localRecordsLayout(machineDir);
    this.trashDir = path.join(machineDir, "trash");
    this.#clockMs = clockMs;
    this.#files = files;
    this.#folderDir = folderDir;
    this.#machineDir = machineDir;
    this.#onError = onError;
    this.#onStopping = onStopping;
    this.usesTrash = usesTrash;
    this.#main = newProcess();
    this.#copier = newProcess();
    for (const dir of [
      this.layout.chatsDir,
      this.trashDir,
      this.#folderChats(),
    ]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(path.join(this.#folderDir, "workspace.json"), "{}");
    this.#closeDatabase = this.#database.close.bind(this.#database);
    this.#database.close = () => undefined;
    this.#database.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    this.#launch();
  }

  now(): Date {
    return new Date(this.#clockMs());
  }

  /** The chat's folder in the local copy. */
  chatDir(chat: ChatId): string {
    return path.join(this.layout.chatsDir, chat);
  }

  /** Whether the chat's records are here. */
  has(chat: ChatId): boolean {
    return fs.existsSync(this.chatDir(chat));
  }

  /** Whether the app lists the chat: its session has begun, and it is not deleted. */
  lists(chat: ChatId): boolean {
    return (
      this.has(chat) &&
      !this.#deleted.has(chat) &&
      fs
        .readdirSync(this.chatDir(chat))
        .some(
          (name) =>
            name.startsWith(SESSION) &&
            recordsIn(path.join(this.chatDir(chat), name))[0]?.t === "session",
        )
    );
  }

  /** Whether the app has the chat among the deleted ones, to put back. */
  hasDeleted(chat: ChatId): boolean {
    return this.has(chat) && this.#deleted.has(chat);
  }

  isInTrash(chat: ChatId): boolean {
    return fs.existsSync(path.join(this.trashDir, chat));
  }

  /** Has the app or its copier die at one of its next changes to a file, and answers which. */
  dieSoon(which: "app" | "copier", changesLeft: number): void {
    const process = which === "app" ? this.#main : this.#copier;
    process.changesLeft = changesLeft;
  }

  /** Has neither process die but at the round's word. */
  dieNoMore(): void {
    delete this.#main.changesLeft;
    delete this.#copier.changesLeft;
  }

  /** Starts again whichever process has died: the app with its copier, or the copier alone. */
  startAgain(): "app" | "copier" | undefined {
    if (!this.#main.alive) {
      this.relaunch();
      return "app";
    }
    if (!this.#copier.alive) {
      this.#endCopier();
      // Its client starts the next once its wait is over.
      vi.advanceTimersByTime(0);
      return "copier";
    }
    return undefined;
  }

  /** Ends the app where it stands, and its copier with it, and starts it. */
  relaunch(): void {
    this.end();
    this.#launch();
  }

  /** Ends the app and its copier. */
  end(): void {
    kill(this.#main);
    this.#client?.stop();
    this.#arrivals?.stop();
  }

  /** Quits the app, every write landed. */
  async quit(): Promise<void> {
    await this.#inApp(() => this.#records?.dispose());
    this.end();
  }

  /** Sends a message in the chat, starting it where it is new; answers whether the app took it. */
  async say(chat: ChatId, message: number, isNew: boolean): Promise<boolean> {
    const id = messageId(message);
    const at = this.now();
    return this.#inApp(async (records) => {
      if (isNew) {
        await records.startSession(chat, { createdAt: at, id: SESSION });
      }
      await records.appendMessage(chat, userMessage(SESSION, id, at));
      await records.appendPart(
        chat,
        textPart(SESSION, id, partId(message), `said ${message}`, at),
      );
    });
  }

  /**
   * Begins a turn on the newest message the chat shows here. Answers which,
   * and whether the app wrote so before it ended; nothing where no message
   * has arrived here, or the app ended before it looked.
   */
  async beginTurn(
    chat: ChatId,
  ): Promise<{ message: StoreId.Message; written: boolean } | undefined> {
    let message: StoreId.Message | undefined;
    const written = await this.#inApp(async (records) => {
      const read = await records.read(chat);
      message = read.chat.sessions[0]?.messages.findLast(
        ({ role }) => role === "user",
      )?.id;
      if (message) {
        this.#running.add(chat);
        await records.turnBegan(chat, SESSION, { after: message });
      }
    });
    return message && { message, written };
  }

  /** Ends the turn under way in the chat with a reply; answers whether the app wrote all of it. */
  async endTurn(
    chat: ChatId,
    reply: number,
    how: TurnOutcome,
  ): Promise<boolean> {
    const at = this.now();
    return this.#inApp(async (records) => {
      await records.appendMessage(
        chat,
        assistantMessage(SESSION, messageId(reply), at, { finishedAt: at }),
      );
      await records.turnEnded(chat, SESSION, how);
      this.#running.delete(chat);
    });
  }

  /** The turns the app reads the chat to have had. */
  async turnsOf(chat: ChatId): Promise<SessionTurn[]> {
    let turns: SessionTurn[] = [];
    await this.#inApp(async (records) => {
      turns = sessionTurns((await records.read(chat)).chat, SESSION);
    });
    return turns;
  }

  /** Renames the chat, and answers the title the app shows for it right after, or nothing where it ended first. */
  async rename(chat: ChatId, title: string): Promise<string | undefined> {
    let shown: string | undefined;
    await this.#inApp(async (records) => {
      // As `ChatWrites.setting` does.
      await records.catchUp(chat);
      await records.setting(chat, SESSION, {
        field: "title",
        value: { auto: false, text: title },
      });
      shown = titleIn(await records.read(chat));
    });
    return shown;
  }

  /** Archives the chat, or unarchives one shown as archived, and answers whether the app shows it so. */
  async archive(chat: ChatId, isArchived: boolean): Promise<boolean> {
    let shown = isArchived;
    await this.#inApp(async (records) => {
      if (isArchived && !this.usesTrash) {
        await putBackKeptByUnarchive(records, chat, SESSION, []);
      }
      await records.setting(chat, SESSION, {
        field: "archived",
        value: isArchived,
      });
      shown =
        (await records.read(chat)).chat.sessions[0]?.settings.archived?.value ??
        false;
    });
    return this.usesTrash || shown === isArchived;
  }

  /** The chat as the app shows it, which holds it open. */
  async open(
    chat: ChatId,
  ): Promise<{ messages: Set<string>; title: string | undefined }> {
    let shown = {
      messages: new Set<string>(),
      title: undefined as string | undefined,
    };
    await this.#inApp(async (records) => {
      const read = await records.read(chat);
      shown = {
        messages: new Set(
          read.chat.sessions.flatMap(({ messages }) =>
            messages.map(({ id }) => id),
          ),
        ),
        title: titleIn(read),
      };
    });
    return shown;
  }

  /** Has the copier look through the workspace folder and the app at the local copy, as a window coming forward does. */
  look(): Promise<unknown> {
    return runAs(this.#main, () => {
      this.#client?.look();
      return this.#arrivals?.look() ?? Promise.resolve();
    });
  }

  /** Has the copier do all it has waiting, sending what this computer wrote. */
  async send(): Promise<void> {
    await runAs(this.#main, () => this.#client?.settled());
  }

  /** Deletes the chats by a mark each, as `deleteChat` does, one after another as with a project. */
  async delete(
    chats: readonly ChatId[],
    onDeleting: (chat: ChatId) => (isDone: boolean) => void,
  ): Promise<void> {
    for (const chat of chats) {
      const landed = onDeleting(chat);
      const isDone = await this.#inApp((records) =>
        this.#inTurn(chat, async () => {
          await this.#stopTurn(records, chat);
          const failed = await failureOf(records.deleted(chat, SESSION));
          await this.#hideIfDeleted(records, chat);
          if (failed) {
            throw failed;
          }
        }),
      );
      landed(isDone);
    }
  }

  /** Puts the deleted chats back, as `putBackDeletedChat` does. */
  async putBackDeleted(
    chats: readonly ChatId[],
    onPutBack: (chat: ChatId, isDone: boolean) => void,
  ): Promise<void> {
    for (const chat of chats) {
      const isDone = await this.#inApp((records) =>
        this.#inTurn(chat, async () => {
          const failed = await failureOf(records.putBack(chat, SESSION));
          await this.#judge(chat);
          if (failed) {
            throw failed;
          }
        }),
      );
      onPutBack(chat, isDone);
    }
  }

  /** `takeDeletion` in `delete-chat.ts`. */
  #takeDeletion(records: ChatRecords, chat: ChatId): Promise<unknown> {
    return this.#inTurn(chat, async () => {
      if (this.#deleted.has(chat)) {
        return this.#judge(chat);
      }
      await records.landed(chat);
      if (await this.#isDeletedInFiles(chat)) {
        await this.#stopTurn(records, chat);
        await this.#hideIfDeleted(records, chat);
      }
      return undefined;
    });
  }

  /** `hideIfDeleted` in `delete-chat.ts`. */
  async #hideIfDeleted(records: ChatRecords, chat: ChatId): Promise<void> {
    await records.landed(chat);
    if (await this.#judge(chat)) {
      await records.close(chat);
      await this.#judge(chat);
    }
  }

  /** Judges the chat from its files and keeps the answer, as the index does. */
  async #judge(chat: ChatId): Promise<boolean> {
    const isDeleted = await this.#isDeletedInFiles(chat);
    if (isDeleted) {
      this.#deleted.add(chat);
    } else {
      this.#deleted.delete(chat);
    }
    return isDeleted;
  }

  async #isDeletedInFiles(chat: ChatId): Promise<boolean> {
    return typeof (await judgeChat(this.#judged(chat))) === "number";
  }

  #judged(chat: ChatId): Parameters<typeof judgeChat>[0] {
    return {
      chat,
      dir: this.chatDir(chat),
      purges: NO_PURGES,
      session: SESSION,
    };
  }

  /** What `withChatStopped` leaves in the records of a chat with a turn under way. */
  async #stopTurn(records: ChatRecords, chat: ChatId): Promise<void> {
    if (this.#running.has(chat)) {
      const stopped = this.#onStopping(chat);
      await records.turnEnded(chat, SESSION, "stopped");
      this.#running.delete(chat);
      stopped();
    }
  }

  /** Judges every chat here as the app starts, before it lists any, as the index does (`loadChatIndex`). */
  #judgeAll(): void {
    for (const name of fs.readdirSync(this.layout.chatsDir)) {
      const { data: chat } = ChatIdSchema.safeParse(name);
      if (chat && typeof judgeChatNow(this.#judged(chat)) === "number") {
        this.#deleted.add(chat);
      } else if (chat) {
        this.#deleted.delete(chat);
      }
    }
  }

  /** `finishDeletes` in `delete-chat.ts`. */
  async #finishDeletes(records: ChatRecords): Promise<void> {
    for (const chat of this.#deleted) {
      await this.#inTurn(chat, async () => {
        if (this.#deleted.has(chat)) {
          await records.finishDelete(chat, SESSION);
        }
      });
    }
  }

  /** Deletes the chat, as `trashChat` moves its records. */
  async trash(chat: ChatId): Promise<void> {
    await this.#inApp(async (records) => {
      const release = await records.refuse(chat);
      try {
        await trashRecords(chat, this.#client, () =>
          fs.promises.rename(
            this.chatDir(chat),
            path.join(this.trashDir, chat),
          ),
        );
        await records.close(chat);
      } finally {
        release();
      }
    });
  }

  /** Puts the chat back from the Trash, as `putBackChat` brings its records back. */
  async putBack(chat: ChatId): Promise<void> {
    await this.#inApp(() =>
      putBackRecords({
        chat,
        chatsDir: this.layout.chatsDir,
        copier: this.#client,
        moveBack: () =>
          fs.promises.rename(
            path.join(this.trashDir, chat),
            this.chatDir(chat),
          ),
        onError: this.#onError,
      }),
    );
  }

  /** Whether this computer's log of the chat is the same in the workspace folder, so an older build would write on after it. */
  canRunOlderBuild(chat: ChatId): boolean {
    const inFolder = this.#logInFolder(chat);
    const here = path.join(this.chatDir(chat), path.basename(inFolder));
    return (
      !this.evicted.has(inFolder) &&
      fs.existsSync(inFolder) &&
      fs.existsSync(here) &&
      fs.readFileSync(inFolder).equals(fs.readFileSync(here))
    );
  }

  /**
   * An older build, which kept no local copy, ran here in place of this one:
   * it wrote a message at the end of this device's log in the workspace
   * folder.
   */
  async sayInOlderBuild(chat: ChatId, message: number): Promise<void> {
    const inFolder = this.#logInFolder(chat);
    await this.quit();
    fs.appendFileSync(
      inFolder,
      recordLine(
        messageRecord(
          lastSeq(inFolder) + 1,
          userMessage(SESSION, messageId(message), this.now()),
        ),
      ),
    );
    this.#launch();
  }

  /** A newer build ran here in place of this one, and wrote a setting this one does not know. */
  async setInNewerBuild(chat: ChatId): Promise<void> {
    await this.quit();
    const settings = path.join(
      this.chatDir(chat),
      settingsFileName(this.device),
    );
    if (this.has(chat)) {
      const line = JSON.stringify({
        at: this.now().toISOString(),
        device: this.device,
        field: "fromNewerBuild",
        seq: lastSeq(settings) + 1,
        session: SESSION,
        t: "set",
        value: true,
      });
      const torn =
        fs.existsSync(settings) &&
        !/(^|\n)$/.test(fs.readFileSync(settings, "utf8"));
      fs.appendFileSync(settings, `${torn ? "\n" : ""}${line}\n`);
    }
    this.#launch();
  }

  /** Lets go of what a round leaves open. */
  dispose(): void {
    this.end();
    this.#closeDatabase();
  }

  /** This device's log of the chat, in the workspace folder. */
  #logInFolder(chat: ChatId): string {
    return path.join(
      this.#folderChats(),
      chat,
      `${SESSION}.${this.device}.jsonl`,
    );
  }

  #folderChats(): string {
    return path.join(this.#folderDir, "chats");
  }

  /**
   * Runs `work` in the app until it ends. Answers whether it did what it
   * was for: false where the app died first or refused it.
   */
  async #inApp(
    work: (records: ChatRecords) => Promise<void> | undefined,
  ): Promise<boolean> {
    let done = false;
    const main = this.#main;
    await this.#files.until(
      runAs(main, async () => {
        if (this.#records) {
          await work(this.#records);
          done = main.alive;
        }
      }),
    );
    return done;
  }

  #launch(): void {
    const main = newProcess();
    this.#main = main;
    this.#inTurn = createWriteQueue();
    this.#running = new Set();
    this.launches++;
    runAs(main, () => {
      const records = new ChatRecords({
        app: "0.0.0-test",
        device: this.device,
        dirOf: (chat) => this.chatDir(chat),
        fsync: false,
        now: () => this.now(),
        onError: this.#onError,
      });
      const client = new CopierClient({
        connect: () => this.#startCopier(main),
        device: this.device,
        folderDataDir: this.#folderDir,
        machineDir: this.#machineDir,
        restartDelaysMs: [0],
      });
      const arrivals = new RecordArrivals({
        chatsDir: this.layout.chatsDir,
        device: this.device,
        onArrival: async ({ chat: name }) => {
          const chat = ChatIdSchema.parse(name);
          await records.catchUp(chat);
          if (!this.usesTrash) {
            await this.#takeDeletion(records, chat);
          }
        },
        onGone: (name) => {
          const chat = ChatIdSchema.parse(name);
          this.#deleted.delete(chat);
          return records.close(chat);
        },
        watch: false,
      });
      client.onChatFiles((files) => {
        arrivals.filesArrived(files);
      });
      client.start();
      void arrivals.start();
      if (!this.usesTrash) {
        this.#judgeAll();
        // Refused as the app quits, and done at the next launch.
        this.#finishDeletes(records).catch(() => undefined);
      }
      this.#records = records;
      this.#client = client;
      this.#arrivals = arrivals;
    });
  }

  /** Starts a copier and joins it to the app, each message arriving in turn at a moment the seed picks. */
  #startCopier(main: SimulatedProcess): CopierConnection {
    const copier = newProcess();
    copier.refusesRead = (file) => this.evicted.has(file);
    this.#copier = copier;
    const toCopier = this.#messagesTo<ToCopier>(copier);
    const toMain = this.#messagesTo<FromCopier>(main);
    const running = runAs(copier, () =>
      runCopier(
        {
          device: this.device,
          folderDataDir: this.#folderDir,
          machineDir: this.#machineDir,
        },
        { close: () => undefined, onMessage: toCopier.hear, send: toMain.send },
        {
          database: () => this.#database,
          databaseRetryMs: [],
          download: (file) => {
            this.evicted.delete(file);
            return Promise.resolve();
          },
          isKeptByNameOnly: (file) => this.evicted.has(file),
          lookEveryMs: NEVER_MS,
          passEveryMs: NEVER_MS,
          sendDelayMs: NEVER_MS,
          steadyMs: 0,
          watch: false,
        },
      ),
    );
    const end = () => {
      kill(copier);
      running.close();
    };
    return {
      close: () => undefined,
      kill: end,
      onExit: (listener) => {
        this.#endCopier = () => {
          end();
          listener();
        };
      },
      onMessage: toMain.hear,
      send: toCopier.send,
    };
  }

  /** Messages to a process, in the order they were sent, each copied as one between processes is. */
  #messagesTo<T>(process: SimulatedProcess) {
    const listeners = new Set<(message: T) => void>();
    let last: Promise<void> = Promise.resolve();
    return {
      hear: (listener: (message: T) => void) => {
        listeners.add(listener);
      },
      send: (message: T) => {
        const copy = structuredClone(message);
        last = last.then(() =>
          this.#files.later(process, () => {
            for (const listener of listeners) {
              listener(copy);
            }
          }),
        );
      },
    };
  }
}

function newProcess(): SimulatedProcess {
  return { alive: true, openFiles: new Set() };
}

async function failureOf(writing: Promise<void>): Promise<Error | undefined> {
  try {
    await writing;
    return undefined;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

function titleIn(read: Awaited<ReturnType<ChatRecords["read"]>>) {
  return read.chat.sessions[0]?.settings.title?.value.text;
}

/** The highest `seq` on a line of a file, -1 where it has none. */
function lastSeq(file: string): number {
  return Math.max(-1, ...seqsIn(file));
}

/** The `seq` of each whole record of a file, in the order it holds them. */
export function seqsIn(file: string): number[] {
  return recordsIn(file).map(({ seq }) => seq);
}

/** The few fields of a record a round looks at. */
export interface RoundRecord {
  archived?: { at: string; wrote: boolean };
  at?: string;
  field?: string;
  message?: { id: string; role: string };
  seq: number;
  t?: string;
  value?: boolean | { text?: string };
}

/** Each record of a file, the lines a crash cut short left out. */
export function recordsIn(file: string): RoundRecord[] {
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        // `as`: a line the app wrote.
        return [JSON.parse(line) as RoundRecord];
      } catch {
        return [];
      }
    });
}
