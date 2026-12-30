import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { StatementSync } from "node:sqlite";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { TASKS_DIR_NAME } from "../constants";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { chatDir } from "./record-folders";
import { ChatRecords, installChatRecords } from "./records/chat-records";
import { DEVICE_A, DEVICE_B } from "./records/test-records";
import { closeWorkspaceDb } from "./workspace-db";
import {
  findMessages,
  forgetMessages,
  indexedByRecords,
  indexMessages,
  kept,
  keptDeletions,
  unkept,
} from "./workspace-index";
import { usePlaces } from "../test/helpers/use-places";

const SESSION = StoreId.newSessionId();
const OTHER_SESSION = StoreId.newSessionId();

let root: string;
let chatId: ChatId;
/** The workspace's database, outside the workspace as the app keeps it. */
let databaseFile: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "workspace-index-test-"));
  chatId = createMockChatConfigForDir(
    path.join(root, TASKS_DIR_NAME, "2026-10-01-indexed-task"),
  ).chatId;
  databaseFile = path.join(root, "machine", "workspace.db");
  usePlaces({
    workspaceDbFile: AbsolutePathSchema.parse(databaseFile),
  });
  await fs.mkdir(chatDir(chatId), { recursive: true });
  // A record on disk, which is what a row stands for.
  await fs.writeFile(
    path.join(chatDir(chatId), `${SESSION}.dev_AAAAAAAA.jsonl`),
    '{"t":"session","seq":1}\n',
  );
});

afterEach(async () => {
  closeWorkspaceDb();
  await fs.rm(root, { force: true, recursive: true });
});

/** Appends to the chat's log, which is what a row's stamp stands for. */
async function append() {
  const log = path.join(chatDir(chatId), `${SESSION}.dev_AAAAAAAA.jsonl`);
  const at = await fs.stat(log);
  await fs.appendFile(log, '{"t":"message","seq":2}\n');
  // A stamp is the file's size and modification time, and a test can append
  // inside one millisecond of writing it.
  await fs.utimes(log, at.atime, new Date(at.mtimeMs + 1000));
}

/** A fresh cache over the same index, as the next launch has: nothing in memory. */
function nextLaunch() {
  closeWorkspaceDb();
  return indexedByRecords<{ said: string }>("task_statuses");
}

describe("findMessages", () => {
  const OTHER = ChatIdSchema.parse("2026-10-02-other");
  const find = (words: string) =>
    findMessages(words, { chatIds: new Set([chatId, OTHER]), limit: 5 }).map(
      (match) => [
        match.chatId === OTHER ? "other" : "first",
        match.excerpt
          .map(({ isMatch, text }) => (isMatch ? `[${text}]` : text))
          .join(""),
      ],
    );

  beforeEach(() => {
    indexMessages(chatId, [
      { at: 1, id: "a", markdown: "The Harbor Light Bakers wrote back" },
      { at: 2, id: "b", markdown: "No reply from HarborLightBakers yet" },
    ]);
    indexMessages(OTHER, [
      { at: 3, id: "c", markdown: "Bakers near the harbor, by lamp light" },
    ]);
  });

  it("finds a phrase, run together or not, by each chat's newest message", () => {
    expect(find("harbor light bak")).toEqual([
      ["first", "No reply from [HarborLightBakers] yet"],
    ]);
  });

  it("finds words said apart when no chat has them as a phrase", () => {
    expect(find("bakers lamp")).toEqual([
      ["other", "[Bakers] near the harbor, by [lamp] light"],
    ]);
  });

  // Each statement over the words runs the whole match again.
  it("reads every chat's excerpt in as many statements as one chat's", () => {
    const third = ChatIdSchema.parse("2026-10-03-third");
    indexMessages(third, [
      { at: 0, id: "d", markdown: "A harbor at low tide" },
    ]);
    const all = vi.spyOn(StatementSync.prototype, "all");
    const get = vi.spyOn(StatementSync.prototype, "get");
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const found = (chats: ChatId[]) => {
      all.mockClear();
      get.mockClear();
      const matches = findMessages("harbor", {
        chatIds: new Set(chats),
        limit: 5,
      });
      return {
        said: matches.map(({ chatId: chat, excerpt }) => [
          chat,
          excerpt.map(({ text }) => text).join(""),
        ]),
        statements: all.mock.calls.length + get.mock.calls.length,
      };
    };
    const one = found([OTHER]);
    const every = found([third, chatId, OTHER]);
    expect(every.said).toEqual([
      [OTHER, "Bakers near the harbor, by lamp light"],
      [chatId, "No reply from HarborLightBakers yet"],
      [third, "A harbor at low tide"],
    ]);
    expect(every.statements).toBe(one.statements);
  });

  it("takes punctuation as typed, never as a query", () => {
    expect(find('"harbor* OR (')).toEqual([]);
    expect(find('light" bakers')).toHaveLength(1);
  });

  it("drops a message that changed, one that is gone, and a chat forgotten", async () => {
    indexMessages(chatId, [
      { at: 1, id: "a", markdown: "The florist wrote back" },
    ]);
    expect(find("harborlight")).toEqual([]);
    expect(find("florist")).toHaveLength(1);
    await forgetMessages(OTHER);
    expect(find("bakers")).toEqual([]);
  });

  it("puts back what was forgotten of a chat that comes back unchanged", async () => {
    const said = [{ at: 1, id: "a", markdown: "The *florist* wrote back" }];
    indexMessages(OTHER, said);
    await forgetMessages(OTHER);
    expect(find("florist")).toEqual([]);
    indexMessages(OTHER, said);
    expect(find("florist")).toHaveLength(1);
  });

  it("forgets a long chat a few messages at a time, with other work between", async () => {
    indexMessages(
      OTHER,
      Array.from({ length: 95 }, (_, at) => ({
        at,
        id: at.toString(),
        markdown: `Orchard row ${at.toString()}`,
      })),
    );
    let isForgotten = false;
    const forgetting = forgetMessages(OTHER).then(() => {
      isForgotten = true;
    });
    let turns = 0;
    while (!isForgotten) {
      await new Promise(setImmediate);
      turns += 1;
    }
    await forgetting;
    expect(turns).toBeGreaterThan(5);
    expect(find("orchard")).toEqual([]);
  });
});

