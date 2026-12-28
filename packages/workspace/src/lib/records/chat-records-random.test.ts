import { AsyncLocalStorage } from "node:async_hooks";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { noop } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { opensToAppend } from "../../test/helpers/opens-to-append";
import { type AskRecord } from "../../schemas/ask";
import { type DeviceAsk } from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { isToolPart } from "../is-tool-part";
import * as blobs from "./blobs";
import { type ChatRead, ChatRecords, type SettingChange } from "./chat-records";
import { type DeviceId } from "./device-id";
import { parseRecordFileName } from "./file-names";
import { ChatFold, type FoldedChat, foldChat } from "./fold";
import * as openLogs from "./open-log";
import * as cursors from "./own-log-cursors";
import { RecordWriter } from "./record-writer";
import { createRandom, type Random } from "./seeded-random";
import {
  assistantMessage,
  at,
  CHAT,
  DEVICE_A,
  DEVICE_B,
  messageId,
  partId,
  sessionId,
  textPart,
  toolPart,
  userMessage,
} from "./test-records";

/**
 * Every read of a chat is what a fold from scratch of its files says, with
 * the lines still on their way to them at their end: through bursts of every
 * kind of write picked by a seeded random, each step of a write held for a
 * while; files that refuse to open, take half a line or fail to sync; another
 * device's logs arriving whole, torn or replaced; this device's put back as
 * an older copy; and the process dying partway, the last line of a file cut.
 *
 * A failure names its seed and step. How the writes interleave is not the
 * seed's to say, so one can take a few runs to come back.
 * `CHAT_RECORDS_RANDOM_SEEDS` runs more of them, from
 * `CHAT_RECORDS_RANDOM_FIRST`, and says how much they tried.
 */

const FIRST = Number(process.env.CHAT_RECORDS_RANDOM_FIRST ?? 1);
const SEEDS = Number(process.env.CHAT_RECORDS_RANDOM_SEEDS ?? 4);
const STEPS = 25;

const CHAT_SESSION = sessionId(1);
const TASK_SESSION = sessionId(2);

vi.mock("./blobs", { spy: true });
vi.mock("./open-log", { spy: true });
vi.mock("./own-log-cursors", { spy: true });

/** A line the records service has folded ahead of its file. */
interface QueuedLine {
  file: string;
  /** The message with parts it is of, whose lines are all written or none. */
  group?: StoreId.Message;
  line: string;
  /**
   * `failing` from its write failing until the service has had a turn to
   * hear of it, when a read may still have it or not.
   */
  stands: "failed" | "failing" | "queued";
  /** Which opening of its session's log it was queued for, counted from 1. */
  opening?: number;
}

/** One process's records of the chat, over a folder of its own. */
interface Run {
  /** Whether files arrived that `catchUp` has not finished with. */
  arriving: boolean;
  cursors: Map<string, NonNullable<ReturnType<typeof cursors.ownLogCursor>>>;
  dir: string;
  /** Each message sent with parts, and the ids of those. */
  groups: Map<StoreId.Message, StoreId.Part[]>;
  /** By the record without its `seq`, which a line placed anew has another of. */
  lines: Map<string, QueuedLine>;
  /** How often the service set out to open each session's log, and how many of those `openLog` has been called for. */
  openings: Map<string, { asked: number; called: number }>;
  service: ChatRecords;
}

const FAULTS = [
  "append half a line",
  "append until the disk is full",
  "append whole, then fail",
  "blob",
  "open to append",
  "read again",
  "start a log",
  "sync",
] as const;

type Fault = (typeof FAULTS)[number];

const FAILED = "The disk said no";

/** What one read of the chat may say, taken in the tick it is read; nothing for one not caught up. */
interface Reading {
  expected?: FoldedChat[] | undefined;
}

const context = new AsyncLocalStorage<{
  /** The message being sent with its parts. */
  group?: StoreId.Message;
  /**
   * The lines queued for a file this write has just opened, which are refused
   * if the chat cannot be read again to give them their places in it.
   */
  opened?: ((queued: QueuedLine) => boolean) | undefined;
  reading?: Reading;
  run: Run;
}>();
const counts = {
  crashes: 0,
  faults: 0,
  lines: 0,
  rejected: 0,
  readsAtRest: 0,
  readsInFlight: 0,
  steps: 0,
  writes: 0,
};

