import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../rpc/publisher";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { WINDOW_ID } from "../schemas/window-id";
import { markChat, purgeChat } from "../test/helpers/chat-marks";
import { TypedError } from "./errors";
import { chatFolderName } from "./chat-folder-name";
import { chatSessions, chatTitle, getChatInfos } from "./chat-info";
import { ChatWrites } from "./chat-writes";
import { initializeChat } from "./initialize-chat";
import { newChatId } from "./new-chat-id";
import { writingChatRecords } from "./records/chat-records";
import {
  logFileName,
  parseRecordFileName,
  settingsFileName,
} from "./records/file-names";
import { recordLine } from "./records/record";
import {
  startRecordArrivals,
  stopRecordArrivals,
} from "./records/take-arrivals";
import { DEVICE_A, DEVICE_B, DEVICE_C, header } from "./records/test-records";
import {
  chatDir,
  chatIds,
  chatSessionIn,
  chatIdTaken,
  chatOfSession,
  chatsToJudgeAgain,
  deletedChats,
  forgetChat,
  forgetChatFolders,
  isChatDeleted,
  judgeChatAgain,
  type KeptDeletions,
  loadChatIndex,
  placeChat,
  readPurgesAgain,
  resolveChat,
  sessionOfChat,
  withholdChats,
} from "./record-folders";
import { workDir } from "./work-dir";
import { workspacePlaces } from "./workspace-places";
import { usePlaces } from "../test/helpers/use-places";
import { NO_MODELS } from "../test/helpers/no-models";

// Each test reuses its chats' names in a fresh folder, so a store kept open
// on disk would outlive the folder it was opened in.

const SESSION = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0B");

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "record-folders-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    legacyTasksDir: WorkspaceDirSchema.parse(path.join(rootDir, "tasks")),
  });
  await fs.mkdir(path.join(rootDir, "template"));
  forgetChatFolders();
});

afterEach(async () => {
  // The records hold what each chat they opened read, and the next test
  // makes chats of the same names in a fresh folder.
  for (const chatId of opened.splice(0)) {
    await writingChatRecords()?.close(chatId);
  }
  forgetChatFolders();
  await fs.rm(rootDir, { force: true, recursive: true });
});

/**
 * A task folder inside a chat, as an earlier version left a fork, which
 * nothing reads now.
 */
async function leaveTaskFolder(chat: string, name: string) {
  const dir = path.join(rootDir, "chats", chat, "tasks", name, ".instrument");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, "settings.json"),
    JSON.stringify({ fork: true, name, workdir: chat }),
  );
  return name;
}

const opened: ChatId[] = [];

async function makeChat(name: string, sessionId = SESSION) {
  const chatId = ChatIdSchema.parse(name);
  opened.push(chatId);
  const made = await initializeChat({
    chatId,
    sessionId,
  });
  expect(made.isOk()).toBe(true);
  return chatId;
}

/** Where `dir` is in the workspace, spelled with `/` on every platform. */
function relative(dir: string) {
  return path.relative(rootDir, dir).replaceAll(path.sep, "/");
}

describe("chat folder names", () => {
  it("names a migrated 1.x task's chat the way a task was named, with a shorter slug", () => {
    const taken = new Set(["2026-09-24-transcribe-the-new-20"]);
    expect([
      chatFolderName({
        date: new Date(2026, 8, 24),
        isTaken: (name) => taken.has(name),
        title: "Transcribe the new 20-minute Just Press Record note",
      }),
      chatFolderName({
        date: new Date(2026, 8, 24),
        isTaken: () => false,
        title: "🎧",
      }),
    ]).toMatchInlineSnapshot(`
      [
        "2026-09-24-transcribe-the-new-20-2",
        "2026-09-24-chat",
      ]
    `);
  });
});