describe("indexedByRecords", () => {
  it("serves a value from the index on the next launch without deriving it", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: "done" }));
    };

    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "done",
    });
    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "done",
    });
    expect(derived).toBe(1);
  });

  // A process that ends mid-turn never settles the chat, and the next launch
  // has to open its records to find that out rather than read a row.
  it("puts an unsettled chat's value in the index only once it settles", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: "working" }));
    };
    let isSettled = false;
    const launch = () => {
      closeWorkspaceDb();
      const read = indexedByRecords<{ said: string }>("task_statuses");
      return () =>
        read(chatId, SESSION, derive, { isSettled: () => isSettled });
    };

    const endsMidTurn = launch();
    await endsMidTurn();
    await endsMidTurn();
    expect(derived).toBe(1);

    const settles = launch();
    await settles();
    expect(derived).toBe(2);
    isSettled = true;
    await settles();

    await launch()();
    expect(derived).toBe(2);
  });

  it("derives again once a record has been appended", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: `read ${derived}` }));
    };
    await nextLaunch()(chatId, SESSION, derive);

    await append();

    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "read 2",
    });
  });

  it("keeps its index when the workspace's folder moves", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: "done" }));
    };
    await nextLaunch()(chatId, SESSION, derive);

    usePlaces({
      rootDir: WorkspaceDirSchema.parse(path.join(root, "moved")),
    });

    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "done",
    });
    expect(derived).toBe(1);
  });

  it("starts over from an index of another version", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: "done" }));
    };
    await nextLaunch()(chatId, SESSION, derive);
    closeWorkspaceDb();

    const { DatabaseSync } = await import("node:sqlite");
    const database = new DatabaseSync(databaseFile);
    database.exec("UPDATE meta SET value = '0' WHERE key = 'workspace-index'");
    database.close();

    await nextLaunch()(chatId, SESSION, derive);
    expect(derived).toBe(2);
  });

  it("keeps nothing read around a failure, in memory or across launches", async () => {
    let derived = 0;
    const failing = () => {
      derived += 1;
      return Promise.resolve(unkept({ said: "unreadable" }));
    };
    const cache = nextLaunch();
    expect(await cache(chatId, SESSION, failing)).toEqual({
      said: "unreadable",
    });
    expect(await cache(chatId, SESSION, failing)).toEqual({
      said: "unreadable",
    });
    expect(derived).toBe(2);

    const read = await nextLaunch()(chatId, SESSION, () =>
      Promise.resolve(kept({ said: "read" })),
    );
    expect(read).toEqual({ said: "read" });
  });

  it("answers when it cannot save to an index another process has locked", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: `read ${derived}` }));
    };
    await nextLaunch()(chatId, SESSION, derive);
    await append();
    closeWorkspaceDb();

    const { DatabaseSync } = await import("node:sqlite");
    const holder = new DatabaseSync(databaseFile);
    holder.exec("BEGIN EXCLUSIVE");
    try {
      expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
        said: "read 2",
      });
    } finally {
      holder.exec("ROLLBACK");
      holder.close();
    }
    // Nothing was saved, so the next launch derives it again.
    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "read 3",
    });
  });

  it("rebuilds the index in a database SQLite cannot read, which is moved aside", async () => {
    await nextLaunch()(chatId, SESSION, () =>
      Promise.resolve(kept({ said: "first" })),
    );
    closeWorkspaceDb();
    for (const suffix of ["-wal", "-shm"]) {
      await fs.rm(`${databaseFile}${suffix}`, { force: true });
    }
    await fs.writeFile(databaseFile, "not a database, not even close to one");

    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: "rebuilt" }));
    };
    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "rebuilt",
    });
    expect(await nextLaunch()(chatId, SESSION, derive)).toEqual({
      said: "rebuilt",
    });
    expect(derived).toBe(1);
    const beside = await fs.readdir(path.dirname(databaseFile));
    expect(beside.filter((name) => name.includes(".unreadable-"))).toEqual([
      expect.stringMatching(/^workspace\.db\.unreadable-\d+$/),
    ]);
  });

  it("answers from a write still on its way rather than a row for the files without it", async () => {
    await nextLaunch()(chatId, SESSION, () =>
      Promise.resolve(kept({ said: "before" })),
    );
    const records = new ChatRecords({
      app: "0.0.0-test",
      device: DEVICE_A,
      dirOf: chatDir,
      fsync: false,
    });
    vi.spyOn(records, "isWriting").mockReturnValue(true);
    installChatRecords(records);
    try {
      expect(
        await nextLaunch()(chatId, SESSION, () =>
          Promise.resolve(kept({ said: "written" })),
        ),
      ).toEqual({ said: "written" });
    } finally {
      installChatRecords(undefined);
      await records.dispose();
    }
    // Nothing was saved over the row while the write was out.
    expect(
      await nextLaunch()(chatId, SESSION, () =>
        Promise.resolve(kept({ said: "derived" })),
      ),
    ).toEqual({ said: "before" });
  });

  it("keeps a value for what the chat held had read, not for a file it has yet to fold", async () => {
    await fs.rm(path.join(chatDir(chatId), `${SESSION}.dev_AAAAAAAA.jsonl`));
    const records = new ChatRecords({
      app: "0.0.0-test",
      device: DEVICE_A,
      dirOf: chatDir,
      fsync: false,
    });
    installChatRecords(records);
    try {
      await records.startSession(chatId, {
        createdAt: new Date(),
        id: SESSION,
      });
      // Another computer's records, synced in before this one folds them.
      await fs.writeFile(
        path.join(chatDir(chatId), `${SESSION}.${DEVICE_B}.jsonl`),
        '{"t":"message","seq":0}\n',
      );
      expect(
        await nextLaunch()(chatId, SESSION, () =>
          Promise.resolve(kept({ said: "without theirs" })),
        ),
      ).toEqual({ said: "without theirs" });
    } finally {
      installChatRecords(undefined);
      await records.dispose();
    }

    expect(
      await nextLaunch()(chatId, SESSION, () =>
        Promise.resolve(kept({ said: "with theirs" })),
      ),
    ).toEqual({ said: "with theirs" });
  });

  it("keeps its rows for another release", async () => {
    let derived = 0;
    const derive = () => {
      derived += 1;
      return Promise.resolve(kept({ said: "done" }));
    };
    await nextLaunch()(chatId, SESSION, derive);
    usePlaces({ appVersion: "99.0.0" });
    await nextLaunch()(chatId, SESSION, derive);
    expect(derived).toBe(1);
  });
});

