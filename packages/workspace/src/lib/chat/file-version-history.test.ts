import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ok } from "neverthrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type KeptVersion, keepVersion } from "../file-versions";
import {
  fileVersionHistory,
  restoreFileVersion,
  undoableReplies,
  undoReplyFiles,
} from "./file-version-history";
import {
  beginTurnFileVersions,
  keepOriginal,
  takeOriginals,
} from "./turn-originals";
import {
  holdFilesChangedBeforeTurn,
  keepHeldOfChanged,
} from "./turn-start-files";
import { copyOnto } from "../reached-fs";
import { withCopiesHere } from "./turn-file-versions";
import { keptReader, withVersionNumbers } from "./version-records";

/** Each session's messages, as the chat's records would read them. */
const sessions = new Map<string, unknown[]>();
let dir: string;

vi.mock("../chat-info", () => ({
  chatSessions: () =>
    Promise.resolve([...sessions.keys()].map((id) => ({ id, title: "" }))),
}));
vi.mock(import("../record-folders"), async (importOriginal) => ({
  ...(await importOriginal()),
  sessionOfChat: () => "s-chat" as never,
}));
vi.mock(import("../reached-fs"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, copyOnto: vi.fn(actual.copyOnto) };
});
vi.mock("../resolve-workspace-file-path", () => ({
  resolveWorkspaceFilePaths: ({ filePaths }: { filePaths: string[] }) =>
    Promise.resolve(new Map(filePaths.map((at) => [at, at]))),
}));
// Reads a shell-spelled path (`/c/...` on Windows) as the agent's filesystem does.
vi.mock("../tool-fs", async () => {
  const { hostPathOf } = await import("../workspace-fs-layout");
  return {
    sessionToolFs: () =>
      Promise.resolve({
        fs: { readFileBuffer: (at: string) => fs.readFile(hostPathOf(at)) },
      }),
  };
});
vi.mock("../work-dir", () => ({
  workDir: () => path.join(dir, "work"),
  workFoldersRoot: () => dir,
}));
// The test's folder is the chat's own, open to write; anywhere else is not.
vi.mock("../session-layout", async () => {
  const { buildWorkspaceFsLayout } = await import("../workspace-fs-layout");
  const { ChatDirSchema, WorkDirSchema } = await import("../../schemas/paths");
  return {
    sessionLayout: () =>
      Promise.resolve(
        buildWorkspaceFsLayout({
          chatHostRoot: WorkDirSchema.parse(dir),
          recordHostRoot: ChatDirSchema.parse(path.join(dir, "records")),
        }),
      ),
  };
});
vi.mock("./asks", () => ({ thisDevice: () => "mac" }));
vi.mock("../chat-reads", () => ({
  ChatReads: {
    transcript: ({ sessionId }: { sessionId: string }) =>
      Promise.resolve(ok(sessions.get(sessionId) ?? [])),
  },
}));
vi.mock("../chat-writes", () => ({
  ChatWrites: {
    savePart: (part: {
      metadata: { messageId: string; sessionId: string };
    }) => {
      const message = (
        sessions.get(part.metadata.sessionId) as
          | { id: string; parts: unknown[] }[]
          | undefined
      )?.find((each) => each.id === part.metadata.messageId);
      message?.parts.push(part);
      return Promise.resolve(ok(undefined));
    },
  },
}));

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "version-history-"));
  sessions.clear();
  keptSoFar.clear();
});
afterEach(async () => {
  await fs.rm(dir, { force: true, recursive: true });
});

let minute = 0;

/** What each file's records kept so far, as `keepVersion` reads them. */
const keptSoFar = new Map<string, KeptVersion[]>();

/**
 * Writes `contents` to `file`, keeps a version of it, and returns its
 * record; with `round`, as a reply's version in that round of work.
 */