describe("record folders", () => {
  it("puts a chat under chats/, and knows no task folder inside one", async () => {
    const chat = await makeChat("2026-09-24-transcribe-a-note");
    const left = await leaveTaskFolder(chat, "2026-09-24-a-fork");

    expect(relative(chatDir(chat))).toBe("chats/2026-09-24-transcribe-a-note");
    expect(chatOfSession(SESSION)).toBe(chat);
    expect(sessionOfChat(chat)).toBe(SESSION);
    expect(resolveChat(chat)).toBe(chat);
    expect(resolveChat(left)).toBeUndefined();
    const chats = await getChatInfos(NO_MODELS, {
      direction: "desc",
      sortBy: "updatedAt",
    });
    expect(chats.map((info) => info.id)).toEqual([chat]);
    // The window keeps its scope's id, and no record folder.
    expect(() => chatDir(WINDOW_ID)).toThrow("No chat has the id window.");
    expect(chatIdTaken(WINDOW_ID)).toBe(true);
  });

  it("finds chats from disk in a fresh process, and still no task inside one", async () => {
    const chat = await makeChat("2026-09-24-transcribe-a-note");
    const left = await leaveTaskFolder(chat, "2026-09-24-a-fork");
    forgetChatFolders();
    await loadChatIndex();

    expect(chatOfSession(SESSION)).toBe(chat);
    expect(resolveChat(left)).toBeUndefined();
  });

  it("keeps ids unique across chats", async () => {
    const chat = await makeChat("2026-09-24-transcribe-a-note");

    expect(chatIdTaken(chat)).toBe(true);
    const fallback = newChatId({
      preferredFolderName: ChatIdSchema.parse(chat),
      prompt: "Transcribe a note",
    });
    expect(fallback).not.toBe(chat);
    expect(fallback).toMatch(
      /^\d{4}-\d{2}-\d{2}-transcribe-a-note-[0-9a-z]{4}$/,
    );
  });

  it("makes a chat's records, and no work folder until its agent needs one", async () => {
    await fs.writeFile(path.join(rootDir, "template", "package.json"), "{}");
    const chat = await makeChat("2026-09-24-transcribe-a-note");

    expect(
      (await fs.readdir(chatDir(chat))).map(
        (name) => parseRecordFileName(name)?.kind,
      ),
    ).toEqual(["log"]);
    await expect(fs.access(workDir(chat))).rejects.toThrow(/ENOENT/);
  });
});

describe("resolveChat", () => {
  it("says a chat is one", async () => {
    const chat = await makeChat("2026-09-24-transcribe-a-note");

    expect(resolveChat(chat)).toBe(chat);
  });

  it.each([
    ["an id no chat has", "2026-09-24-never-made"],
    ["the window, which is no chat", WINDOW_ID],
    ["a string that is no id", "Not An Id"],
  ])("answers none for %s", (_label, id) => {
    expect(resolveChat(id)).toBeUndefined();
  });

  it("refuses a folder for an id no chat has", () => {
    expect(() => chatDir(ChatIdSchema.parse("2026-09-24-never-made"))).toThrow(
      "No chat has the id 2026-09-24-never-made.",
    );
  });

  it("finds a chat made on disk behind the index, and no task flat under tasks/", async () => {
    await makeChat("2026-09-24-a-chat");
    // The index has been read; these folders appear after it.
    await fs.mkdir(path.join(rootDir, "tasks", "made-elsewhere"), {
      recursive: true,
    });
    await fs.mkdir(path.join(rootDir, "chats", "2026-09-25-other"), {
      recursive: true,
    });
    const other = StoreId.newSessionId();
    await fs.writeFile(
      path.join(
        rootDir,
        "chats",
        "2026-09-25-other",
        logFileName(other, DEVICE_A),
      ),
      recordLine(header(0, { device: DEVICE_A, id: other })),
    );

    expect(resolveChat("made-elsewhere")).toBeUndefined();
    expect(resolveChat("2026-09-25-other")).toBe("2026-09-25-other");
  });

  it("forgets a chat once its folder is gone", async () => {
    const chat = await makeChat("2026-09-24-transcribe-a-note");
    await fs.rm(chatDir(chat), { force: true, recursive: true });
    forgetChat(chat);

    expect(resolveChat(chat)).toBeUndefined();
    expect(chatOfSession(SESSION)).toBeUndefined();
  });
});