let root = "";
let clock = 0;
let pauses = createRandom(0);
/** The next thing to fail in a folder, after `skip` of its kind that do not. */
let next: { dir: string; fault: Fault; skip: number } | undefined;

function turn(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

async function pause(): Promise<void> {
  for (let left = pauses.int(-2, 3); left > 0; left--) {
    await turn();
  }
}

function failsNow(file: string, fault: Fault): boolean {
  if (
    next?.fault !== fault ||
    !file.startsWith(`${next.dir}${path.sep}`) ||
    next.skip-- > 0
  ) {
    return false;
  }
  next = undefined;
  counts.faults += 1;
  return true;
}

function failIf(file: string, fault: Fault): void {
  if (failsNow(file, fault)) {
    throw new Error(FAILED);
  }
}

function currentRun(): Run {
  const run = context.getStore()?.run;
  if (!run) {
    throw new Error("Chat records were used outside a run");
  }
  return run;
}

function openedNow(opened: ((queued: QueuedLine) => boolean) | undefined) {
  const store = context.getStore();
  if (store) {
    store.opened = opened;
  }
}

function openingsOf({ openings }: Run, session: string) {
  const known = openings.get(session) ?? { asked: 0, called: 0 };
  openings.set(session, known);
  return known;
}

function bodyOf(line: string): string {
  return JSON.stringify({ ...JSON.parse(line), seq: undefined });
}

/** Marks the queued lines `which` picks as ones that will not be written, and the rest of a message with them. */
function fail(run: Run, which: (queued: QueuedLine) => boolean): void {
  const queuedLines = [...run.lines.values()].filter(
    ({ stands }) => stands === "queued",
  );
  const picked = new Set(queuedLines.filter(which));
  const groups = new Set([...picked].map(({ group }) => group));
  for (const queued of queuedLines) {
    if (
      picked.has(queued) ||
      (queued.group !== undefined && groups.has(queued.group))
    ) {
      queued.stands = "failing";
      setImmediate(() => {
        queued.stands = "failed";
      });
    }
  }
}

/** Every record file of a folder, by name. */
function filesIn(dir: string): Map<string, Buffer> {
  return new Map(
    nodeFs
      .readdirSync(dir)
      .filter((name) => parseRecordFileName(name) !== undefined)
      .map((name) => [name, nodeFs.readFileSync(path.join(dir, name))]),
  );
}

/** The chat as its files say it is, with the lines queued for them written. */
function expected(
  { dir, lines, service }: Run,
  { failing }: { failing: boolean },
): FoldedChat {
  const files = filesIn(dir);
  const read = service.readTo(CHAT);
  const queued = new Set([...lines.values()].map(({ file }) => file));
  for (const name of files.keys()) {
    // A log started in place of the one a line was queued for, which the
    // chat is folded again for once it is open.
    if (read && !read.get(name) && !queued.has(name)) {
      files.delete(name);
    }
  }
  for (const { file, line, stands } of lines.values()) {
    if (stands === "failed" || (stands === "failing" && !failing)) {
      continue;
    }
    const bytes = files.get(file) ?? Buffer.alloc(0);
    if (!bytes.includes(line)) {
      // A line cut short is none until its newline comes before the next.
      const whole = bytes.subarray(0, bytes.lastIndexOf("\n") + 1);
      files.set(file, Buffer.concat([whole, Buffer.from(line)]));
    }
  }
  return foldChat([...files].map(([name, bytes]) => ({ bytes, name })));
}

/** The chat with its asks by id: a fold keeps them in the order it read their files. */
function askedById({ sessions }: FoldedChat): FoldedChat {
  return {
    sessions: sessions.map((session) => ({
      ...session,
      ...(session.asks && {
        asks: session.asks.toSorted((a, b) => a.id.localeCompare(b.id)),
      }),
      ...(session.deviceAsks && {
        deviceAsks: session.deviceAsks.toSorted((a, b) =>
          a.id.localeCompare(b.id),
        ),
      }),
    })),
  };
}

function isWhole(line: string): boolean {
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
}

function lastSeq(bytes: Buffer | undefined): number {
  const seqs = (bytes?.toString() ?? "")
    .split("\n")
    .slice(0, -1)
    .flatMap((line) => /^\{"t":"\w+","seq":(\d+)/.exec(line)?.[1] ?? []);
  return Math.max(-1, ...seqs.map(Number));
}

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "chat-records-random-")),
  );
  const { open, readFile } = fs;
  vi.spyOn(fs, "open").mockImplementation(async (file, ...rest) => {
    const name = String(file);
    const [flags] = rest;
    await pause();
    if (flags === "wx") {
      failIf(name, "start a log");
    }
    if (opensToAppend(flags)) {
      failIf(name, "open to append");
    }
    const handle = await open(file, ...rest);
    if (opensToAppend(flags)) {
      const write = handle.write.bind(handle);
      Object.defineProperties(handle, {
        sync: {
          value: async () => {
            await pause();
            failIf(name, "sync");
          },
        },
        write: {
          value: async (bytes: Uint8Array) => {
            await pause();
            if (failsNow(name, "append half a line")) {
              // Of the first of several, which are written together.
              const line = bytes.indexOf(10) + 1;
              await write(bytes.subarray(0, Math.floor(line / 2)));
              throw new Error(FAILED);
            }
            if (failsNow(name, "append until the disk is full")) {
              return write(bytes.subarray(0, pauses.int(1, bytes.length - 1)));
            }
            const written = await write(bytes);
            await pause();
            failIf(name, "append whole, then fail");
            return written;
          },
        },
      });
    }
    return handle;
  });
  vi.spyOn(fs, "readFile").mockImplementation(async (...args) => {
    await pause();
    if (String(args[0]).endsWith(".jsonl")) {
      try {
        failIf(String(args[0]), "read again");
      } catch (error) {
        const store = context.getStore();
        if (store?.opened) {
          fail(store.run, store.opened);
        }
        throw error;
      }
    }
    return readFile(...args);
  });

  const { writeBlob } = await vi.importActual<typeof blobs>("./blobs");
  vi.mocked(blobs.writeBlob).mockImplementation(async (dir, name, bytes) => {
    const run = currentRun();
    await pause();
    if (failsNow(blobs.blobPath(dir, name), "blob")) {
      fail(run, ({ line }) => line.includes(name));
      throw new Error(FAILED);
    }
    await writeBlob(dir, name, bytes);
  });
  const actual = await vi.importActual<typeof openLogs>("./open-log");
  vi.mocked(openLogs.openLog).mockImplementation(async (options) => {
    const run = currentRun();
    const openings = openingsOf(run, options.header.id);
    const opening = ++openings.called;
    const ofLog = (queued: QueuedLine) => {
      const parsed = parseRecordFileName(queued.file);
      return (
        parsed?.kind === "log" &&
        parsed.session === options.header.id &&
        queued.opening === opening
      );
    };
    try {
      const writer = await actual.openLog(options);
      const written = nodeFs.readFileSync(writer.path, "utf8");
      // A log that was there after all, or says more than was thought. One
      // expected elsewhere stands until its lines are placed in this one.
      fail(
        run,
        (queued) =>
          ofLog(queued) &&
          queued.file === path.basename(writer.path) &&
          queued.line.startsWith('{"t":"session"') &&
          !written.includes(queued.line),
      );
      openedNow(ofLog);
      return writer;
    } catch (error) {
      fail(run, ofLog);
      throw error;
    }
  });
  vi.mocked(openLogs.openSettingsFile).mockImplementation(async (...args) => {
    const run = currentRun();
    const ofSettings = ({ file }: QueuedLine) =>
      parseRecordFileName(file)?.kind === "settings";
    try {
      const writer = await actual.openSettingsFile(...args);
      openedNow(ofSettings);
      return writer;
    } catch (error) {
      fail(run, ofSettings);
      throw error;
    }
  });
  vi.mocked(cursors.ownLogCursor).mockImplementation((_, session) =>
    currentRun().cursors.get(session),
  );
  vi.mocked(cursors.keepOwnLogCursor).mockImplementation(
    (_, session, name, cursor) => {
      currentRun().cursors.set(session, { cursor, name });
    },
  );

  const { appendLines } = RecordWriter.prototype;
  vi.spyOn(RecordWriter.prototype, "appendLines").mockImplementation(
    async function (this: RecordWriter, lines) {
      const run = currentRun();
      const written = new Set(lines.map(({ line }) => line));
      openedNow(undefined);
      try {
        await appendLines.call(this, lines);
      } catch (error) {
        fail(run, (queued) => written.has(queued.line));
        throw error;
      }
    },
  );
  const { chat, continuesFor, queue } = ChatFold.prototype;
  // Asked once for each opening of a log, before any line is queued for it.
  vi.spyOn(ChatFold.prototype, "continuesFor").mockImplementation(
    function (this: ChatFold, session) {
      openingsOf(currentRun(), session).asked += 1;
      return continuesFor.call(this, session);
    },
  );
  vi.spyOn(ChatFold.prototype, "queue").mockImplementation(
    function (this: ChatFold, file, line) {
      const run = currentRun();
      const { dir, lines } = run;
      const record = queue.call(this, file, line);
      if (record?.t === "delete") {
        // What it had read is in the files, never only on its way to them.
        const files = filesIn(dir);
        for (const [stem, seq] of Object.entries(record.read)) {
          const log = files.get(`${CHAT_SESSION}.${stem}.jsonl`);
          expect(lastSeq(log)).toBeGreaterThanOrEqual(seq);
        }
      }
      const body = bodyOf(line);
      const known = lines.get(body);
      if (known) {
        // Placed anew in another log than was expected, which begins with the
        // header queued for that one, or with its own.
        for (const other of lines.values()) {
          if (
            known.file !== file &&
            known.opening !== undefined &&
            other.opening === known.opening &&
            other.file === known.file &&
            other.line.startsWith('{"t":"session"')
          ) {
            other.file = file;
            if (!filesIn(dir).get(file)?.includes(other.line)) {
              other.stands = "failed";
            }
          }
        }
        Object.assign(known, { file, line });
      } else {
        counts.lines += 1;
        const parsed = parseRecordFileName(file);
        const group = context.getStore()?.group;
        lines.set(body, {
          file,
          ...(group !== undefined && record?.t !== "session" && { group }),
          line,
          stands: "queued",
          ...(parsed?.kind === "log" && {
            opening: openingsOf(run, parsed.session).asked,
          }),
        });
      }
      return record;
    },
  );
  vi.spyOn(ChatFold.prototype, "chat").mockImplementation(
    function (this: ChatFold) {
      const store = context.getStore();
      if (store?.reading) {
        const { reading, run } = store;
        // Folding what is expected reads a fold too, and is no read of the chat.
        reading.expected = run.arriving
          ? undefined
          : context.run({ run }, () =>
              ([...run.lines.values()].some(
                ({ stands }) => stands === "failing",
              )
                ? [true, false]
                : [false]
              ).map((failing) => expected(run, { failing })),
            );
      }
      return chat.call(this);
    },
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { force: true, maxRetries: 3, recursive: true });
});

