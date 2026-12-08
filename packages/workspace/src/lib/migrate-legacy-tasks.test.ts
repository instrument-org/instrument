import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import superjson from "superjson";
import { ulid } from "ulid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { projectRecords, projectsStore } from "./chat/project-records";
import {
  makeHeldLegacyProjects,
  migrateLegacyTasks,
} from "./migrate-legacy-tasks";
import { runningPlace } from "./synced-store/held-stores";
import { legacyProjectsDir } from "./workspace-layout";
import {
  readProjects,
  writeProject as saveProject,
} from "./chat/legacy-projects";
import { permissionSettingsOf } from "./permissions/rules";
import { addProjectFoldersSync } from "./permissions/project-folders";

let root: string;
let machineDir: string;

/** The workspace the migration writes, as this computer. */
const place = () => ({ ...runningPlace(), rootDir: root });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-legacy-tasks-"));
  machineDir = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-machine-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { force: true, recursive: true });
  fs.rmSync(machineDir, { force: true, recursive: true });
});

/** The folders granted under each project in this computer's permission settings, by id. */
function projectFolders(): Record<string, string[]> {
  const { projects } = permissionSettingsOf(
    JSON.parse(
      fs.readFileSync(path.join(machineDir, "permissions.json"), "utf8"),
    ),
  );
  return Object.fromEntries(
    Object.entries(projects).map(([id, project]) => [
      id,
      project.folders.map((folder) => folder.path),
    ]),
  );
}

interface FixtureMessage {
  metadata?: Record<string, unknown>;
  parts: FixturePart[];
  role: "assistant" | "session-context" | "user";
}

interface FixturePart {
  data?: unknown;
  input?: unknown;
  state?: string;
  text?: string;
  type: string;
}

const JUNE_23 = Date.parse("2026-06-23T21:47:33.119Z");

/** The conversation a chat holds, one line per part, as the chat's agent will read it. */
function conversationIn(chat: string): string[] {
  const db = new DatabaseSync(
    path.join(root, ".instrument", "chats", chat, ".instrument", "chat.db"),
    {
      readOnly: true,
    },
  );
  try {
    const rows = db
      .prepare("select key, blob from sessions order by key")
      .all()
      .map((row) => ({
        key: String(row.key),
        value: superjson.parse<Record<string, unknown>>(String(row.blob)),
      }));
    const messages = rows
      .filter((row) => row.key.startsWith("messages:"))
      .map((row) => row.value);
    return messages.flatMap((message) =>
      rows
        .filter(
          (row) =>
            row.key.startsWith(`parts:`) &&
            row.key.includes(`:${String(message.id)}:`),
        )
        .map(({ value: part }) => {
          const detail =
            part.type === "text"
              ? String(part.text)
              : JSON.stringify(part.data);
          return `${String(message.role)} ${String(part.type)}: ${detail}`;
        }),
    );
  } finally {
    db.close();
  }
}

/** A task as 1.x left it: its settings, and a database of sessions in the store's shape. */
function legacyTask(
  name: string,
  {
    sessions = [],
    settings = {},
  }: {
    sessions?: { at?: number; messages: FixtureMessage[]; title?: string }[];
    settings?: Record<string, unknown>;
  },
) {
  const chatDir = path.join(root, "tasks", name);
  writeJson(path.join(chatDir, ".instrument", "settings.json"), {
    createdAt: new Date(JUNE_23).toISOString(),
    createdWithAppVersion: "1.2.0",
    lastActivityAt: new Date(JUNE_23 + 60_000).toISOString(),
    name: "Rotating red square video",
    ...settings,
  });
  const db = new DatabaseSync(path.join(chatDir, ".instrument", "task.db"));
  db.exec(
    "CREATE TABLE sessions (key TEXT PRIMARY KEY, value TEXT, blob BLOB, created_at TEXT, updated_at TEXT)",
  );
  const insert = db.prepare("insert into sessions (key, blob) values (?, ?)");
  let at = JUNE_23;
  for (const session of sessions) {
    at = session.at ?? at;
    const sessionId = `ses_${ulid(at)}`;
    insert.run(
      `sessions:${sessionId}`,
      stored({ createdAt: new Date(at), id: sessionId, title: session.title }),
    );
    for (const message of session.messages) {
      at += 1000;
      const messageId = `msg_${ulid(at)}`;
      insert.run(
        `messages:${sessionId}:${messageId}`,
        stored({
          id: messageId,
          metadata: { createdAt: new Date(at), sessionId, ...message.metadata },
          role: message.role,
        }),
      );
      for (const part of message.parts) {
        at += 1;
        const partId = `prt_${ulid(at)}`;
        insert.run(
          `parts:${sessionId}:${messageId}:${partId}`,
          stored({
            ...part,
            metadata: {
              createdAt: new Date(at),
              id: partId,
              messageId,
              sessionId,
            },
          }),
        );
      }
    }
    at += 60_000;
  }
  db.close();
  return chatDir;
}