describe("a chat's own session", () => {
  /** A log of `id` from `device`, holding its header and nothing else. */
  async function writeHeader(
    dir: string,
    id: StoreId.Session,
    device: typeof DEVICE_A,
    parent?: StoreId.Session,
  ) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, logFileName(id, device)),
      recordLine(header(0, { device, id, ...(parent && { parent }) })),
    );
  }

  const OWN = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0B");
  // Older than the chat's own, which no task the app starts ever is, so the
  // headers have to be read rather than the names sorted.
  const TASK = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0A");

  it("is the session no other one was started from, whichever device wrote it", async () => {
    const dir = path.join(rootDir, "chats", "2026-09-25-two-devices");
    await writeHeader(dir, TASK, DEVICE_A, OWN);
    await writeHeader(dir, OWN, DEVICE_B);

    expect(await chatSessionIn(dir)).toBe(OWN);
  });

  it.each([
    ["missing", undefined],
    ["damaged", '{"chatSessionId": "ses_'],
    ["naming another session", JSON.stringify({ chatSessionId: TASK })],
  ])("lists a chat whose settings.json is %s", async (_what, settings) => {
    const dir = path.join(rootDir, "chats", "2026-09-25-settings");
    await writeHeader(dir, OWN, DEVICE_A);
    if (settings !== undefined) {
      await fs.writeFile(path.join(dir, "settings.json"), settings);
    }

    expect(sessionOfChat(ChatIdSchema.parse("2026-09-25-settings"))).toBe(OWN);
    const chats = await getChatInfos(NO_MODELS, {
      direction: "desc",
      sortBy: "updatedAt",
    });
    expect(chats.map((info) => info.id)).toEqual(["2026-09-25-settings"]);
    opened.push(ChatIdSchema.parse("2026-09-25-settings"));
  });

  it("is what a chat still on its chat.db named in settings.json, until it has records", async () => {
    const dir = path.join(rootDir, "chats", "2026-09-25-on-its-database");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "settings.json"),
      JSON.stringify({ chatSessionId: OWN }),
    );

    expect(await chatSessionIn(dir)).toBe(OWN);
  });

  it("is none for a folder holding only a task's log, until the chat's own arrives", async () => {
    const dir = path.join(rootDir, "chats", "2026-09-25-task-first");
    await writeHeader(dir, TASK, DEVICE_A, OWN);

    expect(await chatSessionIn(dir)).toBeUndefined();
    expect(resolveChat("2026-09-25-task-first")).toBeUndefined();

    await writeHeader(dir, OWN, DEVICE_B);

    expect(resolveChat("2026-09-25-task-first")).toBe("2026-09-25-task-first");
    expect(sessionOfChat(ChatIdSchema.parse("2026-09-25-task-first"))).toBe(
      OWN,
    );
  });

  it("is none for a folder of several sessions where no header is the chat's own", async () => {
    const dir = path.join(rootDir, "chats", "2026-09-25-no-root");
    const other = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0C");
    await writeHeader(dir, TASK, DEVICE_A, OWN);
    await writeHeader(dir, other, DEVICE_A, OWN);
    // The chat's own log, started and not yet given its header.
    await fs.writeFile(path.join(dir, logFileName(OWN, DEVICE_B)), "");

    expect(await chatSessionIn(dir)).toBeUndefined();
  });

  it("is none for a folder with neither", async () => {
    const dir = path.join(rootDir, "chats", "2026-09-25-empty");
    await fs.mkdir(dir, { recursive: true });

    expect(await chatSessionIn(dir)).toBeUndefined();
  });
});