function newRun(dir: string, device: DeviceId, from?: Run): Run {
  return {
    arriving: false,
    cursors: new Map(from?.cursors),
    dir,
    groups: new Map(),
    lines: new Map(),
    openings: new Map(),
    service: new ChatRecords({
      app: "0.0.0-test",
      device,
      dirOf: () => dir,
      now: () => new Date(at(0).getTime() + ++clock),
      onError: noop,
      refoldRestMs: 0,
    }),
  };
}

/** Reads the chat, and answers with what was read once it is as its files say. */
async function check(run: Run): Promise<ChatRead | undefined> {
  const reading: Reading = {};
  let read: ChatRead;
  try {
    read = await context.run({ reading, run }, () => run.service.read(CHAT));
  } catch (error) {
    if (error instanceof Error && error.message === FAILED) {
      return undefined;
    }
    throw error;
  }
  if (!reading.expected) {
    return undefined;
  }
  const chat = askedById(read.chat);
  const says = reading.expected.map(askedById);
  if (!says.some((each) => isDeepStrictEqual(chat, each))) {
    expect(chat).toEqual(says[0]);
  }
  for (const { messages } of read.chat.sessions) {
    for (const { id, parts, role } of messages) {
      // One finished since is the reply another write made of it.
      const sent = role === "user" ? (run.groups.get(id) ?? []) : [];
      expect(parts.map((part) => part.metadata.id)).toEqual(
        expect.arrayContaining(sent),
      );
    }
  }
  for (const session of read.chat.sessions) {
    for (const part of session.messages.flatMap(({ parts }) => parts)) {
      const [name] =
        (session.writtenBy.get(part.metadata.id) === DEVICE_A &&
          isToolPart(part) &&
          /sha256-\w+\.png/.exec(JSON.stringify(part.output ?? null))) ||
        [];
      if (name !== undefined) {
        await read.load(name).catch((error: unknown) => {
          // Unless its write failed since the read.
          const isGone = [...run.lines.values()].some(
            ({ line, stands }) => stands !== "queued" && line.includes(name),
          );
          if (!isGone) {
            throw error;
          }
        });
      }
    }
  }
  return read;
}

