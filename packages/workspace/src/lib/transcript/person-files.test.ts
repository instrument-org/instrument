import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { applyFeedEvent, TranscriptProjection } from "./feed";
import { turnsOf, type TurnsCache } from "./turns-of";

const chatId = ChatIdSchema.parse("2026-11-10-bakery-prices");
const sessionId = StoreId.newSessionId();

const INSTRUMENT = "/Users/mac-user/Instrument";
const WORK = `/Users/mac-user/.instrument/work/instrument/${chatId}`;
const ATTACHMENTS = `${INSTRUMENT}/.instrument/chats/${chatId}/attachments/msg_1`;

function stored(
  role: "assistant" | "session-context" | "user",
  parts: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): SessionMessage.WithParts {
  const messageId = StoreId.newMessageId();
  // Only the fields the projection and the reader read.
  return {
    id: messageId,
    metadata: { createdAt: new Date(0), sessionId, ...extra },
    parts: parts.map((part) => ({
      ...part,
      metadata: {
        createdAt: new Date(0),
        id: (part.id as string | undefined) ?? StoreId.newPartId(),
        messageId,
        sessionId,
      },
    })),
    role,
  } as unknown as SessionMessage.WithParts;
}

const typed = (...parts: Record<string, unknown>[]) =>
  stored("user", [{ state: "done", text: "Go on", type: "text" }, ...parts]);

/** The chat's first message, on a Mac unless said otherwise. */
const opened = (
  environment: Record<string, unknown> = {
    homeFolder: "/Users/mac-user",
    outputFolder: `${INSTRUMENT}/Files`,
    workspaceSkillsFolder: `${INSTRUMENT}/Skills`,
  },
) => stored("session-context", [], { environment });

const step = (
  tool: string,
  filePath: string,
  output: Record<string, unknown> = { filePath, state: "exists" },
) => ({
  input: { filePath },
  output,
  state: "output-available",
  toolCallId: StoreId.newPartId(),
  type: `tool-${tool}`,
});

/** A shell call, and what its facts say of files. */
const ran = (files: Record<string, unknown>[], command = "python3 x.py") => {
  const id = StoreId.newPartId();
  return [
    {
      id,
      input: { command },
      output: { exitCode: 0 },
      state: "output-available",
      toolCallId: StoreId.newPartId(),
      type: "tool-bash",
    },
    {
      data: { apps: [], counts: [], files, hosts: [], settled: true, step: id },
      type: "data-stepFacts",
    },
  ];
};

const worked = (...parts: Record<string, unknown>[]) =>
  stored("assistant", parts);

const attached = (...names: string[]) => ({
  data: {
    files: names.map((name) => ({
      agentPath: `${ATTACHMENTS}/${name}`,
      filePath: `attachments/msg_1/${name}`,
      filename: name,
    })),
  },
  type: "data-attachments",
});

const project = (folder: string) => ({
  data: { project: { folder, folders: [], id: "p1", name: "Bakery" } },
  type: "data-project",
});

/** The person's files on the chat's rows, as its window works them out. */
function filesOn(...messages: SessionMessage.WithParts[]): string[] {
  const feed = applyFeedEvent(
    undefined,
    new TranscriptProjection(sessionId, chatId).reset(messages),
  );
  return turnsOf(feed.messages, {
    isRunning: false,
    ...(feed.personFiles && { personFiles: feed.personFiles }),
    sessionId,
  }).flatMap((turn) => turn.files);
}

const FILES = `${INSTRUMENT}/Files`;