describe("the index read before its first use", () => {
  const OWN = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0B");
  const NAME = ChatIdSchema.parse("2026-10-30-from-another-device");

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function writeChat(name: ChatId) {
    const dir = path.join(rootDir, "chats", name);
    await fs.mkdir(dir, { recursive: true });
    const log = path.join(dir, logFileName(OWN, DEVICE_A));
    await fs.writeFile(
      log,
      recordLine(header(0, { device: DEVICE_A, id: OWN })),
    );
    return log;
  }

  /** What reads a file's contents, synchronously or not. */
  function spyOnReads() {
    return [
      vi.spyOn(fsSync, "openSync"),
      vi.spyOn(fsSync, "readFileSync"),
      vi.spyOn(fsSync, "readSync"),
      vi.spyOn(fsSync.promises, "open"),
      vi.spyOn(fsSync.promises, "readFile"),
    ];
  }

  /** Every file stats as one with contents and no blocks on disk: kept in the cloud only. */
  function evictEverything() {
    const stat = fsSync.promises.stat;
    vi.spyOn(fsSync.promises, "stat").mockImplementation(async (file) =>
      Object.assign(await stat(file), { blocks: 0 }),
    );
    const statSync = fsSync.statSync;
    vi.spyOn(fsSync, "statSync").mockImplementation((file) =>
      Object.assign(statSync(file), { blocks: 0 }),
    );
  }

  it("answers from memory once loadChatIndex has read it", async () => {
    await writeChat(NAME);
    await loadChatIndex();
    const reads = spyOnReads();

    expect(chatIds()).toEqual([NAME]);
    expect(resolveChat(NAME)).toBe(NAME);
    expect(sessionOfChat(NAME)).toBe(OWN);
    expect(chatOfSession(OWN)).toBe(NAME);
    expect(reads.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0, 0, 0]);
  });

  // At launch the copier brings chats into the local copy while the index is
  // read and before the arrivals start, which take what is there as seen.
  it("adds a chat whose folder arrived after the index was read and before the arrivals started", async () => {
    await loadChatIndex();
    await writeChat(NAME);
    const publish = vi.spyOn(publisher, "publish");
    const places = workspacePlaces();
    const arrivals = await startRecordArrivals({
      chatsDir: places.chatsDir,
      device: places.deviceId,
    });
    try {
      await arrivals.look([]);

      expect(chatIds()).toEqual([NAME]);
      expect(publish).toHaveBeenCalledWith("record.changed", {
        id: NAME,
        kind: "session",
      });
    } finally {
      stopRecordArrivals();
    }
  });

  // A chat a launch left on its database reads as one with nothing in it,
  // and a message sent there would keep every later launch from converting
  // it, so nothing can reach it as a chat until it is converted.
  it("knows no chat in a folder a launch left on its database", async () => {
    await writeChat(NAME);
    withholdChats([NAME]);
    try {
      await loadChatIndex();

      expect(chatIds()).toEqual([]);
      expect(resolveChat(NAME)).toBeUndefined();
    } finally {
      withholdChats([]);
    }
    await loadChatIndex();
    expect(chatIds()).toEqual([NAME]);
  });

  it.runIf(process.platform === "darwin")(
    "adds a chat whose log is kept by name only once it downloads",
    async () => {
      const log = await writeChat(NAME);
      evictEverything();
      const publish = vi.spyOn(publisher, "publish");
      // Held until the test lets the download finish.
      let download = () => undefined as void;
      const downloaded = new Promise<void>((resolve) => {
        download = resolve;
      });
      const realOpen = fsSync.promises.open;
      const open = vi
        .spyOn(fsSync.promises, "open")
        .mockImplementation(async (...args) => {
          await downloaded;
          return realOpen(...args);
        });

      await loadChatIndex();

      expect(chatIds()).toEqual([]);
      download();
      await vi.waitFor(() => {
        expect(chatIds()).toEqual([NAME]);
      });
      expect(open.mock.calls.map(([file]) => file)).toEqual([log]);
      expect(publish).toHaveBeenCalledWith("record.changed", {
        id: NAME,
        kind: "session",
      });
    },
  );

  it.runIf(process.platform === "darwin")(
    "passes over a log kept by name only when looking for a chat it has not seen, and adds the chat once it downloads",
    async () => {
      await loadChatIndex();
      const log = await writeChat(NAME);
      evictEverything();
      const readSync = vi.spyOn(fsSync, "readSync");
      const readFileSync = vi.spyOn(fsSync, "readFileSync");

      expect(resolveChat(NAME)).toBeUndefined();
      expect(readSync).not.toHaveBeenCalled();
      expect(readFileSync).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(chatIds()).toEqual([NAME]);
      });
      expect(resolveChat(NAME)).toBe(NAME);
      expect(log).toContain(NAME);
    },
  );
});