/** Checks a chat nothing is being written to. */
async function checkAtRest(run: Run): Promise<void> {
  // A chat this process had not read settles what the last one left first.
  await check(run);
  await run.service.landed(CHAT);
  await turn();
  if (!(await check(run))) {
    throw new Error("The chat could not be read");
  }
  counts.readsAtRest += 1;
  expect(run.service.isWriting(CHAT)).toBe(false);
  const files = filesIn(run.dir);
  const unwritten = [...run.lines.values()].filter(
    ({ file, line, stands }) =>
      stands === "queued" &&
      !files.get(file)?.includes(line) &&
      // A log another was opened in place of, with nothing queued for it.
      !(line.startsWith('{"t":"session"') && !files.has(file)),
  );
  expect(unwritten).toEqual([]);
  const inFiles = new Set(
    [...files]
      .filter(([name]) => parseRecordFileName(name)?.device === DEVICE_A)
      .flatMap(([, bytes]) => bytes.toString().split("\n").filter(isWhole))
      .flatMap((line) => {
        const { message, part, t } = JSON.parse(line);
        return [
          ...(t === "message" && message.role === "user" ? [message.id] : []),
          ...(t === "part" ? [part.metadata.id] : []),
        ];
      }),
  );
  for (const [id, parts] of run.groups) {
    const written = [id, ...parts].map((each) => inFiles.has(each));
    expect([id, written]).toEqual([id, written.map(() => written[0])]);
  }
  const readTo = run.service.readTo(CHAT);
  for (const [name, bytes] of files) {
    const given = bytes
      .toString()
      .split("\n")
      // A line cut short is none, and the next may have its `seq`.
      .filter(isWhole)
      .map((line) => Number(/^\{"t":"\w+","seq":(\d+)/.exec(line)?.[1]));
    expect(given).toEqual([...new Set(given)].toSorted((a, b) => a - b));
    if (bytes.toString().startsWith('{"t":"session"') && given.length > 0) {
      // All but a line cut short and ended since, which has no record.
      const unread = bytes
        .subarray(readTo?.get(name) ?? 0, bytes.lastIndexOf("\n") + 1)
        .toString();
      expect([name, unread.split("\n").filter(isWhole)]).toEqual([name, []]);
    }
  }
}

/** A one-pixel PNG, as a tool returns an image. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

/** An image no other write has, as a tool returns one. */
function imageOf(n: number) {
  return {
    base64Data: Buffer.concat([PNG, Buffer.from([n % 256])]).toString("base64"),
    mimeType: "image/png",
  };
}

const SETTINGS: ((n: number) => SettingChange)[] = [
  (n) => ({ field: "title", value: { auto: true, text: `App title ${n}` } }),
  (n) => ({ field: "title", value: { auto: false, text: `Title ${n % 5}` } }),
  (n) => ({ field: "starred", value: n % 2 === 0 }),
  (n) => ({ field: "archived", value: n % 2 === 0 }),
  () => ({ field: "unread", value: "new" }),
  () => ({ field: "unread", value: null }),
  (n) => ({ field: "project", value: `project-${n % 3}` }),
];

/** What a seed's writes have made so far, to pick from. */
interface Written {
  calls: { message: StoreId.Message; n: number; session: StoreId.Session }[];
  messages: { id: StoreId.Message; n: number; session: StoreId.Session }[];
  /** Counts up, for ids no other write has. */
  n: number;
}

type Write = (it: {
  /** A message of the session, when it has any. */
  message: { id: StoreId.Message; n: number };
  n: number;
  random: Random;
  service: ChatRecords;
  session: StoreId.Session;
  written: Written;
}) => Promise<unknown>;

const WRITES = {
  answer: ({ n, service, session }) =>
    service.answer(CHAT, session, {
      ask: partId(n % 5),
      given: { askers: [], kind: "stopped" },
    }),
  ask: ({ message, n, service, session }) => {
    const id = partId(n % 5);
    const ask: AskRecord = {
      askedAt: at(n),
      askers: [{ at: at(n), partId: id, sessionId: session }],
      device: DEVICE_A,
      id,
      kind: "question",
      messageId: message.id,
      partId: id,
      questions: [`Question ${n}?`],
      stage: { is: "open" },
    };
    return service.ask(CHAT, session, ask);
  },
  baseline: ({ n, service, session, written }) => {
    written.messages.push({ id: messageId(n), n, session });
    return service.appendMessage(CHAT, {
      id: messageId(n),
      metadata: {
        agentName: "chat",
        createdAt: at(n),
        realRole: "system",
        sessionId: session,
      },
      role: "session-context",
    });
  },
  call: ({ message, n, service, session, written }) => {
    written.calls.push({ message: message.id, n, session });
    return service.appendPart(
      CHAT,
      toolPart({
        createdAt: at(n),
        id: partId(n),
        message: message.id,
        session,
        state: "input-available",
      }),
    );
  },
  cardEdit: ({ n, random, service, session }) =>
    service.cardEdit(CHAT, session, {
      card: { fence: n % 2, partId: partId(n % 5) },
      ...(random.chance(0.7) && {
        words: { body: `Hi ${n}`, kind: "email" as const },
      }),
    }),
  deleted: ({ service }) => service.deleted(CHAT, CHAT_SESSION),
  deviceAnswer: ({ n, service, session }) =>
    service.deviceAnswer(CHAT, session, {
      ask: `ask-${n % 4}`,
      result: "taken",
    }),
  deviceAsk: ({ n, service, session }) => {
    const ask: DeviceAsk = {
      at: at(n),
      device: DEVICE_B,
      from: DEVICE_A,
      id: `ask-${n % 4}`,
      kind: "stop",
      stop: { by: "person", session },
    };
    return service.deviceAsk(CHAT, session, ask);
  },
  edit: ({ message, random, service, session, written }) =>
    service.retract(
      CHAT,
      session,
      written.messages
        .filter((each) => each.session === session && each.n >= message.n)
        .map(({ id }) => id),
      random.chance(0.7) ? message.id : undefined,
    ),
  finish: ({ message, n, service, session }) =>
    service.appendMessage(
      CHAT,
      assistantMessage(session, message.id, at(message.n), {
        finishedAt: at(n),
        usage: {
          inputTokenDetails: {
            cacheReadTokens: Number.NaN,
            cacheWriteTokens: undefined,
            noCacheTokens: 3,
          },
          inputTokens: Number.NaN,
          outputTokenDetails: { reasoningTokens: 1, textTokens: 2 },
          outputTokens: 3,
          totalTokens: 6,
        },
      }),
    ),
  putBack: ({ service }) => service.putBack(CHAT, CHAT_SESSION),
  reply: ({ n, service, session, written }) => {
    written.messages.push({ id: messageId(n), n, session });
    return service.appendMessage(
      CHAT,
      assistantMessage(session, messageId(n), at(n), {
        finishReason: "unknown",
      }),
    );
  },
  result: async ({ n, random, service, written }) => {
    const call = written.calls.pop();
    if (!call) {
      return;
    }
    await service.updatePart(
      CHAT,
      {
        messageId: call.message,
        partId: partId(call.n),
        sessionId: call.session,
      },
      () =>
        toolPart({
          createdAt: at(call.n),
          id: partId(call.n),
          message: call.message,
          more: {
            endedAt: at(n),
            output: random.chance(0.5)
              ? { image: imageOf(n) }
              : { left: undefined, stdout: `Done ${n}` },
          },
          session: call.session,
          state: "output-available",
        }),
    );
  },
  rollover: ({ message, n, service, session }) =>
    service.rollover(CHAT, session, message.id, 1000 + n),
  sent: ({ n, random, service, session, written }) => {
    const id = messageId(n);
    written.messages.push({ id, n, session });
    const parts = [
      ...[1, 2].map((part) =>
        textPart(session, id, partId(n * 1000 + part), `Hello ${part}`, at(n)),
      ),
      ...(random.chance(0.4)
        ? [
            toolPart({
              createdAt: at(n),
              id: partId(n * 1000 + 3),
              message: id,
              more: { output: { image: imageOf(n) } },
              session,
              state: "output-available",
            }),
          ]
        : []),
    ];
    const run = currentRun();
    run.groups.set(
      id,
      parts.map((part) => part.metadata.id),
    );
    return context.run({ group: id, run }, () =>
      service.appendMessageWithParts(CHAT, {
        ...userMessage(session, id, at(n)),
        parts,
        // The union of a message's roles is not told apart by a spread.
      } as SessionMessage.WithParts),
    );
  },
  setting: ({ n, random, service, session }) =>
    service.setting(CHAT, session, random.pick(SETTINGS)(n)),
  sites: ({ n, service, session }) =>
    service.sites(CHAT, session, [`host-${n}.example`]),
  stopped: ({ random, service, session }) =>
    service.stopped(CHAT, session, random.pick(["person", "agent"] as const)),
  task: ({ message, n, service }) =>
    service.startSession(
      CHAT,
      {
        createdAt: at(n),
        handle: "t1",
        id: TASK_SESSION,
        parent: CHAT_SESSION,
        startedAs: "Look into it",
      },
      { rollover: { after: message.id }, stoppedBy: "agent" },
    ),
  text: ({ message, n, service, session }) =>
    service.appendPart(
      CHAT,
      textPart(session, message.id, partId(n), `Words ${n}`, at(n)),
    ),
  tick: ({ n, service, session }) =>
    service.tick(CHAT, session, {
      checked: n % 2 === 0,
      item: `Item ${n % 3}`,
      part: partId(n % 5),
      written: false,
    }),
  turnBegan: ({ message, service, session }) =>
    service.turnBegan(CHAT, session, { after: message.id }),
  turnEnded: ({ service, session }) =>
    service.turnEnded(CHAT, session, "finished"),
} satisfies Record<string, Write>;

const KINDS: readonly (keyof typeof WRITES)[] = [
  ...(Object.keys(WRITES) as (keyof typeof WRITES)[]),
  // What a turn is mostly made of.
  "call",
  "reply",
  "result",
  "sent",
  "text",
  "text",
];

/** Asks for one write of a kind the seed picks, and answers once it is over. */
async function askForOne(
  run: Run,
  random: Random,
  written: Written,
): Promise<void> {
  const n = ++written.n;
  const session = random.chance(0.3) ? TASK_SESSION : CHAT_SESSION;
  const own = written.messages.filter((each) => each.session === session);
  const message =
    own.length === 0
      ? { id: messageId(n), n }
      : random.chance(0.5)
        ? random.pick(own)
        : (own.at(-1) ?? random.pick(own));
  counts.writes += 1;
  try {
    await context.run({ run }, async () => {
      await WRITES[random.pick(KINDS)]({
        message,
        n,
        random,
        service: run.service,
        session,
        written,
      });
    });
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !(
        error.message === FAILED ||
        // A write the disk had no room for the end of.
        /^Wrote \d+ of \d+ bytes/.test(error.message) ||
        error.message.includes("has no session")
      )
    ) {
      throw error;
    }
    counts.rejected += 1;
  }
}