function readJson(...segments: string[]): Record<string, unknown> {
  // A settings file this suite wrote itself.
  return JSON.parse(
    fs.readFileSync(path.join(root, ...segments), "utf8"),
  ) as Record<string, unknown>;
}

function sessionOf(chat: string): Record<string, unknown> {
  const db = new DatabaseSync(
    path.join(root, ".instrument", "chats", chat, ".instrument", "chat.db"),
    {
      readOnly: true,
    },
  );
  try {
    const row = db
      .prepare("select blob from sessions where key like 'sessions:%'")
      .get();
    return superjson.parse(String(row?.blob));
  } finally {
    db.close();
  }
}

function stored(value: unknown): Buffer {
  return Buffer.from(superjson.stringify(value));
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function writeProject(
  name: string,
  {
    folders = [],
    id,
    instructions = "",
  }: { folders?: unknown[]; id: string; instructions?: string },
) {
  // Where the layout sweep moves 1.x's `projects/` before this migration runs.
  const dir = path.join(legacyProjectsDir(root), name);
  writeJson(path.join(dir, ".instrument", "settings.json"), {
    createdAt: "2026-06-26T11:23:50.372Z",
    folders,
    id,
  });
  fs.writeFileSync(path.join(dir, "AGENTS.md"), instructions);
}

const ONE_ASK: { messages: FixtureMessage[] }[] = [
  {
    messages: [
      {
        parts: [
          { text: "You are a general-purpose AI assistant", type: "text" },
        ],
        role: "session-context",
      },
      {
        parts: [
          {
            text: "Use FFmpeg to make me a short video of a rotating red square.",
            type: "text",
          },
        ],
        role: "user",
      },
      {
        metadata: { modelId: "auto", providerId: "instrument" },
        parts: [
          { type: "step-start" },
          { text: "thinking", type: "reasoning" },
          {
            input: { command: "ffmpeg" },
            state: "output-available",
            type: "tool-bash",
          },
        ],
        role: "assistant",
      },
      {
        metadata: { modelId: "auto", providerId: "instrument" },
        parts: [
          {
            text: "Done! [Open it](output/square.mp4), or see [the docs](https://example.com).\n\n```files\noutput/square.mp4\n```",
            type: "text",
          },
          {
            data: {
              files: [
                { filePath: "output/square.mp4", status: "added" },
                { filePath: "output/draft.mp4", status: "added" },
                { filePath: "output/draft.mp4", status: "deleted" },
                { filePath: "work/skills/ffmpeg/SKILL.md", status: "added" },
                { filePath: "output/gone.mp4", status: "added" },
              ],
            },
            type: "data-fileChanges",
          },
        ],
        role: "assistant",
      },
    ],
  },
];

describe("migrateLegacyTasks", () => {
  it("makes a 1.x task into a chat, in its own folder, holding what the user saw", async () => {
    const chatDir = legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    fs.mkdirSync(path.join(chatDir, "output"));
    fs.writeFileSync(path.join(chatDir, "output", "square.mp4"), "video");

    expect(await migrateLegacyTasks(root, machineDir)).toEqual({
      adoptedCount: 1,
      emptyCount: 0,
      leftOver: 0,
      unreadable: [],
    });

    const chat = "2026-06-23-rotating-red-square";
    expect(fs.readdirSync(path.join(root, ".instrument", "chats"))).toEqual([
      chat,
    ]);
    expect(fs.readdirSync(path.join(root, "tasks"))).toEqual([]);
    // The task's folder is the chat's: its files where its replies named them,
    // and no task inside it.
    expect(
      fs.readFileSync(
        path.join(root, ".instrument", "chats", chat, "output", "square.mp4"),
        "utf8",
      ),
    ).toBe("video");
    expect(
      fs.existsSync(path.join(root, ".instrument", "chats", chat, "tasks")),
    ).toBe(false);
    expect(
      fs
        .readdirSync(
          path.join(root, ".instrument", "chats", chat, ".instrument"),
        )
        .toSorted(),
    ).toEqual(["chat.db", "settings.json"]);
    // The task's own record, set aside.
    expect(
      fs
        .readdirSync(
          path.join(root, ".instrument", ".pre-chats", "task-records", chat),
        )
        .toSorted(),
    ).toEqual(["settings.json", "task.db"]);

    const settings = readJson(
      ".instrument",
      "chats",
      chat,
      ".instrument",
      "settings.json",
    );
    expect(settings).toMatchObject({
      createdAt: "2026-06-23T21:47:33.119Z",
      createdWithAppVersion: "1.2.0",
      lastActivityAt: "2026-06-23T21:48:33.119Z",
    });
    // The task held no folders, so the chat holds no grants.
    expect(settings.grants).toEqual([]);
    const session = sessionOf(chat);
    expect(settings.chatSessionId).toBe(session.id);
    expect(session).toMatchObject({
      title: "Rotating red square video",
      titleSettledAt: new Date(JUNE_23),
    });

    // Text, not bytes, which the store refuses to read.
    const db = new DatabaseSync(
      path.join(root, ".instrument", "chats", chat, ".instrument", "chat.db"),
      { readOnly: true },
    );
    expect(
      db.prepare("select distinct typeof(blob) as type from sessions").all(),
    ).toEqual([{ type: "text" }]);
    db.close();

    expect(conversationIn(chat)).toMatchInlineSnapshot(`
      [
        "user text: Use FFmpeg to make me a short video of a rotating red square.",
        "assistant text: Done! [Open it](output/square.mp4), or see [the docs](https://example.com).

      \`\`\`files
      output/square.mp4
      \`\`\`",
      ]
    `);
  });

  it("leaves each chat read, but for one whose task 1.x had marked unread", async () => {
    legacyTask("2026-06-23-read", { sessions: ONE_ASK });
    legacyTask("2026-06-24-unread", {
      sessions: ONE_ASK,
      settings: { name: "Unread one", unreadIndicator: { kind: "completed" } },
    });
    legacyTask("2026-06-25-by-hand", {
      sessions: ONE_ASK,
      settings: {
        name: "By hand",
        unreadIndicator: { kind: "completed", manual: true },
      },
    });

    await migrateLegacyTasks(root, machineDir);

    const read = sessionOf("2026-06-23-rotating-red-square");
    expect(read.unreadAt).toBeUndefined();
    const unread = sessionOf("2026-06-23-unread-one");
    expect(unread.unreadAt).toBeInstanceOf(Date);
    expect(unread.unreadByUser).toBeUndefined();
    // A mark the user put on the task stays theirs.
    expect(sessionOf("2026-06-23-by-hand").unreadByUser).toBe(true);
  });

  // A 1.x task the user never named still lists by what they said, and one
  // with nothing to go by by a word, never by an empty title.
  it.each([
    [
      "its first words",
      ONE_ASK,
      "Use FFmpeg to make me a short video of a rotating red square.",
    ],
    [
      "a word, when all they sent was a file",
      [
        {
          messages: [
            {
              parts: [
                {
                  data: {
                    files: [
                      {
                        filePath: "photo.png",
                        filename: "photo.png",
                        mimeType: "image/png",
                        size: 1,
                      },
                    ],
                  },
                  type: "data-attachments",
                },
              ],
              role: "user",
            },
          ],
        },
      ] satisfies { messages: FixtureMessage[] }[],
      "Chat",
    ],
  ])("titles an unnamed task by %s", async (_, sessions, title) => {
    legacyTask("2026-06-23-untitled", { sessions, settings: { name: "  " } });

    expect((await migrateLegacyTasks(root, machineDir)).adoptedCount).toBe(1);

    const [chat = ""] = fs.readdirSync(path.join(root, ".instrument", "chats"));
    expect(sessionOf(chat).title).toBe(title);
  });

  it("grants the chat the task's folders", async () => {
    legacyTask("2026-06-23-make-me-a-bike", {
      sessions: [
        {
          messages: [
            { parts: [{ text: "make me a bike", type: "text" }], role: "user" },
            {
              metadata: { modelId: "m", providerId: "p" },
              parts: [
                {
                  text: "Saved.\n\n```files\n/mnt/My bikes/bike.png\n/mnt/Me/notes.md\n```",
                  type: "text",
                },
              ],
              role: "assistant",
            },
          ],
        },
      ],
      settings: {
        name: "Bike",
        state: {
          attachedFolders: {
            // Lent by a project, which is gone once the task is a chat's.
            "My bikes": {
              access: "read-write",
              createdAt: 2,
              id: "01M0TK69A9HZTK4A32J3VC7R9R",
              mountName: "My bikes",
              path: "/Users/someone/Documents/bikes",
              source: "project",
            },
            Me: {
              access: "read-write",
              createdAt: 3,
              id: "01M0TK69A9HZTK4A32J3VC7R9S",
              mountName: "Me",
              path: "/Users/someone",
              source: "user",
            },
          },
        },
      },
    });

    await migrateLegacyTasks(root, machineDir);

    const chat = "2026-06-23-bike";
    expect(
      readJson(".instrument", "chats", chat, ".instrument", "settings.json")
        .grants,
    ).toEqual([
      {
        grantedAt: new Date(2).toISOString(),
        path: "/Users/someone/Documents/bikes",
        source: "attached",
      },
      {
        grantedAt: new Date(3).toISOString(),
        path: "/Users/someone",
        source: "attached",
      },
    ]);
    expect(conversationIn(chat).at(-1)).toBe(
      "assistant text: Saved.\n\n```files\n/mnt/My bikes/bike.png\n/mnt/Me/notes.md\n```",
    );
  });

  it("stars a pinned task's chat", async () => {
    legacyTask("2026-06-23-pinned", {
      sessions: ONE_ASK,
      settings: { pinnedAt: "2026-07-01T00:00:00.000Z" },
    });

    await migrateLegacyTasks(root, machineDir);

    expect(sessionOf("2026-06-23-rotating-red-square").starredAt).toEqual(
      new Date("2026-07-01T00:00:00.000Z"),
    );
  });

  it("copies the words of every session in order, into the chat's one", async () => {
    legacyTask("2026-06-23-two-sessions", {
      sessions: [
        {
          messages: [
            { parts: [{ text: "first ask", type: "text" }], role: "user" },
          ],
        },
        {
          messages: [
            { parts: [{ text: "second ask", type: "text" }], role: "user" },
            {
              metadata: { modelId: "m", providerId: "p" },
              parts: [{ text: "second answer", type: "text" }],
              role: "assistant",
            },
          ],
        },
      ],
    });

    await migrateLegacyTasks(root, machineDir);

    expect(conversationIn("2026-06-23-rotating-red-square")).toEqual([
      "user text: first ask",
      "user text: second ask",
      "assistant text: second answer",
    ]);
  });

  it("keeps the files the user sent where its messages name them", async () => {
    const chatDir = legacyTask("2026-06-23-photo", {
      sessions: [
        {
          messages: [
            {
              parts: [
                { text: "what is this?", type: "text" },
                {
                  data: {
                    files: [
                      {
                        filename: "cat.png",
                        filePath: "attachments/cat.png",
                        mimeType: "image/png",
                        size: 3,
                      },
                    ],
                  },
                  type: "data-attachments",
                },
              ],
              role: "user",
            },
          ],
        },
      ],
    });
    fs.mkdirSync(path.join(chatDir, "attachments"));
    fs.writeFileSync(path.join(chatDir, "attachments", "cat.png"), "cat");

    await migrateLegacyTasks(root, machineDir);

    const chat = "2026-06-23-rotating-red-square";
    expect(
      fs.readFileSync(
        path.join(root, ".instrument", "chats", chat, "attachments", "cat.png"),
        "utf8",
      ),
    ).toBe("cat");
    expect(conversationIn(chat)[1]).toBe(
      'user data-attachments: {"files":[{"filename":"cat.png","filePath":"attachments/cat.png","mimeType":"image/png","modifiedAt":0,"size":3}]}',
    );
  });

  it("makes 1.x projects into projects, joining one of the same name, and files their tasks' chats under them", async () => {
    await saveProject(
      {
        created: new Date("2026-09-17T17:07:55.000Z"),
        emoji: "🛒",
        id: "top_01M2R5DNCH9PJ09F2CV1VEMM77",
        instructions: "Prefer Target.",
        name: "Shopping",
      },
      { place: place() },
    );
    addProjectFoldersSync({
      machineDir,
      paths: ["/Users/someone/Lists"],
      projectId: "top_01M2R5DNCH9PJ09F2CV1VEMM77",
    });
    writeProject("Shopping", {
      // 1.x stored a folder as its path, or as its path and access.
      folders: [
        "/Users/someone/Lists",
        { access: "read-only", path: "/Users/someone/Receipts" },
      ],
      id: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
      instructions: "Ship to home.",
    });
    writeProject("🐛 Bug tasks", {
      id: "prj_01M00Q67JH4P7FHH53ZBHH2XWZ",
      instructions: "File in Linear.",
    });
    legacyTask("2026-06-23-shopping", {
      sessions: ONE_ASK,
      settings: {
        name: "Buy socks",
        projectId: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
      },
    });
    legacyTask("2026-06-23-bug", {
      sessions: ONE_ASK,
      settings: { name: "A bug", projectId: "prj_01M00Q67JH4P7FHH53ZBHH2XWZ" },
    });

    await migrateLegacyTasks(root, machineDir);
    expect(
      await makeHeldLegacyProjects({ machineDir, place: place() }),
    ).toEqual({ left: 0, made: 1 });

    const projects = await readProjects(place());
    expect(
      projects.map(({ emoji, instructions, name }) => ({
        emoji,
        instructions,
        name,
      })),
    ).toEqual([
      {
        emoji: "🐛",
        instructions: "File in Linear.",
        name: "Bug tasks",
      },
      {
        emoji: "🛒",
        instructions: "Prefer Target.\n\nShip to home.",
        name: "Shopping",
      },
    ]);
    // The 1.x project's folders join the ones granted under the project on
    // this computer, and none goes into the project's file.
    expect(projectFolders()).toEqual({
      top_01M2R5DNCH9PJ09F2CV1VEMM77: [
        "/Users/someone/Lists",
        "/Users/someone/Receipts",
      ],
    });
    expect(
      fs.readFileSync(
        path.join(root, "Projects", "Shopping", "AGENTS.md"),
        "utf8",
      ),
    ).not.toContain("folders");
    // A project made from a 1.x project keeps its id.
    expect(projects.find((project) => project.name === "Bug tasks")?.id).toBe(
      "prj_01M00Q67JH4P7FHH53ZBHH2XWZ",
    );
    // Filed under the 1.x project's id, which is read as the project it
    // joined.
    expect(sessionOf("2026-06-23-buy-socks").project).toBe(
      "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
    );
    expect(
      projectRecords(await projectsStore(place())).get(
        "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
      ),
    ).toMatchObject({
      legacyId: "top_01M2R5DNCH9PJ09F2CV1VEMM77",
      retired: true,
    });
    expect(sessionOf("2026-06-23-a-bug").project).toBe(
      "prj_01M00Q67JH4P7FHH53ZBHH2XWZ",
    );
    expect(
      readJson(
        ".instrument",
        "chats",
        "2026-06-23-a-bug",
        ".instrument",
        "settings.json",
      ).projectId,
    ).toBeUndefined();
    expect(fs.existsSync(legacyProjectsDir(root))).toBe(false);
    expect(
      fs
        .readdirSync(path.join(root, ".instrument", ".pre-chats", "projects"))
        .toSorted(),
    ).toEqual(["Shopping", "🐛 Bug tasks"]);
  });

  it("keeps two 1.x projects whose names meet at a project's length apart, on every boot", async () => {
    writeProject("Marketing campaign spring 2025", {
      folders: ["/Users/someone/2025"],
      id: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
    });
    writeProject("Marketing campaign spring 2026", {
      folders: ["/Users/someone/2026"],
      id: "prj_01M00Q67JH4P7FHH53ZBHH2XWZ",
    });
    legacyTask("2026-06-23-spring", {
      sessions: ONE_ASK,
      settings: { name: "Plan", projectId: "prj_01M00Q67JH4P7FHH53ZBHH2XWZ" },
    });

    await migrateLegacyTasks(root, machineDir);
    expect(
      await makeHeldLegacyProjects({ machineDir, place: place() }),
    ).toEqual({ left: 0, made: 2 });
    legacyTask("2026-06-24-later", { sessions: ONE_ASK });
    await migrateLegacyTasks(root, machineDir);
    expect(
      await makeHeldLegacyProjects({ machineDir, place: place() }),
    ).toEqual({ left: 0, made: 0 });

    const folders = projectFolders();
    expect(
      (await readProjects(place())).map(({ id, name }) => ({
        folders: folders[id],
        id,
        name,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "folders": [
            "/Users/someone/2026",
          ],
          "id": "prj_01M00Q67JH4P7FHH53ZBHH2XWZ",
          "name": "Marketing campaign spr 2",
        },
        {
          "folders": [
            "/Users/someone/2025",
          ],
          "id": "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
          "name": "Marketing campaign sprin",
        },
      ]
    `);
  });

  it("keeps a file the user left beside the projects, and the folder holding it", async () => {
    writeProject("Shopping", { id: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1" });
    fs.writeFileSync(path.join(legacyProjectsDir(root), "notes.txt"), "mine");

    await migrateLegacyTasks(root, machineDir);

    expect(
      fs.readFileSync(path.join(legacyProjectsDir(root), "notes.txt"), "utf8"),
    ).toBe("mine");
  });

  it("sets aside a task the user never said anything in, and the tutorial", async () => {
    legacyTask("2026-06-23-empty", { sessions: [] });
    legacyTask("2026-06-23-tutorial", {
      sessions: [
        {
          messages: [
            { parts: [{ text: "Show me around", type: "text" }], role: "user" },
            {
              metadata: {
                modelId: "tutorial-task-replay",
                providerId: "tutorial-task-replay",
              },
              parts: [{ text: "Welcome", type: "text" }],
              role: "assistant",
            },
          ],
        },
      ],
    });

    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 0,
      emptyCount: 2,
    });
    expect(fs.existsSync(path.join(root, ".instrument", "chats"))).toBe(false);
    expect(
      fs
        .readdirSync(
          path.join(root, ".instrument", ".pre-chats", "empty-tasks"),
        )
        .toSorted(),
    ).toEqual(["2026-06-23-empty", "2026-06-23-tutorial"]);
  });

  it("leaves chats, the tasks they own, and the window alone, so a second boot changes nothing", async () => {
    legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    await migrateLegacyTasks(root, machineDir);
    const before = fs.readdirSync(root, { recursive: true }).toSorted();

    expect(await migrateLegacyTasks(root, machineDir)).toEqual({
      adoptedCount: 0,
      emptyCount: 0,
      leftOver: 0,
      unreadable: [],
    });
    expect(fs.readdirSync(root, { recursive: true }).toSorted()).toEqual(
      before,
    );
  });

  // A database with no store table in it holds nothing this can read, which
  // is not the same as a task nobody said anything in: setting the task aside
  // would file a conversation that may be in there under the empty ones, and
  // counting it as left over would sweep every boot forever over a state no
  // boot settles. It stays where it is and is named.
  it("names a task whose database cannot be read and leaves it where it is", async () => {
    legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    const unreadable = path.join(root, "tasks", "2026-06-24-unreadable");
    writeJson(path.join(unreadable, ".instrument", "settings.json"), {
      name: "Half a task",
    });
    new DatabaseSync(path.join(unreadable, ".instrument", "task.db")).close();

    const result = await migrateLegacyTasks(root, machineDir);

    expect(result).toMatchObject({
      adoptedCount: 1,
      emptyCount: 0,
      leftOver: 0,
      unreadable: [unreadable],
    });
    expect(
      fs.readdirSync(path.join(unreadable, ".instrument")).toSorted(),
    ).toEqual(["settings.json", "task.db"]);
    expect(
      fs.readdirSync(path.join(root, ".instrument", ".pre-chats")).toSorted(),
    ).toEqual(["task-records"]);

    const before = fs.readdirSync(root, { recursive: true }).toSorted();
    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 0,
      emptyCount: 0,
      leftOver: 0,
      unreadable: [unreadable],
    });
    expect(fs.readdirSync(root, { recursive: true }).toSorted()).toEqual(
      before,
    );
  });

  it("leaves a task whose settings cannot be read where it is, for Storage to list", async () => {
    legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    const corrupt = path.join(root, "tasks", "2026-06-24-corrupt");
    fs.mkdirSync(path.join(corrupt, ".instrument"), { recursive: true });
    fs.writeFileSync(
      path.join(corrupt, ".instrument", "settings.json"),
      '{"name": "Half',
    );

    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 1,
      leftOver: 0,
    });
    expect(fs.readdirSync(path.join(corrupt, ".instrument"))).toEqual([
      "settings.json",
    ]);
  });

  it("leaves a task whose move fails where it was, lists no chat for it, and adopts it next boot", async () => {
    const chatDir = legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    const rename = fs.renameSync.bind(fs);
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from) === chatDir) {
        throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      }
      rename(from, to);
    });

    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 0,
      leftOver: 1,
    });
    expect(fs.readdirSync(path.join(root, ".instrument", "chats"))).toEqual([]);
    expect(
      fs.readdirSync(path.join(chatDir, ".instrument")).toSorted(),
    ).toEqual(["settings.json", "task.db"]);

    spy.mockRestore();
    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 1,
      leftOver: 0,
    });
  });

  // A boot that staged a chat and could not name it (a folder held open, as
  // on a crashed boot) leaves `.<name>.partial` among the chats, holding the
  // task's files. A later boot that adopts a second task of the same day and
  // title must not take that name, or the staging of one would take the
  // other's place.
  it("keeps a chat an earlier boot staged apart from a later task of the same day and title", async () => {
    const first = legacyTask("2026-06-23-first", { sessions: ONE_ASK });
    const second = legacyTask("2026-06-23-second", { sessions: ONE_ASK });
    fs.mkdirSync(path.join(first, "work"));
    fs.writeFileSync(path.join(first, "work", "first.txt"), "first");
    fs.mkdirSync(path.join(second, "work"));
    fs.writeFileSync(path.join(second, "work", "second.txt"), "second");
    const rename = fs.renameSync.bind(fs);
    const busy = (failing: (from: string) => boolean) =>
      vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (failing(String(from))) {
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        }
        rename(from, to);
      });

    // The first boot stages the first task and cannot name it, and cannot
    // move the second at all.
    const firstBoot = busy(
      (from) => from === second || from.endsWith(".partial"),
    );
    await migrateLegacyTasks(root, machineDir);
    firstBoot.mockRestore();
    // The next one adopts the second, with the first still unnamed.
    const secondBoot = busy((from) => from.endsWith(".partial"));
    await migrateLegacyTasks(root, machineDir);
    secondBoot.mockRestore();
    await migrateLegacyTasks(root, machineDir);

    const chats = path.join(root, ".instrument", "chats");
    expect(
      fs
        .readdirSync(chats)
        .toSorted()
        .map((chat) => [chat, fs.readdirSync(path.join(chats, chat, "work"))]),
    ).toEqual([
      ["2026-06-23-rotating-red-square", ["first.txt"]],
      ["2026-06-23-rotating-red-square-2", ["second.txt"]],
    ]);
  });

  // The layout mark is written once nothing is left over, and no sweep runs
  // after it, so a staged chat that still cannot be named on a later boot
  // has to be counted there too, or it stays under its hidden name for good.
  it("counts a staged chat a later boot still cannot name as left over", async () => {
    legacyTask("2026-06-23-first", { sessions: ONE_ASK });
    const rename = fs.renameSync.bind(fs);
    const busy = () =>
      vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
        if (String(from).endsWith(".partial")) {
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        }
        rename(from, to);
      });

    const firstBoot = busy();
    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      leftOver: 1,
    });
    firstBoot.mockRestore();
    const secondBoot = busy();
    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      leftOver: 1,
    });
    secondBoot.mockRestore();

    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      leftOver: 0,
    });
    expect(fs.readdirSync(path.join(root, ".instrument", "chats"))).toEqual([
      "2026-06-23-rotating-red-square",
    ]);
  });

  // 1.x kept a rollback journal, so a build that crashed or was force quit
  // in the middle of a write left one beside the database. Every row is
  // intact, and SQLite has to roll the journal back before it reads one,
  // which a read-only connection cannot do.
  it("adopts a task whose database a crashed build left mid-write", async () => {
    const chatDir = legacyTask("2026-06-23-crashed", { sessions: ONE_ASK });
    const database = path.join(chatDir, ".instrument", "task.db");
    const crashed = spawnSync(process.execPath, [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(${JSON.stringify(database)});
       db.exec("PRAGMA cache_size = 1; BEGIN");
       const insert = db.prepare("insert into sessions (key, blob) values (?, ?)");
       for (let row = 0; row < 2000; row++) {
         insert.run("scratch:" + row, Buffer.alloc(2048));
       }
       process.kill(process.pid, "SIGKILL");`,
    ]);
    // Windows has no signals: the kill terminates the process with exit code 1.
    expect(crashed.signal ?? crashed.status).toBe(
      process.platform === "win32" ? 1 : "SIGKILL",
    );
    expect(fs.existsSync(`${database}-journal`)).toBe(true);
    // Closed before the migration runs: Windows refuses to rename a folder
    // with a file in it still open.
    const reader = new DatabaseSync(database, { readOnly: true });
    try {
      expect(() =>
        reader.prepare("select key from sessions limit 1").get(),
      ).toThrow();
    } finally {
      reader.close();
    }

    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 1,
      leftOver: 0,
      unreadable: [],
    });
  });

  // A database or settings file already under the name the chat's own take is
  // nothing this wrote, and a rename over it would leave no copy of it. It
  // goes to the backup, beside the task's own record and beside anything an
  // earlier chat of this name left there.
  it("writes over nothing in a staged chat, backup name taken or not", async () => {
    const chatDir = legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    fs.writeFileSync(
      path.join(chatDir, ".instrument", "chat.db"),
      "somebody else's",
    );
    const chat = "2026-06-23-rotating-red-square";
    const backup = path.join(
      root,
      ".instrument",
      ".pre-chats",
      "task-records",
      chat,
    );
    // What an earlier chat of this name left in the backup.
    writeJson(path.join(backup, "settings.json"), { name: "An earlier one" });
    fs.writeFileSync(path.join(backup, "task.db"), "an earlier one's");

    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 1,
      leftOver: 0,
    });

    // The chat's own database and settings, and nothing of the task's left
    // beside them under a name nothing reads.
    const records = path.join(
      root,
      ".instrument",
      "chats",
      chat,
      ".instrument",
    );
    expect(fs.readdirSync(records).toSorted()).toEqual([
      "chat.db",
      "settings.json",
    ]);
    expect(sessionOf(chat).title).toBe("Rotating red square video");
    // Everything the staging held, kept beside what was already there.
    expect(fs.readdirSync(backup).toSorted()).toEqual([
      "chat.db",
      "settings.json",
      "settings.json-2",
      "task.db",
      "task.db-2",
    ]);
    expect(fs.readFileSync(path.join(backup, "chat.db"), "utf8")).toBe(
      "somebody else's",
    );
    expect(fs.readFileSync(path.join(backup, "task.db"), "utf8")).toBe(
      "an earlier one's",
    );
    expect(
      readJson(
        ".instrument",
        ".pre-chats",
        "task-records",
        chat,
        "settings.json",
      ).name,
    ).toBe("An earlier one");
    expect(
      readJson(
        ".instrument",
        ".pre-chats",
        "task-records",
        chat,
        "settings.json-2",
      ).name,
    ).toBe("Rotating red square video");

    const before = fs.readdirSync(root, { recursive: true }).toSorted();
    expect(await migrateLegacyTasks(root, machineDir)).toMatchObject({
      adoptedCount: 0,
      leftOver: 0,
    });
    expect(fs.readdirSync(root, { recursive: true }).toSorted()).toEqual(
      before,
    );
  });

  it.each([
    ["before it was named", (from: string) => from.endsWith(".partial")],
    [
      "between its database and its settings",
      (from: string) => from.endsWith(".chat-settings.json"),
    ],
  ])("finishes a chat a boot cut short %s", async (_, cutsShort) => {
    legacyTask("2026-06-23-use-ffmpeg", { sessions: ONE_ASK });
    const rename = fs.renameSync.bind(fs);
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (cutsShort(String(from))) {
        throw Object.assign(new Error("EIO"), { code: "EIO" });
      }
      rename(from, to);
    });
    expect((await migrateLegacyTasks(root, machineDir)).leftOver).toBe(1);
    spy.mockRestore();

    await migrateLegacyTasks(root, machineDir);

    const chat = "2026-06-23-rotating-red-square";
    expect(fs.readdirSync(path.join(root, ".instrument", "chats"))).toEqual([
      chat,
    ]);
    const settings = readJson(
      ".instrument",
      "chats",
      chat,
      ".instrument",
      "settings.json",
    );
    expect(settings.chatSessionId).toBe(sessionOf(chat).id);
    expect(
      fs
        .readdirSync(
          path.join(root, ".instrument", "chats", chat, ".instrument"),
        )
        .toSorted(),
    ).toEqual(["chat.db", "settings.json"]);
    expect(
      readJson(
        ".instrument",
        ".pre-chats",
        "task-records",
        chat,
        "settings.json",
      ).name,
    ).toBe("Rotating red square video");
  });
});