async function kept(file: string, contents: string, round?: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, contents);
  const before = keptSoFar.get(file) ?? [];
  const version = await keepVersion({
    file,
    folder: path.join(dir, "work", "Versions"),
    kept: before,
    ...(round !== undefined && { round }),
    taken: new Set(
      [...keptSoFar]
        .filter(([other]) => other !== file)
        .flatMap(([, versions]) =>
          versions.flatMap(({ copy }) =>
            copy === undefined ? [] : [path.basename(path.dirname(copy))],
          ),
        ),
    ),
  });
  if (version) {
    keptSoFar.set(file, [...before, { ...version, round }]);
  }
  return {
    copy: version?.copy,
    hash: version?.hash,
    hostPath: file,
    number: version?.number,
    path: path.basename(file),
    size: version?.size,
  };
}

/**
 * A turn: the ask, then a reply carrying `parts`, each `[records, kind?]`,
 * kept in `round` when it is given; a record with no number is an earlier
 * build's.
 */
function turn(
  sessionId: string,
  id: string,
  parts: [
    (Omit<Awaited<ReturnType<typeof kept>>, "number"> & { number?: number })[],
    string?,
  ][],
  round?: string,
) {
  const messages = sessions.get(sessionId) ?? [];
  sessions.set(sessionId, messages);
  const createdAt = new Date(2026, 10, 15, 12, minute++);
  messages.push(
    { id: `${id}-ask`, parts: [{ text: id, type: "text" }], role: "user" },
    {
      id,
      parts: parts.map(([files, kind], index) => ({
        data: {
          device: "mac",
          files,
          ...(kind && { kind }),
          ...(round && { round }),
        },
        metadata: {
          createdAt: new Date(createdAt.getTime() + index),
          id: `${id}-${String(index)}`,
          messageId: id,
          sessionId,
        },
        type: "data-fileVersions",
      })),
      role: "assistant",
    },
  );
}