function burst(
  run: Run,
  random: Random,
  written: Written,
  most: number,
): Promise<unknown> {
  return Promise.all(
    Array.from({ length: random.int(1, most) }, () =>
      askForOne(run, random, written),
    ),
  );
}

/** Copies a device's files to another's folder; the last a little short, or shorter than it was, by `random`. */
function deliver(
  device: DeviceId,
  from: string,
  to: string,
  random: Random,
): void {
  const names = [...filesIn(from).keys()].filter(
    (name) => parseRecordFileName(name)?.device === device,
  );
  nodeFs.mkdirSync(to, { recursive: true });
  for (const name of names) {
    const bytes = nodeFs.readFileSync(path.join(from, name));
    const cut = random.chance(0.2) ? random.int(1, 300) : 0;
    nodeFs.writeFileSync(
      path.join(to, name),
      bytes.subarray(0, Math.max(0, bytes.length - cut)),
    );
  }
}

/** The folder as a process that died now leaves it, a file's last bytes perhaps never written. */
function crash(run: Run, random: Random): Run {
  counts.crashes += 1;
  const dir = `${run.dir}+`;
  nodeFs.cpSync(run.dir, dir, { recursive: true });
  const own = [...filesIn(dir).keys()].filter(
    (name) => parseRecordFileName(name)?.device === DEVICE_A,
  );
  if (own.length > 0 && random.chance(0.6)) {
    const file = path.join(dir, random.pick(own));
    const bytes = nodeFs.readFileSync(file);
    const end = Math.max(0, bytes.length - random.int(1, 400));
    // Never a line's newline alone: the line would be whole, and read, once
    // the next is written after it.
    nodeFs.truncateSync(file, bytes[end] === 10 ? Math.max(0, end - 1) : end);
  }
  return newRun(dir, DEVICE_A, run);
}