describe("the files a chat's rows show", () => {
  it("are those attached, in the project or Files folder, and handed over", () => {
    expect(
      filesOn(
        opened(),
        typed(
          attached("supplier-prices.pdf"),
          project("/Users/mac-user/Bakery"),
        ),
        worked(
          step("read_file", `${ATTACHMENTS}/supplier-prices.pdf`),
          step("edit_file", "/Users/mac-user/Bakery/menu.docx"),
          step("write_file", `${FILES}/plan.md`),
          ...ran([
            {
              change: "changed",
              path: "/Users/mac-user/Bakery/costs.xlsx",
              via: "disk",
            },
            { change: "created", path: `${WORK}/price-list.xlsx`, via: "disk" },
          ]),
          {
            data: {
              files: [{ hostPath: `${WORK}/price-list.xlsx` }],
              turnId: "t",
            },
            type: "data-fileVersions",
          },
        ),
      ),
    ).toEqual([
      `${ATTACHMENTS}/supplier-prices.pdf`,
      "/Users/mac-user/Bakery/menu.docx",
      `${FILES}/plan.md`,
      "/Users/mac-user/Bakery/costs.xlsx",
      `${WORK}/price-list.xlsx`,
    ]);
  });

  it.each([
    ["a script in the work folder", "./compare.py"],
    ["a download in the work folder", `${WORK}/downloads/table.csv`],
    [
      "notes kept in the chat's records",
      `${INSTRUMENT}/.instrument/chats/${chatId}/notes/n.md`,
    ],
    ["a skill", `${INSTRUMENT}/Skills/bread/SKILL.md`],
    ["a memory", `${INSTRUMENT}/Memory/prices.md`],
    ["a hidden folder of the project's", `${INSTRUMENT}/.venv/lib/a.py`],
    ["a package a tool put there", `${INSTRUMENT}/node_modules/a/index.js`],
    ["a file no record speaks for", "/Users/mac-user/Desktop/other.pdf"],
    ["a path out of a given folder", `${FILES}/../../Desktop/other.pdf`],
  ])("leave out %s", (_, path) => {
    // The project is the whole Instrument folder, which holds most of these.
    expect(
      filesOn(
        opened(),
        typed(project(INSTRUMENT)),
        worked(step("write_file", path), step("read_file", path)),
      ),
    ).toEqual([]);
  });

  it("are one for an attachment read from either copy of the chat's records", () => {
    const copy = `/Users/mac-user/Library/Application Support/Instrument/machine/m1/records/chats/${chatId}/attachments/msg_1`;
    expect(
      filesOn(
        opened(),
        typed(attached("a.pdf")),
        worked(
          step("read_file", `${copy}/a.pdf`),
          step("read_file", `${ATTACHMENTS}/a.pdf`),
        ),
      ),
    ).toEqual([`${copy}/a.pdf`]);
  });

  it("are one attached where it is, and no other beside it", () => {
    const path = "/Users/mac-user/Desktop/a.pdf";
    expect(
      filesOn(
        opened(),
        typed({
          data: { files: [{ agentPath: path, filePath: path, filename: "a" }] },
          type: "data-attachments",
        }),
        worked(
          step("read_file", path),
          step("read_file", "/Users/mac-user/Desktop/b.pdf"),
        ),
      ),
    ).toEqual([path]);
  });

  it.each([
    ["the home folder", "/Users/mac-user", "/Users/mac-user/a.pdf"],
    [
      "another account's home folder",
      "/Users/linux-user",
      "/Users/linux-user/a.pdf",
    ],
    ["the folder of every drive", "/Volumes", "/Volumes/Backup/a.pdf"],
    [
      "what an app keeps",
      "/Users/mac-user/Library/Caches/x",
      "/Users/mac-user/Library/Caches/x/a.pdf",
    ],
    [
      "the chats' work folders",
      "/Users/mac-user/.instrument/work",
      `${WORK}/compare.py`,
    ],
    ["a scratch folder", "/private/tmp/x", "/private/tmp/x/a.py"],
  ])("take no word from a grant of %s", (_, folder, path) => {
    expect(
      filesOn(
        opened(),
        typed({
          data: { folders: [{ access: "write", path: folder }] },
          type: "data-permissionAnswer",
        }),
        worked(step("read_file", path)),
      ),
    ).toEqual([]);
  });

  it("take in a synced drive, which macOS keeps in Library", () => {
    const drive = "/Users/mac-user/Library/CloudStorage/Drive/Bakery";
    expect(
      filesOn(
        opened(),
        typed({
          data: { added: [{ path: drive }] },
          type: "data-folderChanges",
        }),
        worked(step("read_file", `${drive}/a.pdf`)),
      ),
    ).toEqual([`${drive}/a.pdf`]);
  });

  it("take in the Files folder wherever the person keeps it", () => {
    const folder = "/private/tmp/Instrument/Files";
    expect(
      filesOn(
        opened({ homeFolder: "/Users/mac-user", outputFolder: folder }),
        worked(step("read_file", `${folder}/a.pdf`)),
      ),
    ).toEqual([`${folder}/a.pdf`]);
  });

  it("leave out the chat's own folder, where an earlier build put finished work", () => {
    const folder = `${INSTRUMENT}/Chats/Bakery prices`;
    expect(
      filesOn(
        opened({ homeFolder: "/Users/mac-user", outputFolder: folder }),
        worked(step("write_file", `${folder}/compare.py`)),
      ),
    ).toEqual([]);
  });

  it("leave out what a command's words say it read, and what it deleted", () => {
    expect(
      filesOn(
        opened(),
        worked(
          ...ran([
            { change: "read", path: `${FILES}/a.pdf`, via: "command" },
            { change: "changed", path: `${FILES}/b.pdf`, via: "command" },
            { change: "deleted", path: `${FILES}/c.pdf`, via: "disk" },
          ]),
        ),
      ),
    ).toEqual([]);
  });

  it("leave out a call that failed and one that listed a folder", () => {
    expect(
      filesOn(
        opened(),
        worked(
          step("read_file", `${FILES}/a.pdf`, {
            filePath: `${FILES}/a.pdf`,
            state: "does-not-exist",
          }),
          step("read_file", `${FILES}/2026.12`, {
            filePath: `${FILES}/2026.12`,
            state: "is-directory",
          }),
          {
            ...step("edit_file", `${FILES}/b.md`),
            output: undefined,
            state: "output-error",
          },
        ),
      ),
    ).toEqual([]);
  });

  it("take in a call still running, but not one that may turn out to list a folder", () => {
    const running = (path: string) => ({
      ...step("read_file", path),
      output: undefined,
      state: "input-available",
    });
    expect(
      filesOn(
        opened(),
        worked(running(`${FILES}/a.pdf`), running(`${FILES}/Receipts`)),
      ),
    ).toEqual([`${FILES}/a.pdf`]);
  });

  it("know Windows' paths in either spelling and any case", () => {
    const home = "C:\\Users\\windows-user";
    expect(
      filesOn(
        opened({
          homeFolder: home,
          outputFolder: `${home}\\Instrument\\Files`,
          workspaceSkillsFolder: `${home}\\Instrument\\Skills`,
        }),
        typed(project(`${home}\\Bakery`)),
        worked(
          step("read_file", "/c/Users/windows-user/bakery/Menu.docx"),
          step("edit_file", `${home}\\Bakery\\menu.docx`),
          step(
            "read_file",
            "/c/Users/windows-user/Instrument/Skills/x/SKILL.md",
          ),
          step("read_file", `${home}\\AppData\\Local\\Temp\\a.py`),
        ),
      ),
    ).toEqual(["/c/Users/windows-user/bakery/Menu.docx"]);
  });

  it("count a file handed over once, by its path in the work folder or whole", () => {
    expect(
      filesOn(
        opened(),
        worked(
          step("write_file", "./letter.md"),
          ...ran([
            { change: "changed", path: `${WORK}/letter.md`, via: "disk" },
          ]),
          step("write_file", "./draft/letter.md"),
          {
            data: { files: [{ hostPath: `${WORK}/letter.md` }], turnId: "t" },
            type: "data-fileVersions",
          },
        ),
      ),
    ).toEqual(["./letter.md"]);
  });

  it("are those the person marked a place in, by either path of one in the work folder", () => {
    const path = "/Users/mac-user/Desktop/menu.docx";
    const mark = (file: string) => ({
      file: { name: "menu", path: file },
      instruction: "Shorten this",
      target: "page 1",
    });
    expect(
      filesOn(
        opened(),
        typed({
          data: { asks: [mark(path), mark(`${WORK}/letter.md`)] },
          type: "data-asks",
        }),
        worked(
          step("read_file", path),
          step("read_file", "/Users/mac-user/Desktop/other.docx"),
          step("edit_file", "./letter.md"),
        ),
      ),
    ).toEqual([path, "./letter.md"]);
  });

  it("are none for a copy the app kept that no reply handed over", () => {
    expect(
      filesOn(
        opened(),
        worked(step("write_file", "./compare.py"), {
          data: {
            files: [{ hostPath: `${WORK}/compare.py` }],
            kind: "before",
            turnId: "t",
          },
          type: "data-fileVersions",
        }),
      ),
    ).toEqual([]);
  });
});