describe("undoReplyFiles", () => {
  it("puts back the file its reply handed over, never a namesake in another folder", async () => {
    const a = path.join(dir, "a", "index.html");
    const b = path.join(dir, "b", "index.html");
    turn("s-chat", "m1", [[[await kept(a, "A0")]]]);
    turn("s-chat", "m2", [[[await kept(a, "A1")]]]);
    turn("s-chat", "m3", [[[await kept(b, "B1")]]]);
    await undoReplyFiles({ chatId: "c" as never, messageId: "m2" as never });
    expect(await fs.readFile(a, "utf8")).toBe("A0");
    expect(await fs.readFile(b, "utf8")).toBe("B1");
  });

  it("puts back what the turn started from, even when an earlier turn kept those contents", async () => {
    const file = path.join(dir, "notes.md");
    turn("s-chat", "m1", [[[await kept(file, "A")]]]);
    turn("s-chat", "m2", [[[await kept(file, "B")]]]);
    const original = await kept(file, "A");
    turn("s-chat", "m3", [[[original], "original"], [[await kept(file, "C")]]]);
    await undoReplyFiles({ chatId: "c" as never, messageId: "m3" as never });
    expect(await fs.readFile(file, "utf8")).toBe("A");
  });

  it("takes back a whole round, a task's changes included, from the chat's reply", async () => {
    const page = path.join(dir, "page.html");
    turn("s-chat", "m1", [[[await kept(page, "final", "ask-1")]]], "ask-1");
    const taskOriginal = await kept(page, "final");
    const draft = await kept(page, "draft 2", "ask-2");
    turn("s-task", "t2", [[[taskOriginal], "original"], [[draft]]], "ask-2");
    const chatOriginal = await kept(page, "draft 2");
    const final = await kept(page, "final 2", "ask-2");
    turn("s-chat", "m2", [[[chatOriginal], "original"], [[final]]], "ask-2");
    await undoReplyFiles({ chatId: "c" as never, messageId: "m2" as never });
    expect(await fs.readFile(page, "utf8")).toBe("final");
  });

  it("goes back to what the person saved between two replies of a round", async () => {
    const file = path.join(dir, "report.md");
    turn("s-chat", "m1", [[[await kept(file, "before", "ask-1")]]], "ask-1");
    turn(
      "s-chat",
      "m2",
      [
        [[await kept(file, "before")], "original"],
        [[await kept(file, "first", "ask-2")]],
      ],
      "ask-2",
    );
    // The task ends, and the chat's follow-up reply changes the file again.
    const edited = await kept(file, "first, and the person's line");
    const last = await kept(file, "second", "ask-2");
    turn("s-chat", "m3", [[[edited], "original"], [[last]]], "ask-2");
    await undoReplyFiles({ chatId: "c" as never, messageId: "m3" as never });
    expect(await fs.readFile(file, "utf8")).toBe(
      "first, and the person's line",
    );
  });

  it("takes back a whole round past a change a turn of it handed over to nobody", async () => {
    const file = path.join(dir, "report.md");
    turn("s-chat", "m1", [[[await kept(file, "before", "ask-1")]]], "ask-1");
    const start = await kept(file, "before");
    turn("s-task", "t2", [[[start], "original"]], "ask-2");
    const partway = await kept(file, "partway");
    const last = await kept(file, "after", "ask-2");
    turn("s-chat", "m2", [[[partway], "original"], [[last]]], "ask-2");
    await undoReplyFiles({ chatId: "c" as never, messageId: "m2" as never });
    expect(await fs.readFile(file, "utf8")).toBe("before");
  });

  it("takes back a whole round past what a task still at work had written", async () => {
    const chatId = "c" as never;
    const file = path.join(dir, "report.md");
    /** What a turn of the session's keeps before its first write to the file. */
    const keepsOriginal = async (sessionId: string) => {
      beginTurnFileVersions(sessionId as never, keptReader(chatId));
      await keepOriginal({
        bytes: await fs.readFile(file),
        chatId,
        hostPath: file,
        isNew: false,
        sessionId: sessionId as never,
      });
    };
    turn("s-chat", "m1", [[[await kept(file, "before", "ask-1")]]], "ask-1");
    turn(
      "s-chat",
      "m2",
      [
        [[await kept(file, "before")], "original"],
        [[await kept(file, "first", "ask-2")]],
      ],
      "ask-2",
    );
    await keepsOriginal("s-task");
    await fs.writeFile(file, "partway");
    await keepsOriginal("s-chat");
    const { files } = takeOriginals("s-chat" as never);
    turn(
      "s-chat",
      "m3",
      [[files as never, "original"], [[await kept(file, "second", "ask-2")]]],
      "ask-2",
    );
    await undoReplyFiles({ chatId, messageId: "m3" as never });
    takeOriginals("s-task" as never);
    expect(await fs.readFile(file, "utf8")).toBe("before");
  });

  it("goes back to what the person saved in a file handed over from the work folder", async () => {
    const chatId = "c" as never;
    const sessionId = "s-chat" as never;
    const page = path.join(dir, "work", "page.html");
    const scratch = path.join(dir, "work", "scratch.txt");
    turn("s-chat", "m1", [[[await kept(page, "first", "ask-1")]]], "ask-1");
    await fs.writeFile(page, "first, and the person's line");
    await fs.writeFile(scratch, "the agent's own");

    beginTurnFileVersions(sessionId, keptReader(chatId));
    for (const file of [page, scratch]) {
      await keepOriginal({
        bytes: await fs.readFile(file),
        chatId,
        hostPath: file,
        isNew: false,
        sessionId,
      });
    }
    const { files } = takeOriginals(sessionId);
    expect(files.map((file) => file.path)).toEqual(["page.html"]);
    turn(
      "s-chat",
      "m2",
      [[files as never, "original"], [[await kept(page, "second", "ask-2")]]],
      "ask-2",
    );
    await undoReplyFiles({ chatId, messageId: "m2" as never });
    expect(await fs.readFile(page, "utf8")).toBe(
      "first, and the person's line",
    );
  });

  it("undoes a task's reply from the task's own records", async () => {
    const file = path.join(dir, "report.md");
    turn("s-chat", "m1", [[[await kept(file, "first")]]]);
    turn("s-task", "t1", [[[await kept(file, "task")]]]);
    await undoReplyFiles({ chatId: "c" as never, messageId: "t1" as never });
    expect(await fs.readFile(file, "utf8")).toBe("first");
  });
});