describe("keptDeletions", () => {
  const judged = {
    deletedAt: 1_770_000_000_000,
    session: SESSION,
    stamp: "as read",
  };

  it("answers at the next launch, before the workspace's places say where", async () => {
    usePlaces({
      workspaceDbFile: undefined,
    });
    keptDeletions(databaseFile).keep([
      judged,
      { ...judged, deletedAt: null, session: OTHER_SESSION },
    ]);
    closeWorkspaceDb();

    const { deletedAt, stamp } = judged;
    expect(keptDeletions(databaseFile).read(SESSION)).toEqual({
      deletedAt,
      stamp,
    });
    expect(keptDeletions(databaseFile).read(OTHER_SESSION)).toEqual({
      deletedAt: null,
      stamp,
    });
  });

  it("keeps none of them where one could not be kept, and goes on", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    // Opens the database, which makes its tables.
    expect(keptDeletions(databaseFile).read(SESSION)).toBeUndefined();
    closeWorkspaceDb();
    const database = new DatabaseSync(databaseFile);
    database.exec(
      `CREATE TRIGGER full BEFORE INSERT ON chat_deletions WHEN NEW.id = '${OTHER_SESSION}' BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`,
    );
    database.close();
    const deletions = keptDeletions(databaseFile);

    deletions.keep([judged, { ...judged, session: OTHER_SESSION }]);
    expect(deletions.read(SESSION)).toBeUndefined();

    deletions.keep([judged]);
    expect(deletions.read(SESSION)).toBeDefined();
  });
});