describe("what the feed says of the person's files", () => {
  it("comes again only with a message that says something new, and leaves settled turns as they were", () => {
    const projection = new TranscriptProjection(sessionId, chatId);
    const settled = [
      opened(),
      typed(),
      worked(step("read_file", `${FILES}/a.pdf`)),
    ];
    const first = applyFeedEvent(undefined, projection.reset(settled));
    const cache: TurnsCache = new Map();
    const draw = (feed: typeof first) =>
      turnsOf(
        feed.messages,
        {
          isRunning: true,
          ...(feed.personFiles && { personFiles: feed.personFiles }),
          sessionId,
        },
        cache,
      );
    // The turn after it, so that the first is settled.
    const next = projection.update({ changed: [typed()], removed: [] });
    expect(next).not.toHaveProperty("personFiles");
    const held = applyFeedEvent(first, next!);
    const before = draw(held);

    const said = projection.update({
      changed: [typed(project("/Users/mac-user/Bakery"))],
      removed: [],
    });
    const after = applyFeedEvent(held, said!);
    expect(after.personFiles?.folders).toEqual([
      FILES,
      "/Users/mac-user/Bakery",
    ]);
    expect(draw(after)[0]).toBe(before[0]);
    expect(before[0]?.files).toEqual([`${FILES}/a.pdf`]);
  });

  it("puts a file on a settled turn once the record that speaks for it arrives", () => {
    const projection = new TranscriptProjection(sessionId, chatId);
    const first = applyFeedEvent(
      undefined,
      projection.reset([
        opened(),
        typed(),
        worked(step("read_file", "/Users/mac-user/Bakery/menu.docx")),
        typed(),
      ]),
    );
    const cache: TurnsCache = new Map();
    const files = (feed: typeof first) =>
      turnsOf(
        feed.messages,
        {
          isRunning: false,
          ...(feed.personFiles && { personFiles: feed.personFiles }),
          sessionId,
        },
        cache,
      )[0]?.files;
    expect(files(first)).toEqual([]);
    const said = projection.update({
      changed: [typed(project("/Users/mac-user/Bakery"))],
      removed: [],
    });
    expect(files(applyFeedEvent(first, said!))).toEqual([
      "/Users/mac-user/Bakery/menu.docx",
    ]);
  });
});