describe("a deleted chat", () => {
  const OTHER = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0C");
  const DELETED = ChatIdSchema.parse("2026-10-30-old-plans");

  /** Two chats, one of them deleted on another computer, and that one's folder. */
  async function oneOfTwoDeleted() {
    const kept = await makeChat("2026-10-30-garden");
    await makeChat(DELETED, OTHER);
    const dir = chatDir(DELETED);
    await markChat(dir, "delete");
    return { dir, kept };
  }

  const devices = () => path.join(rootDir, "devices");

  function expectNoChat(id: ChatId, session: StoreId.Session) {
    expect(chatIds()).not.toContain(id);
    expect(resolveChat(id)).toBeUndefined();
    expect(() => chatDir(id)).toThrow(TypedError.NotFound);
    expect(sessionOfChat(id)).toBeUndefined();
    expect(chatOfSession(session)).toBeUndefined();
  }

  it("is no chat to the index, but to what asks for deleted ones", async () => {
    const { kept } = await oneOfTwoDeleted();
    await loadChatIndex();

    expect(chatIds()).toEqual([kept]);
    expectNoChat(DELETED, OTHER);
    expect(deletedChats()).toEqual([DELETED]);
    expect(isChatDeleted(DELETED)).toBe(true);
    expect(isChatDeleted(kept)).toBe(false);
    // Its id names a folder that is still here.
    expect(chatIdTaken(DELETED)).toBe(true);
    expect(() => placeChat(DELETED, OTHER)).toThrow("already has the id");
  });

  it("is not found where the index had not heard of it", async () => {
    const { dir } = await oneOfTwoDeleted();
    const away = path.join(rootDir, "away");
    await fs.rename(dir, away);
    await loadChatIndex();
    expect(deletedChats()).toEqual([]);
    await fs.rename(away, dir);

    expectNoChat(DELETED, OTHER);
    expect(deletedChats()).toEqual([DELETED]);
  });

  it("is listed where a file of it can't be read", async () => {
    const { dir, kept } = await oneOfTwoDeleted();
    await fs.mkdir(path.join(dir, logFileName(OTHER, DEVICE_C)));
    await loadChatIndex();

    expect(chatIds().toSorted()).toEqual([kept, DELETED].toSorted());
    expect(await judgeChatAgain(DELETED)).toBe(false);
  });

  it("is judged from its files again only once they or its purges change", async () => {
    const { dir, kept } = await oneOfTwoDeleted();
    const rows = new Map<string, { deletedAt: null | number; stamp: string }>();
    const keeps = {
      keep: (judged: Parameters<KeptDeletions["keep"]>[0]) => {
        for (const { session, ...row } of judged) {
          rows.set(session, row);
        }
      },
      read: (session: StoreId.Session) => rows.get(session),
    };
    await loadChatIndex(undefined, { kept: keeps });
    expect(deletedChats()).toEqual([DELETED]);

    // The kept answers turned round, so an answer read from them shows.
    for (const [session, row] of rows) {
      rows.set(session, {
        ...row,
        deletedAt: row.deletedAt === null ? 0 : null,
      });
    }
    await loadChatIndex(undefined, { kept: keeps });
    expect(chatIds()).toEqual([DELETED]);
    expect(await chatsToJudgeAgain()).toEqual([]);

    await fs.appendFile(path.join(dir, settingsFileName(DEVICE_B)), "\n");
    expect(await chatsToJudgeAgain()).toEqual([DELETED]);
    await loadChatIndex(undefined, { kept: keeps });
    expect(deletedChats().toSorted()).toEqual([kept, DELETED].toSorted());

    await purgeChat(devices(), kept);
    await readPurgesAgain();
    expect(await chatsToJudgeAgain()).toEqual([kept]);
  });

  it("comes after one deleted since by its last delete, and one only purged comes last", async () => {
    const purged = await makeChat("2026-10-30-garden");
    const once = await makeChat("2026-10-30-shed", StoreId.newSessionId());
    const often = await makeChat("2026-10-30-fence", StoreId.newSessionId());
    await purgeChat(devices(), purged);
    await markChat(chatDir(once), "delete", { at: new Date("2026-11-02") });
    // Each in a log of its own, and the newest is neither the first nor the
    // last of them by name.
    for (const day of ["2026-10-31", "2026-11-01", "2026-11-03"]) {
      await markChat(chatDir(often), "delete", { at: new Date(day) });
    }
    await loadChatIndex();

    expect(deletedChats()).toEqual([often, once, purged]);
  });

  it("is one another computer purged, whose id no new chat takes", async () => {
    const chat = await makeChat("2026-10-30-garden");
    const gone = ChatIdSchema.parse("2026-10-29-purged-everywhere");
    await purgeChat(devices(), chat);
    await purgeChat(devices(), gone);
    await loadChatIndex();

    // Nothing was said in the chat, so the purge had read all there is.
    expect(deletedChats()).toEqual([chat]);
    expect(chatIdTaken(gone)).toBe(true);
    expect(chatIdTaken("2026-10-29-another")).toBe(false);
  });
});

describe("chat titles", () => {
  // The chat list shows an untitled chat by its opening words, and every
  // other reader of its title (a report, a chip) has to say the same.
  it("reads an untitled chat by its opening ask, as the list shows it", async () => {
    const chat = await makeChat("2026-10-22-hello-world");
    const createdAt = new Date();
    const messageId = StoreId.newMessageId();
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt, sessionId: SESSION },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId: SESSION,
            },
            text: "hello world",
            type: "text",
          },
        ],
        role: "user",
      },
      chat,
    );
    expect(written.isOk()).toBe(true);

    expect(await chatTitle(chat)).toBe("hello world");
    expect(await chatSessions(chat)).toEqual([
      { id: SESSION, parentId: undefined, title: "hello world" },
    ]);
  });
});