describe("undoableReplies", () => {
  const undoable = async () =>
    (await undoableReplies({ chatId: "c" as never })).map((reply) => ({
      back: reply.back.map(({ file }) => path.relative(dir, file)),
      messageId: reply.messageId,
      stay: reply.stay,
    }));

  it("leaves out a reply that only made a new file", async () => {
    turn("s-chat", "m1", [[[await kept(path.join(dir, "sheet.png"), "new")]]]);
    expect(await undoable()).toEqual([]);
  });

  it("offers a reply that changed a file kept before it, naming what stays", async () => {
    const notes = path.join(dir, "notes.md");
    turn("s-chat", "m1", [[[await kept(notes, "A")]]]);
    turn("s-chat", "m2", [
      [[await kept(notes, "B"), await kept(path.join(dir, "new.md"), "N")]],
    ]);
    expect(await undoable()).toMatchInlineSnapshot(`
      [
        {
          "back": [
            "notes.md",
          ],
          "messageId": "m2",
          "stay": [
            "new.md",
          ],
        },
      ]
    `);
  });

  it("leaves out a reply whose file already holds what it was before", async () => {
    const notes = path.join(dir, "notes.md");
    turn("s-chat", "m1", [[[await kept(notes, "A")]]]);
    turn("s-chat", "m2", [[[await kept(notes, "B")]]]);
    await fs.writeFile(notes, "A");
    expect(await undoable()).toEqual([]);
  });

  it("leaves out a reply whose earlier copy was edited since it was kept", async () => {
    const notes = path.join(dir, "notes.md");
    const first = await kept(notes, "A");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [[[await kept(notes, "B")]]]);
    await fs.writeFile(first.copy ?? "", "edited");
    expect(await undoable()).toEqual([]);
  });

  it("leaves a file edited since the reply as it is, and puts back the rest", async () => {
    const notes = path.join(dir, "notes.md");
    const plan = path.join(dir, "plan.md");
    turn("s-chat", "m1", [[[await kept(notes, "A"), await kept(plan, "A")]]]);
    turn("s-chat", "m2", [[[await kept(notes, "B"), await kept(plan, "B")]]]);
    await fs.writeFile(notes, "B, and the person's line");
    expect(await undoable()).toEqual([
      { back: ["plan.md"], messageId: "m2", stay: ["notes.md"] },
    ]);
    await undoReplyFiles({ chatId: "c" as never, messageId: "m2" as never });
    expect(await fs.readFile(notes, "utf8")).toBe("B, and the person's line");
    expect(await fs.readFile(plan, "utf8")).toBe("A");
  });

  it("leaves a file edited between the reply and a later one to the later one's Undo", async () => {
    const notes = path.join(dir, "notes.md");
    turn("s-chat", "m1", [[[await kept(notes, "A")]]]);
    turn("s-chat", "m2", [[[await kept(notes, "B")]]]);
    const edited = await kept(notes, "B, and the person's line");
    turn("s-chat", "m3", [
      [[edited], "original"],
      [[await kept(notes, "C, and the person's line")]],
    ]);
    expect(await undoable()).toEqual([
      { back: ["notes.md"], messageId: "m3", stay: [] },
    ]);
    await undoReplyFiles({ chatId: "c" as never, messageId: "m3" as never });
    expect(await fs.readFile(notes, "utf8")).toBe("B, and the person's line");
    expect(await undoable()).toEqual([]);
  });

  it("leaves a file holding an edit the person restored from its versions", async () => {
    const chatId = "c" as never;
    const notes = path.join(dir, "notes.md");
    const first = await kept(notes, "A");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [[[await kept(notes, "B")]]]);
    await fs.writeFile(notes, "B, and the person's line");
    const { replaced } = await restoreFileVersion({
      chatId,
      copy: first.copy ?? "",
      file: notes,
    });
    await restoreFileVersion({ chatId, copy: replaced ?? "", file: notes });
    expect(await fs.readFile(notes, "utf8")).toBe("B, and the person's line");
    expect(await undoable()).toEqual([]);
  });

  it("still takes a file back past a later reply when nobody edited it between them", async () => {
    const notes = path.join(dir, "notes.md");
    turn("s-chat", "m1", [[[await kept(notes, "A")]]]);
    turn("s-chat", "m2", [[[await kept(notes, "B")]]]);
    const original = await kept(notes, "B");
    turn("s-chat", "m3", [
      [[original], "original"],
      [[await kept(notes, "C")]],
    ]);
    await undoReplyFiles({ chatId: "c" as never, messageId: "m2" as never });
    expect(await fs.readFile(notes, "utf8")).toBe("A");
  });
});