/** Puts one of this device's logs back as it was some lines ago. */
async function putBackOlder(run: Run, random: Random): Promise<void> {
  await run.service.close(CHAT);
  const logs = [...filesIn(run.dir)].filter(([name]) => {
    const parsed = parseRecordFileName(name);
    return parsed?.kind === "log" && parsed.device === DEVICE_A;
  });
  if (logs.length === 0) {
    return;
  }
  const [name, bytes] = random.pick(logs);
  const lines = bytes.toString().split(/(?<=\n)/);
  await fs.writeFile(
    path.join(run.dir, name),
    lines.slice(0, random.int(1, lines.length)).join(""),
  );
  run.lines.clear();
  run.groups.clear();
}

function over(run: Run): Promise<void> {
  return context.run({ run }, () => run.service.dispose());
}

async function runSeed(seed: number): Promise<void> {
  const random = createRandom(seed);
  pauses = createRandom(seed + 1_000_000);
  let run = newRun(path.join(root, `${seed}`), DEVICE_A);
  const other = newRun(path.join(root, `${seed}-other`), DEVICE_B);
  const written: Written = { calls: [], messages: [], n: 10 };
  await context.run({ run }, () =>
    run.service.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION }),
  );

  for (let step = 1; step <= STEPS; step++) {
    counts.steps += 1;
    try {
      if (random.chance(0.1)) {
        await context.run({ run }, () => putBackOlder(run, random));
      }
      if (random.chance(0.35)) {
        next = {
          dir: run.dir,
          fault: random.pick(FAULTS),
          skip: random.int(0, 3),
        };
      }
      const first = burst(run, random, written, 6);
      const read = await check(run);
      const copy = structuredClone(read?.chat);
      let writing = true;
      const all = (async () => {
        await first;
        if (random.chance(0.4)) {
          // The other computer reads what this one wrote, and writes more.
          deliver(DEVICE_A, run.dir, other.dir, random);
          await context.run({ run: other }, async () => {
            await other.service.catchUp(CHAT);
            await burst(other, random, written, 3);
            await other.service.landed(CHAT);
          });
          const more = burst(run, random, written, 3);
          run.arriving = true;
          deliver(DEVICE_B, other.dir, run.dir, random);
          await context.run({ run }, async () => {
            while (run.arriving) {
              try {
                await run.service.catchUp(CHAT);
                run.arriving = false;
              } catch (error) {
                if (!(error instanceof Error) || error.message !== FAILED) {
                  throw error;
                }
              }
            }
          });
          await more;
        }
        await burst(run, random, written, 3);
      })().finally(() => {
        writing = false;
      });
      all.catch(noop);
      const dies = random.chance(0.08) ? random.int(1, 12) : undefined;
      let turns = 0;
      while (writing) {
        await turn();
        if (++turns === dies && !run.arriving) {
          const after = crash(run, random);
          await all;
          next = undefined;
          await over(run);
          run = after;
          break;
        }
        if (pauses.chance(0.3) && (await check(run))) {
          counts.readsInFlight += 1;
        }
      }
      await all;
      await run.service.landed(CHAT);
      await turn();
      next = undefined;
      await checkAtRest(run);
      expect(read?.chat).toEqual(copy);
      // What each was called with, which is every chat read.
      vi.clearAllMocks();
    } catch (error) {
      if (error instanceof Error) {
        error.message = `seed ${seed} step ${step}: ${error.message}`;
      }
      throw error;
    }
  }
  await over(run);
  await over(other);
}

describe("a chat read as it is written", () => {
  it(
    "is its files with what is queued for them at their end",
    { timeout: 60_000 + SEEDS * 5000 },
    async () => {
      const failed: unknown[] = [];
      for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
        await runSeed(seed).catch((error: unknown) => {
          failed.push(error);
        });
        // Its fault may not have come to a file, and its calls are kept.
        next = undefined;
        vi.clearAllMocks();
      }
      if (process.env.CHAT_RECORDS_RANDOM_SEEDS !== undefined) {
        console.log(counts);
        for (const error of failed) {
          console.log(String(error).slice(0, 200));
        }
        console.log(`${failed.length} of ${SEEDS} seeds failed`);
      }
      if (failed.length > 0) {
        throw failed[0];
      }
      expect(counts.rejected).toBeGreaterThan(0);
    },
  );
});