describe("fileVersionHistory", () => {
  it("goes back to what the person saved before a program the turn ran changed the file", async () => {
    const chatId = "c" as never;
    const sessionId = "s-chat" as never;
    const sheet = path.join(dir, "budget.csv");
    const list = path.join(dir, "list.csv");
    const same = path.join(dir, "same.csv");
    turn(
      "s-chat",
      "m1",
      [
        [
          [
            await kept(sheet, "v1", "ask-1"),
            await kept(list, "v1", "ask-1"),
            await kept(same, "v1", "ask-1"),
          ],
        ],
      ],
      "ask-1",
    );
    await fs.writeFile(sheet, "v1 + their rows");
    await fs.writeFile(list, "v1 + theirs, left alone by the turn");

    beginTurnFileVersions(sessionId, keptReader(chatId));
    await holdFilesChangedBeforeTurn({ chatId, sessionId });
    // As a program does it: no tool sees the write, and an edit tool that
    // changes the file after it finds the program's output there.
    await fs.writeFile(sheet, "v1 + their rows + total");
    await keepOriginal({
      bytes: await fs.readFile(sheet),
      chatId,
      hostPath: sheet,
      isNew: false,
      sessionId,
    });
    await fs.writeFile(same, "v2");
    await keepHeldOfChanged({ chatId, sessionId });
    const originals = takeOriginals(sessionId).files;
    expect(originals.map((file) => file.path)).toEqual(["budget.csv"]);

    turn(
      "s-chat",
      "m2",
      [
        [originals as never, "original"],
        [
          [
            await kept(sheet, "v1 + their rows + total", "ask-2"),
            await kept(same, "v2", "ask-2"),
          ],
        ],
      ],
      "ask-2",
    );
    await undoReplyFiles({ chatId, messageId: "m2" as never });
    expect(await fs.readFile(sheet, "utf8")).toBe("v1 + their rows");
    expect(await fs.readFile(same, "utf8")).toBe("v1");
  });

  it("goes back to it with no tool touching the file after the program", async () => {
    const chatId = "c" as never;
    const sessionId = "s-chat" as never;
    const sheet = path.join(dir, "budget.csv");
    turn("s-chat", "m1", [[[await kept(sheet, "v1", "ask-1")]]], "ask-1");
    await fs.writeFile(sheet, "v1 + their rows");

    beginTurnFileVersions(sessionId, keptReader(chatId));
    await holdFilesChangedBeforeTurn({ chatId, sessionId });
    await fs.writeFile(sheet, "v1 + their rows + total");
    await keepHeldOfChanged({ chatId, sessionId });
    const [original] = takeOriginals(sessionId).files;
    expect(await fs.readFile(original?.copy ?? "", "utf8")).toBe(
      "v1 + their rows",
    );
  });

  it("names the file a copy was kept of, not a namesake", async () => {
    const a = path.join(dir, "a", "index.html");
    const b = path.join(dir, "b", "index.html");
    const first = await kept(a, "A0");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [[[await kept(b, "B1")]]]);
    const history = await fileVersionHistory({
      chatId: "c" as never,
      path: first.copy ?? "",
    });
    expect(history?.file).toBe(a);
  });

  it("offers no copy the trim has removed, and keeps its number", async () => {
    const file = path.join(dir, "moon.svg");
    const first = await kept(file, "one");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [[[await kept(file, "two")]]]);
    await fs.rm(first.copy ?? "");
    turn("s-chat", "m3", [[[await kept(file, "three")]]]);
    expect(await listed(file)).toMatchInlineSnapshot(`
      [
        "v3 reply, now (Versions/moon.svg/v3.svg)",
        "v2 reply (Versions/moon.svg/v2.svg)",
        "v1 reply",
      ]
    `);
  });

  it("tells contents a turn left as they were once, by the number they had", async () => {
    const file = path.join(dir, "notes.md");
    turn("s-chat", "m1", [[[await kept(file, "theirs")]]]);
    turn("s-chat", "m2", [
      [[await kept(file, "theirs")], "original"],
      [[await kept(file, "ours")]],
    ]);
    turn("s-chat", "m3", [[[await kept(file, "ours")]]]);
    turn("s-chat", "m4", [[[await kept(file, "theirs")]]]);
    expect(await listed(file)).toMatchInlineSnapshot(`
      [
        "v3 reply, now (Versions/notes.md/v3.md)",
        "v2 reply (Versions/notes.md/v2.md)",
        "v1 reply (Versions/notes.md/v1.md)",
      ]
    `);
  });

  it("makes one version of a round of work, however many turns changed the file", async () => {
    const page = path.join(dir, "page.html");
    for (const round of [1, 2]) {
      const ask = `ask-${String(round)}`;
      turn(
        "s-task",
        `t${String(round)}`,
        [[[await kept(page, "draft", ask)]]],
        ask,
      );
      const original = await kept(page, "draft");
      const final = await kept(page, `final ${String(round)}`, ask);
      turn(
        "s-chat",
        `m${String(round)}`,
        [[[original], "original"], [[final]]],
        ask,
      );
    }
    const history = await fileVersionHistory({
      chatId: "c" as never,
      path: page,
    });
    expect(
      await Promise.all(
        (history?.versions ?? []).map(
          async (version) =>
            `v${String(version.number)}${version.now ? ", now" : ""}: ${await fs.readFile(version.copy ?? "", "utf8")}`,
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        "v2, now: final 2",
        "v1: final 1",
      ]
    `);
  });

  it("numbers files apart, and a task's versions among the chat's", async () => {
    const a = path.join(dir, "a.md");
    const b = path.join(dir, "b.md");
    turn("s-chat", "m1", [[[await kept(a, "a1"), await kept(b, "b1")]]]);
    turn("s-task", "t1", [[[await kept(a, "a2")]]]);
    turn("s-chat", "m2", [[[await kept(a, "a3"), await kept(b, "b2")]]]);
    expect([await listed(a), await listed(b)]).toMatchInlineSnapshot(`
      [
        [
          "v3 reply, now (Versions/a.md/v3.md)",
          "v2 reply (Versions/a.md/v2.md)",
          "v1 reply (Versions/a.md/v1.md)",
        ],
        [
          "v2 reply, now (Versions/b.md/v2.md)",
          "v1 reply (Versions/b.md/v1.md)",
        ],
      ]
    `);
  });

  it("numbers what an earlier build recorded without numbers, the same on every read", async () => {
    const file = path.join(dir, "old.md");
    const unnumbered = async (contents: string) => {
      const { number: _number, ...record } = await kept(file, contents);
      return record;
    };
    const first = await unnumbered("A");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [
      [[await unnumbered("A")], "original"],
      [[await unnumbered("B")]],
    ]);
    turn("s-chat", "m3", [[[first], "restored"]]);
    await fs.writeFile(file, "A");
    const read = () => listed(file);
    expect(await read()).toMatchInlineSnapshot(`
      [
        "v3 restored from v1, now (Versions/old.md/v1.md)",
        "v2 reply (Versions/old.md/v2.md)",
        "v1 reply (Versions/old.md/v1.md)",
      ]
    `);
    expect(await read()).toEqual(await read());
    // The transcript's cards get the same numbers.
    const messages = await withVersionNumbers(
      "c" as never,
      sessions.get("s-chat") as never,
    );
    expect(
      messages.flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "data-fileVersions"
            ? part.data.files.map((each) => each.number)
            : [],
        ),
      ),
    ).toEqual([1, 1, 2, 3]);
  });
});

/** The file's versions as its list shows them, newest first. */
async function listed(file: string) {
  const history = await fileVersionHistory({
    chatId: "c" as never,
    path: file,
  });
  return (history?.versions ?? []).map(
    (version) =>
      `v${String(version.number)} ${version.kind}${version.from === undefined ? "" : ` from v${String(version.from)}`}${version.now ? ", now" : ""}${version.copy === undefined ? "" : ` (${path.relative(path.join(dir, "work"), version.copy).split(path.sep).join("/")})`}`,
  );
}

describe("restoreFileVersion", () => {
  it("refuses a copy of a namesake in another folder", async () => {
    const a = path.join(dir, "a", "index.html");
    const b = path.join(dir, "b", "index.html");
    const ofA = await kept(a, "A0");
    turn("s-chat", "m1", [[[ofA]]]);
    turn("s-chat", "m2", [[[await kept(b, "B1")]]]);
    await expect(
      restoreFileVersion({
        chatId: "c" as never,
        copy: ofA.copy ?? "",
        file: b,
      }),
    ).rejects.toThrow("not a version");
    expect(await fs.readFile(b, "utf8")).toBe("B1");
  });

  // Undo writes as the app, outside every sandbox, where the agent wrote.
  it.skipIf(process.platform === "win32")(
    "refuses a file whose folder now links somewhere the chat can't write",
    async () => {
      const file = path.join(dir, "site", "index.html");
      const first = await kept(file, "A");
      turn("s-chat", "m1", [[[first]]]);
      turn("s-chat", "m2", [[[await kept(file, "B")]]]);
      const closed = await fs.mkdtemp(path.join(os.tmpdir(), "closed-"));
      await fs.writeFile(path.join(closed, "index.html"), "theirs");
      await fs.rm(path.join(dir, "site"), { recursive: true });
      await fs.symlink(closed, path.join(dir, "site"));
      await expect(
        restoreFileVersion({
          chatId: "c" as never,
          copy: first.copy ?? "",
          file,
        }),
      ).rejects.toThrow("can’t write");
      expect(await fs.readFile(path.join(closed, "index.html"), "utf8")).toBe(
        "theirs",
      );
      await fs.rm(closed, { force: true, recursive: true });
    },
  );

  it("puts back a copy edited since it was kept as it is now, and records that", async () => {
    const file = path.join(dir, "notes.md");
    const first = await kept(file, "A");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [[[await kept(file, "B")]]]);
    await fs.writeFile(first.copy ?? "", "edited");
    await restoreFileVersion({
      chatId: "c" as never,
      copy: first.copy ?? "",
      file,
    });
    expect(await fs.readFile(file, "utf8")).toBe("edited");
    const history = await fileVersionHistory({
      chatId: "c" as never,
      path: file,
    });
    const [restored] = history?.versions ?? [];
    expect(restored).toMatchObject({ from: 1, now: true, number: 3 });
    expect(await fs.readFile(restored?.copy ?? "", "utf8")).toBe("edited");
  });

  it("restores as the next number, a copy of its own, what it replaced kept first", async () => {
    const file = path.join(dir, "faq.md");
    turn("s-chat", "m1", [[[await kept(file, "one")]]]);
    const second = await kept(file, "two");
    turn("s-chat", "m2", [[[second]]]);
    turn("s-chat", "m3", [[[await kept(file, "three")]]]);
    // The person's own edit since the last reply.
    await fs.writeFile(file, "mine");
    const { replaced } = await restoreFileVersion({
      chatId: "c" as never,
      copy: second.copy ?? "",
      file,
    });
    expect(await fs.readFile(file, "utf8")).toBe("two");
    expect(await fs.readFile(replaced ?? "", "utf8")).toBe("mine");
    expect(await listed(file)).toMatchInlineSnapshot(`
      [
        "v5 restored from v2, now (Versions/faq.md/v5.md)",
        "v4 before-restore (Versions/faq.md/v4.md)",
        "v3 reply (Versions/faq.md/v3.md)",
        "v2 reply (Versions/faq.md/v2.md)",
        "v1 reply (Versions/faq.md/v1.md)",
      ]
    `);
  });

  it("refuses to replace a file it can't keep a copy of first", async () => {
    const file = path.join(dir, "big.bin");
    const small = await kept(file, "small");
    turn("s-chat", "m1", [[[small]]]);
    const big = Buffer.alloc(11 * 1024 * 1024, 1);
    await fs.writeFile(file, big);
    await expect(
      restoreFileVersion({
        chatId: "c" as never,
        copy: small.copy ?? "",
        file,
      }),
    ).rejects.toThrow("wasn’t restored");
    expect((await fs.stat(file)).size).toBe(big.length);
  });

  it("refuses a read-only file in words for the person, keeping nothing for it", async () => {
    const file = path.join(dir, "locked.md");
    const first = await kept(file, "one");
    turn("s-chat", "m1", [[[first]]]);
    turn("s-chat", "m2", [[[await kept(file, "two")]]]);
    await fs.chmod(file, 0o444);
    await expect(
      restoreFileVersion({
        chatId: "c" as never,
        copy: first.copy ?? "",
        file,
      }),
    ).rejects.toThrow("That file is read-only, so it wasn’t restored.");
    expect(await fs.readFile(file, "utf8")).toBe("two");
    expect(await listed(file)).toMatchInlineSnapshot(`
      [
        "v2 reply, now (Versions/locked.md/v2.md)",
        "v1 reply (Versions/locked.md/v1.md)",
      ]
    `);
    expect(
      (await fs.readdir(path.dirname(first.copy ?? ""))).toSorted(),
    ).toEqual(["v1.md", "v2.md"]);
  });
});

describe("restoreFileVersion when the write fails", () => {
  /** A file the person edited since its last version, and a restore of the first that fails. */
  const failRestore = async (write: (file: string) => Promise<void>) => {
    const file = path.join(dir, "plan.md");
    const first = await kept(file, "one");
    turn("s-chat", "m1", [[[first]]]);
    await fs.writeFile(file, "mine");
    vi.mocked(copyOnto).mockImplementationOnce(async (_from, to) => {
      await write(to);
      throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
    });
    const error: unknown = await restoreFileVersion({
      chatId: "c" as never,
      copy: first.copy ?? "",
      file,
    }).catch((thrown: unknown) => thrown);
    const versions = path.dirname(first.copy ?? "");
    return { copy: path.join(versions, "v2.md"), error, versions };
  };

  it("keeps the copy of a file it left damaged, and says where", async () => {
    const { copy, error } = await failRestore((file) =>
      fs.writeFile(file, "on"),
    );
    expect(await fs.readFile(copy, "utf8")).toBe("mine");
    expect(error).toMatchObject({
      message: `The restore didn’t finish, so the file may be damaged. A copy from just before is saved at ${copy}.`,
    });
  });

  it("removes the copy of a file it left as it was", async () => {
    const { error, versions } = await failRestore(() => Promise.resolve());
    expect(error).toMatchObject({ code: "ENOSPC" });
    expect(await fs.readdir(versions)).toEqual(["v1.md"]);
  });
});

describe("withCopiesHere", () => {
  it("keeps this computer's copies, marks another's as away, and only drops one trimmed here", async () => {
    const here = path.join(dir, "v1.svg");
    await fs.writeFile(here, "moon");
    const part = (device: string, copy?: string) => ({
      data: { device, files: [{ hash: "a", path: "moon.svg", copy }] },
      type: "data-fileVersions",
    });
    const [message] = withCopiesHere([
      {
        parts: [
          part("mac", here),
          part("mac", path.join(dir, "trimmed.svg")),
          part("laptop", here),
          part("laptop"),
        ],
      },
    ] as never); // only the fields it reads
    expect(
      message?.parts.map((each) =>
        each.type === "data-fileVersions"
          ? each.data.files.map(({ away, copy }) => ({ away, copy }))
          : [],
      ),
    ).toEqual([
      [{ away: undefined, copy: here }],
      [{ away: undefined, copy: undefined }],
      [{ away: true, copy: undefined }],
      [{ away: undefined, copy: undefined }],
    ]);
  });
});
