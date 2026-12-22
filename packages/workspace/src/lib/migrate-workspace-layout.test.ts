import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type LayoutMarks } from "./layout-marks";
import { migrateLegacyTasks } from "./migrate-legacy-tasks";
import {
  migrateWorkspaceLayout,
  renameChatDatabases,
} from "./migrate-workspace-layout";
import { STORE_TABLE, writeStoreRowsSync } from "./store-table";

// The tasks here are 1.x-shaped on purpose, which is what the adoption into
// chats looks for; it has tests of its own, and would move them out from under
// the normalization these check.
vi.mock(import("./migrate-legacy-tasks"), async (importOriginal) => ({
  ...(await importOriginal()),
  migrateLegacyTasks: vi.fn(),
}));

const NOTHING_ADOPTED = {
  adoptedCount: 0,
  emptyCount: 0,
  leftOver: 0,
  unreadable: [],
};

// A session row as the store keeps one: the only row the sweep reads to tell
// which of two databases holds the chat's conversation.
const SESSION_KEY = "sessions:ses_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const OTHER_SESSION_KEY = "sessions:ses_01ARZ3NDEKTSV4RRFFQ69G5FAW";

// Where the sweep keeps an empty database it took the chat's name back from.
const EMPTY_STORES = "empty-chat-stores";

let rootDir: string;
// This computer's folder for the workspace, where each chat's work goes.
let machineDir: string;
// The workspace's marks, as the app keeps them in its workspace.json.
let marks: LayoutMarks;

beforeEach(() => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-layout-"));
  machineDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "migrate-layout-machine-"),
  );
  marks = {};
  vi.mocked(migrateLegacyTasks).mockReset().mockResolvedValue(NOTHING_ADOPTED);
});

afterEach(() => {
  fs.rmSync(rootDir, { force: true, recursive: true });
  fs.rmSync(machineDir, { force: true, recursive: true });
});

function exists(...segments: string[]): boolean {
  return fs.existsSync(path.join(rootDir, ...segments));
}

function read(...segments: string[]): string {
  return fs.readFileSync(path.join(rootDir, ...segments), "utf8");
}

function readSettings(chatId: string): Record<string, unknown> {
  return JSON.parse(
    read("tasks", chatId, ".instrument", "settings.json"),
  ) as Record<string, unknown>;
}

function writeLegacyTask(id: string, files: Record<string, string> = {}): void {
  const privateDir = path.join(rootDir, "projects", id, ".instrument");
  fs.mkdirSync(privateDir, { recursive: true });
  for (const [name, contents] of Object.entries(files)) {
    fs.writeFileSync(path.join(privateDir, name), contents);
  }
}

// A real projects-feature folder: human-named, with a ProjectId in its settings.
function writeProjectFolder(name: string, projectId: string): void {
  const privateDir = path.join(rootDir, "projects", name, ".instrument");
  fs.mkdirSync(privateDir, { recursive: true });
  fs.writeFileSync(
    path.join(privateDir, "settings.json"),
    JSON.stringify({ createdAt: new Date(0).toISOString(), id: projectId }),
  );
  fs.writeFileSync(path.join(rootDir, "projects", name, "AGENTS.md"), "do x");
}

/** The sessions a store at this path holds, which name the conversation in it. */
function sessionKeys(...segments: string[]): string[] {
  const database = new DatabaseSync(path.join(rootDir, ...segments), {
    readOnly: true,
  });
  try {
    return database
      .prepare(`select key from ${STORE_TABLE} where key like 'sessions:%'`)
      .all()
      .map((row) => String(row.key));
  } finally {
    database.close();
  }
}

/** What the sweep set aside of the record named `id`, having taken its name. */
function asideFiles(id: string) {
  return fs
    .readdirSync(
      path.join(rootDir, ".instrument", ".pre-chats", EMPTY_STORES, id),
    )
    .toSorted();
}

function writeTaskSettings(chatId: string, settings: Record<string, unknown>) {
  const privateDir = path.join(rootDir, "tasks", chatId, ".instrument");
  fs.mkdirSync(privateDir, { recursive: true });
  fs.writeFileSync(
    path.join(privateDir, "settings.json"),
    JSON.stringify(settings),
  );
}

function migrate() {
  return migrateWorkspaceLayout({
    filesDir: path.join(machineDir, "Files"),
    machineDir,
    marks: {
      read: () => marks,
      write: (change) => {
        marks = { ...marks, ...change };
      },
    },
    rootDir,
    workFoldersDir: path.join(machineDir, "work"),
  });
}

describe("migrateWorkspaceLayout", () => {
  it("no-ops when there is no legacy projects/ dir, but still records the mark", async () => {
    const result = await migrate();
    expect(result).toEqual({
      appFolders: { done: [], failed: 0 },
      chatRecords: { done: [], failed: 0 },
      conflictedTaskIds: [],
      legacyTasks: {
        adoptedCount: 0,
        emptyCount: 0,
        leftOver: 0,
        unreadable: [],
      },
      movedTaskCount: 0,
      removedBrowserProfileCloneCount: 0,
      swept: true,
    });
    expect(exists("tasks")).toBe(false);
    // Fresh install: the mark is set on first boot so a later project in
    // projects/ is never seen by a re-run.
    expect(marks.legacyProjectsMigrated).toBe(true);
  });

  // A process that dies partway through the sweep keeps the mark of the
  // pass before it, so the next launch does not run that pass again.
  it("keeps the first pass's mark before the sweep starts", async () => {
    const kept: LayoutMarks[] = [];
    let keptWhenSweeping: LayoutMarks[] = [];
    vi.mocked(migrateLegacyTasks).mockImplementation(() => {
      keptWhenSweeping = [...kept];
      return Promise.reject(new Error("The sweep stopped"));
    });

    await expect(
      migrateWorkspaceLayout({
        filesDir: path.join(machineDir, "Files"),
        machineDir,
        marks: {
          read: () => marks,
          // Kept a turn of the event loop later, as a write to another
          // process is.
          write: async (change) => {
            await new Promise((resolve) => setImmediate(resolve));
            kept.push(change);
          },
        },
        rootDir,
        workFoldersDir: path.join(machineDir, "work"),
      }),
    ).rejects.toThrow("The sweep stopped");

    expect(keptWhenSweeping).toEqual([{ legacyProjectsMigrated: true }]);
  });

  it("removes the 1.x tasks/ folder once nothing is left in it", async () => {
    fs.mkdirSync(path.join(rootDir, "tasks"));

    await migrate();

    expect(exists("tasks")).toBe(false);
  });

  it("moves tasks and renames db + state files", async () => {
    writeLegacyTask("abc", {
      "project-state.json": `{"promptDraft":"hi"}`,
      "sessions.db": "db-bytes",
    });
    // a settings file at the task root should travel with the folder and be
    // moved into the private dir from the legacy instrument.json
    fs.writeFileSync(
      path.join(rootDir, "projects", "abc", "instrument.json"),
      `{"name":"My Task"}`,
    );

    const result = await migrate();

    expect(result.movedTaskCount).toBe(1);
    expect(result.conflictedTaskIds).toEqual([]);
    expect(marks.legacyProjectsMigrated).toBe(true);

    // legacy dir gone
    expect(exists("projects")).toBe(false);

    // renamed + relocated under tasks/
    expect(read("tasks", "abc", ".instrument", "task.db")).toBe("db-bytes");
    // The legacy state file is renamed, then folded into the settings file.
    expect(exists("tasks", "abc", ".instrument", "state.json")).toBe(false);
    expect(readSettings("abc").state).toEqual({ promptDraft: "hi" });
    expect(readSettings("abc").name).toBe("My Task");

    // old names gone
    expect(exists("tasks", "abc", "instrument.json")).toBe(false);
    expect(exists("tasks", "abc", "settings.json")).toBe(false);
    expect(exists("tasks", "abc", ".instrument", "sessions.db")).toBe(false);
    expect(exists("tasks", "abc", ".instrument", "project-state.json")).toBe(
      false,
    );
  });

  it("moves instrument.json -> .instrument/settings.json for tasks already under tasks/", async () => {
    // no projects/ dir; a task already migrated to tasks/ but still on the
    // legacy settings filename
    const chatDir = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(chatDir, { recursive: true });
    fs.writeFileSync(path.join(chatDir, "instrument.json"), `{"name":"Abc"}`);

    await migrate();

    expect(readSettings("abc").name).toBe("Abc");
    expect(exists("tasks", "abc", "instrument.json")).toBe(false);
  });

  it("moves root settings.json -> .instrument/settings.json", async () => {
    const chatDir = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(chatDir, { recursive: true });
    fs.writeFileSync(path.join(chatDir, "settings.json"), `{"name":"Abc"}`);

    await migrate();

    expect(readSettings("abc").name).toBe("Abc");
    expect(exists("tasks", "abc", "settings.json")).toBe(false);
  });

  // The settings the task opens hold what an earlier sweep wrote into them
  // (its state, its stamps), and 1.x's own file at the root holds the title,
  // the stamps and the project it was in, which the chat it becomes is made
  // from. Neither is the whole record on its own.
  describe("a task's 1.x settings file beside the one it opens", () => {
    function settingsAside(...segments: string[]): Record<string, unknown> {
      return JSON.parse(
        read(".instrument", ".pre-chats", "task-settings", ...segments),
      ) as Record<string, unknown>;
    }

    it("fills in what the task's own does not hold and sets 1.x's aside", async () => {
      writeTaskSettings("abc", { name: "What it is called now", state: {} });
      fs.writeFileSync(
        path.join(rootDir, "tasks", "abc", "instrument.json"),
        `{"name":"What 1.x called it","createdAt":"2026-01-02T03:04:05.000Z","projectId":"prj_01ARZ3NDEKTSV4RRFFQ69G5FAV"}`,
      );

      const result = await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(result.chatRecords.done).toContain(
        `abc: took createdAt, projectId from ${path.join(rootDir, "tasks", "abc", "instrument.json")} into ${path.join(rootDir, "tasks", "abc", ".instrument", "settings.json")}, and set it aside in ${path.join(rootDir, ".instrument", ".pre-chats", "task-settings", "abc", "instrument.json")}`,
      );
      // The title the task has now is the one it keeps, and the rest of what
      // 1.x recorded is beside it rather than in a file nothing reads.
      expect(readSettings("abc")).toMatchObject({
        createdAt: "2026-01-02T03:04:05.000Z",
        name: "What it is called now",
        projectId: "prj_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      });
      expect(exists("tasks", "abc", "instrument.json")).toBe(false);
      expect(settingsAside("abc", "instrument.json").name).toBe(
        "What 1.x called it",
      );

      marks = { ...marks, layoutVersion: 0 };
      expect((await migrate()).chatRecords).toEqual({ done: [], failed: 0 });
      expect(readSettings("abc").name).toBe("What it is called now");
      expect(
        fs.readdirSync(
          path.join(
            rootDir,
            ".instrument",
            ".pre-chats",
            "task-settings",
            "abc",
          ),
        ),
      ).toEqual(["instrument.json"]);
    });

    it("leaves both where either cannot be read", async () => {
      writeTaskSettings("abc", { name: "Abc" });
      fs.writeFileSync(
        path.join(rootDir, "tasks", "abc", "settings.json"),
        "{ not json",
      );

      const result = await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(result.chatRecords.done).toContain(
        `abc: left ${path.join(rootDir, "tasks", "abc", "settings.json")} beside ${path.join(rootDir, "tasks", "abc", ".instrument", "settings.json")}, one of which could not be read`,
      );
      expect(read("tasks", "abc", "settings.json")).toBe("{ not json");
      expect(readSettings("abc").name).toBe("Abc");
      expect(exists(".instrument", ".pre-chats", "task-settings")).toBe(false);
    });
  });

  describe("task timestamp stamps", () => {
    it("seeds both from the session db, so the list keeps the order it had", async () => {
      writeTaskSettings("abc", { name: "Abc" });
      const dbPath = path.join(
        rootDir,
        "tasks",
        "abc",
        ".instrument",
        "task.db",
      );
      fs.writeFileSync(dbPath, "db");
      const madeAt = new Date("2026-01-02T03:04:05.000Z");
      const workedAt = new Date("2026-03-04T05:06:07.000Z");
      fs.utimesSync(dbPath, madeAt, workedAt);

      await migrate();

      // birthtime is not settable, so only the mtime-derived stamp is asserted
      // here: it is the one that orders the list.
      expect(readSettings("abc").lastActivityAt).toBe(workedAt.toISOString());
      expect(readSettings("abc").createdAt).toEqual(expect.any(String));
    });

    it("falls back to the task folder for a task that never opened a db", async () => {
      writeTaskSettings("abc", { name: "Abc" });

      await migrate();

      const folderMtime = fs
        .statSync(path.join(rootDir, "tasks", "abc"))
        .mtime.toISOString();
      expect(readSettings("abc").lastActivityAt).toBe(folderMtime);
    });

    it("leaves stamps that are already recorded alone", async () => {
      writeTaskSettings("abc", {
        createdAt: "2020-01-01T00:00:00.000Z",
        lastActivityAt: "2021-01-01T00:00:00.000Z",
        name: "Abc",
      });
      fs.writeFileSync(
        path.join(rootDir, "tasks", "abc", ".instrument", "task.db"),
        "db",
      );

      await migrate();

      expect(readSettings("abc")).toEqual({
        createdAt: "2020-01-01T00:00:00.000Z",
        lastActivityAt: "2021-01-01T00:00:00.000Z",
        name: "Abc",
      });
    });

    it("fills only the stamp that is missing", async () => {
      writeTaskSettings("abc", {
        lastActivityAt: "2021-01-01T00:00:00.000Z",
        name: "Abc",
      });

      await migrate();

      expect(readSettings("abc").lastActivityAt).toBe(
        "2021-01-01T00:00:00.000Z",
      );
      expect(readSettings("abc").createdAt).toEqual(expect.any(String));
    });

    it("leaves a project folder that ended up under tasks/ untouched", async () => {
      writeTaskSettings("my-project", {
        createdAt: "2020-01-01T00:00:00.000Z",
        id: "prj_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      });

      await migrate();

      expect(readSettings("my-project").lastActivityAt).toBeUndefined();
    });

    it("skips settings it cannot read rather than overwriting them", async () => {
      const privateDir = path.join(rootDir, "tasks", "abc", ".instrument");
      fs.mkdirSync(privateDir, { recursive: true });
      fs.writeFileSync(path.join(privateDir, "settings.json"), "{ not json");

      await migrate();

      expect(read("tasks", "abc", ".instrument", "settings.json")).toBe(
        "{ not json",
      );
    });
  });

  it("renames sqlite sidecar files alongside the db", async () => {
    writeLegacyTask("abc", {
      "sessions.db": "main",
      "sessions.db-shm": "shm",
      "sessions.db-wal": "wal",
    });

    await migrate();

    expect(read("tasks", "abc", ".instrument", "task.db")).toBe("main");
    expect(read("tasks", "abc", ".instrument", "task.db-wal")).toBe("wal");
    expect(read("tasks", "abc", ".instrument", "task.db-shm")).toBe("shm");
  });

  // The database the 1.x migration reads to make the task's chat. A task can
  // hold an empty `task.db` beside the `sessions.db` its conversation is in,
  // and nothing but this sweep reads `sessions.db`.
  describe("a 1.x task's database", () => {
    function writeTaskStores(
      id: string,
      stores: Record<string, readonly (readonly [string, unknown])[]>,
    ) {
      const privateDir = path.join(rootDir, "tasks", id, ".instrument");
      fs.mkdirSync(privateDir, { recursive: true });
      for (const [name, rows] of Object.entries(stores)) {
        writeStoreRowsSync(path.join(privateDir, name), rows);
      }
    }

    function privateDirOf(id: string) {
      return path.join(rootDir, "tasks", id, ".instrument");
    }

    it("gives the task the database that holds its conversation", async () => {
      writeTaskStores("abc", {
        "sessions.db": [[SESSION_KEY, {}]],
        "task.db": [["__migration_version__", 9]],
      });
      // What the 1.x migration reads once the sweep has named the files: the
      // conversation, rather than the empty store that would have it set the
      // whole task aside as one nobody said anything in.
      const read1xMigrationSaw: string[] = [];
      vi.mocked(migrateLegacyTasks).mockImplementation(() => {
        read1xMigrationSaw.push(
          ...sessionKeys("tasks", "abc", ".instrument", "task.db"),
        );
        return Promise.resolve(NOTHING_ADOPTED);
      });

      const result = await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(result.chatRecords.done).toContain(
        `abc: set aside ${path.join(privateDirOf("abc"), "task.db")}, which held no sessions, in ${path.join(rootDir, ".instrument", ".pre-chats", EMPTY_STORES, "abc")}, and took the sessions.db beside it`,
      );
      expect(read1xMigrationSaw).toEqual([SESSION_KEY]);
      expect(sessionKeys("tasks", "abc", ".instrument", "task.db")).toEqual([
        SESSION_KEY,
      ]);
      expect(asideFiles("abc")).toEqual(["task.db"]);

      marks = { ...marks, layoutVersion: 0 };
      expect((await migrate()).chatRecords.failed).toBe(0);

      expect(sessionKeys("tasks", "abc", ".instrument", "task.db")).toEqual([
        SESSION_KEY,
      ]);
      expect(asideFiles("abc")).toEqual(["task.db"]);
      expect(exists(".instrument", ".pre-chats", EMPTY_STORES, "abc-2")).toBe(
        false,
      );
    });

    it("leaves both databases alone where each holds sessions", async () => {
      writeTaskStores("abc", {
        "sessions.db": [[OTHER_SESSION_KEY, {}]],
        "task.db": [[SESSION_KEY, {}]],
      });

      const result = await migrate();
      marks = { ...marks, layoutVersion: 0 };
      await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(result.chatRecords.done).toContain(
        `abc: left ${path.join(privateDirOf("abc"), "task.db")} (holds sessions) beside ${path.join(privateDirOf("abc"), "sessions.db")} (holds sessions)`,
      );
      expect(sessionKeys("tasks", "abc", ".instrument", "task.db")).toEqual([
        SESSION_KEY,
      ]);
      expect(sessionKeys("tasks", "abc", ".instrument", "sessions.db")).toEqual(
        [OTHER_SESSION_KEY],
      );
      expect(exists(".instrument", ".pre-chats", EMPTY_STORES)).toBe(false);
    });
  });

  it("is idempotent — a second run no-ops", async () => {
    writeLegacyTask("abc", { "sessions.db": "db" });

    const first = await migrate();
    const second = await migrate();

    expect(first.movedTaskCount).toBe(1);
    expect(second.movedTaskCount).toBe(0);
    expect(read("tasks", "abc", ".instrument", "task.db")).toBe("db");
  });

  it("does not clobber an existing migrated task and reports the conflict", async () => {
    writeLegacyTask("abc", { "sessions.db": "legacy-db" });
    // an already-migrated task with the same id
    const migratedPrivate = path.join(rootDir, "tasks", "abc", ".instrument");
    fs.mkdirSync(migratedPrivate, { recursive: true });
    fs.writeFileSync(path.join(migratedPrivate, "task.db"), "current-db");

    const result = await migrate();

    expect(result.conflictedTaskIds).toEqual(["abc"]);
    expect(result.movedTaskCount).toBe(0);
    // existing data preserved; the legacy copy is set aside as it was,
    // out of the workspace's top level
    expect(read("tasks", "abc", ".instrument", "task.db")).toBe("current-db");
    expect(exists("projects")).toBe(false);
    expect(
      read(
        ".instrument",
        ".pre-chats",
        "projects",
        "abc",
        ".instrument",
        "sessions.db",
      ),
    ).toBe("legacy-db");
  });

  it("runs the legacy projects/ move at most once (mark gated)", async () => {
    writeLegacyTask("abc", { "sessions.db": "db" });
    await migrate();

    // The mark must block a re-run: a projects/ that turns up once the
    // workspace is swept is the person's or the agent's, and stays theirs.
    writeLegacyTask("def", { "sessions.db": "db2" });
    const result = await migrate();

    expect(result.movedTaskCount).toBe(0);
    expect(exists("tasks", "def")).toBe(false);
    expect(exists(".instrument", "1x-projects")).toBe(false);
    expect(read("projects", "def", ".instrument", "sessions.db")).toBe("db2");
  });

  it("never moves a real project folder, even with the mark absent", async () => {
    // The regression: a populated projects/ with no mark yet. The content
    // guard must keep the real project in place regardless of the mark.
    writeProjectFolder("My Project", "prj_01ARZ3NDEKTSV4RRFFQ69G5FAV");

    const result = await migrate();

    expect(result.movedTaskCount).toBe(0);
    expect(result.conflictedTaskIds).toEqual([]);
    expect(
      exists(".instrument", "1x-projects", "My Project", "AGENTS.md"),
    ).toBe(true);
    expect(exists("tasks", "My Project")).toBe(false);
    expect(marks.legacyProjectsMigrated).toBe(true);
  });

  it("drains legacy tasks but leaves project folders in projects/", async () => {
    writeLegacyTask("legacy-task", { "sessions.db": "db" });
    writeProjectFolder("My Project", "prj_01ARZ3NDEKTSV4RRFFQ69G5FAV");

    const result = await migrate();

    expect(result.movedTaskCount).toBe(1);
    expect(read("tasks", "legacy-task", ".instrument", "task.db")).toBe("db");
    expect(
      exists(".instrument", "1x-projects", "My Project", "AGENTS.md"),
    ).toBe(true);
    expect(exists("tasks", "My Project")).toBe(false);
  });

  it("sets aside what 1.x left in projects/, never leaving it at the top level", async () => {
    writeProjectFolder("Waiting", "prj_01ARZ3NDEKTSV4RRFFQ69G5FAV");
    fs.writeFileSync(path.join(rootDir, "projects", "notes.txt"), "mine");
    fs.writeFileSync(path.join(rootDir, "projects", "desktop.ini"), "");
    // One already set aside under the same name.
    fs.mkdirSync(path.join(rootDir, ".instrument", ".pre-chats", "projects"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(rootDir, ".instrument", ".pre-chats", "projects", "notes.txt"),
      "earlier",
    );

    const result = await migrate();

    expect(result.appFolders.failed).toBe(0);
    // A 1.x project waiting to become a project stays for the 1.x migration,
    // off the top level.
    expect(exists("projects")).toBe(false);
    expect(
      fs.readdirSync(path.join(rootDir, ".instrument", "1x-projects")),
    ).toEqual(["Waiting"]);
    expect(
      fs
        .readdirSync(
          path.join(rootDir, ".instrument", ".pre-chats", "projects"),
        )
        .toSorted(),
    ).toEqual(["desktop.ini", "notes.txt", "notes.txt-2"]);
    expect(read(".instrument", ".pre-chats", "projects", "notes.txt-2")).toBe(
      "mine",
    );
    expect(marks.layoutVersion).toBeDefined();

    // Once the 1.x project is a project, the folder empties and goes.
    fs.rmSync(path.join(rootDir, ".instrument", "1x-projects", "Waiting"), {
      recursive: true,
    });
    marks = { ...marks, layoutVersion: 0 };
    await migrate();
    expect(exists(".instrument", "1x-projects")).toBe(false);
  });

  it("leaves the person's Projects/ where it is, taking only 1.x's lowercase projects/", async () => {
    fs.mkdirSync(path.join(rootDir, "Projects", "Garden"), { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, "Projects", "Garden", "AGENTS.md"),
      "Water on Sundays.\n",
    );

    await migrate();

    expect(read("Projects", "Garden", "AGENTS.md")).toBe("Water on Sundays.\n");
    expect(exists(".instrument", "1x-projects")).toBe(false);
    expect(exists(".instrument", ".pre-chats", "projects")).toBe(false);
  });

  it("leaves the runnable package at the task root", async () => {
    const taskRoot = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(path.join(taskRoot, "output"), { recursive: true });
    fs.writeFileSync(path.join(taskRoot, "package.json"), `{"name":"task"}`);
    fs.writeFileSync(path.join(taskRoot, "output", "report.md"), "out");

    await migrate();

    expect(read("tasks", "abc", "package.json")).toBe(`{"name":"task"}`);
    expect(exists("tasks", "abc", "work", "package.json")).toBe(false);
    expect(read("tasks", "abc", "output", "report.md")).toBe("out");
  });

  it("folds a work/ package up to the task root", async () => {
    const workDir = path.join(rootDir, "tasks", "abc", "work");
    fs.mkdirSync(path.join(workDir, "skills", "instrument", "pdf"), {
      recursive: true,
    });
    fs.writeFileSync(path.join(workDir, "package.json"), `{"name":"task"}`);
    fs.writeFileSync(
      path.join(workDir, "pnpm-workspace.yaml"),
      "packages:\n  - skills/*\n  - skills/*/*\n",
    );
    fs.writeFileSync(path.join(workDir, "draft.md"), "scratch");

    await migrate();

    expect(read("tasks", "abc", "package.json")).toBe(`{"name":"task"}`);
    expect(read("tasks", "abc", "pnpm-workspace.yaml")).toBe(
      "packages:\n  - work/skills/*\n  - work/skills/*/*\nignoreWorkspaceRootCheck: true\n",
    );
    // The skills the globs now point at, and the agent's scratch, stay put.
    expect(exists("tasks", "abc", "work", "skills", "instrument", "pdf")).toBe(
      true,
    );
    expect(read("tasks", "abc", "work", "draft.md")).toBe("scratch");
  });

  it("leaves a legacy .state dir in place (db references point at it)", async () => {
    const taskRoot = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(path.join(taskRoot, ".state", "agent-browser"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(taskRoot, ".state", "agent-browser", "shot.png"),
      "img",
    );

    await migrate();

    expect(read("tasks", "abc", ".state", "agent-browser", "shot.png")).toBe(
      "img",
    );
  });

  it("deletes a cloned Chrome profile left in the task's temp dir", async () => {
    const tmpDir = path.join(rootDir, "tasks", "abc", "work", "tmp");
    const clone = path.join(tmpDir, "agent-browser-profile-abc-123", "Default");
    fs.mkdirSync(clone, { recursive: true });
    fs.writeFileSync(path.join(clone, "Cookies"), "sqlite");
    fs.writeFileSync(path.join(tmpDir, "scratch.csv"), "a,b");

    await migrate();

    expect(
      exists("tasks", "abc", ".tmp", "agent-browser-profile-abc-123"),
    ).toBe(false);
    // Only the clone goes. The agent's own temp files are the point of the temp
    // dir, and they come up to the task root with the rest of it.
    expect(read("tasks", "abc", ".tmp", "scratch.csv")).toBe("a,b");
  });

  // A chat an earlier build left at the workspace's top level, its records in
  // its folder's `.instrument/`, which the sweep moves into the workspace's
  // `.instrument/`, renames there, and then lifts to the top of the folder.
  describe("a chat's database", () => {
    function writeChatFiles(id: string, files: Record<string, string>) {
      const privateDir = path.join(rootDir, "chats", id, ".instrument");
      fs.mkdirSync(privateDir, { recursive: true });
      for (const [name, contents] of Object.entries(files)) {
        fs.writeFileSync(path.join(privateDir, name), contents);
      }
    }

    function chatFiles(id: string) {
      return fs
        .readdirSync(path.join(rootDir, ".instrument", "chats", id))
        .toSorted();
    }

    // Real stores, since which one the sweep gives the chat's name to is
    // read from the rows each holds.
    function writeChatStores(
      id: string,
      stores: Record<string, readonly (readonly [string, unknown])[]>,
    ) {
      const privateDir = path.join(rootDir, "chats", id, ".instrument");
      fs.mkdirSync(privateDir, { recursive: true });
      for (const [name, rows] of Object.entries(stores)) {
        writeStoreRowsSync(path.join(privateDir, name), rows);
      }
    }

    // Where a chat's records sat before the split lifted them to the top of
    // its folder, which is where the sweep names its database.
    function privateDirOf(id: string) {
      return path.join(rootDir, ".instrument", "chats", id, ".instrument");
    }

    it("renames task.db to chat.db with its sidecars, once", async () => {
      writeChatFiles("2026-10-01-chat", {
        "settings.json": "{}",
        "task.db": "main",
        "task.db-shm": "shm",
        "task.db-wal": "wal",
      });

      await migrate();
      marks = { ...marks, layoutVersion: 0 };
      await migrate();

      expect(chatFiles("2026-10-01-chat")).toEqual([
        "chat.db",
        "chat.db-shm",
        "chat.db-wal",
        "settings.json",
      ]);
      expect(read(".instrument", "chats", "2026-10-01-chat", "chat.db")).toBe(
        "main",
      );
      expect(
        read(".instrument", "chats", "2026-10-01-chat", "chat.db-wal"),
      ).toBe("wal");
    });

    // A boot cut short after the sidecars moved finishes on the next one,
    // rather than leaving the database apart from its write-ahead log.
    it("finishes a rename cut short between the sidecars and the database", async () => {
      writeChatFiles("2026-10-01-chat", {
        "chat.db-wal": "wal",
        "task.db": "main",
      });

      await migrate();

      expect(chatFiles("2026-10-01-chat")).toEqual(["chat.db", "chat.db-wal"]);
    });

    // Neither file is a database SQLite can read, so what each holds is
    // unknown and the one under the name the chat opens keeps it.
    it("never overwrites a chat.db it could not read", async () => {
      writeChatFiles("2026-10-01-chat", {
        "chat.db": "current",
        "task.db": "stale",
      });

      const result = await migrate();
      marks = { ...marks, layoutVersion: 0 };
      await migrate();

      expect(result.chatRecords.done).toContain(
        `2026-10-01-chat: left ${path.join(privateDirOf("2026-10-01-chat"), "chat.db")} (could not be read) beside ${path.join(privateDirOf("2026-10-01-chat"), "task.db")} (could not be read)`,
      );
      expect(result.chatRecords.failed).toBe(0);
      expect(read(".instrument", "chats", "2026-10-01-chat", "chat.db")).toBe(
        "current",
      );
      // Nothing reads it; it stays where it was rather than taking chat.db's
      // place.
      expect(
        read(
          ".instrument",
          "chats",
          "2026-10-01-chat",
          ".instrument",
          "task.db",
        ),
      ).toBe("stale");
    });

    it("leaves a chat that has only its chat.db as it is", async () => {
      writeChatStores("2026-10-01-chat", { "chat.db": [[SESSION_KEY, {}]] });

      const result = await migrate();
      marks = { ...marks, layoutVersion: 0 };
      await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(chatFiles("2026-10-01-chat")).toEqual(["chat.db"]);
      expect(
        sessionKeys(".instrument", "chats", "2026-10-01-chat", "chat.db"),
      ).toEqual([SESSION_KEY]);
      expect(exists(".instrument", ".pre-chats", EMPTY_STORES)).toBe(false);
    });

    // The shape a real install was found in: a build opened the chat before
    // a sweep reached it, so the store it made under the new name holds the
    // store's own bookkeeping and nothing of the conversation, which is
    // still in the task.db beside it.
    it("takes the task.db that holds the sessions, setting the empty store aside", async () => {
      writeChatStores("2026-10-12-chat", {
        "chat.db": [["__migration_version__", 9]],
        "task.db": [[SESSION_KEY, {}]],
      });
      writeChatFiles("2026-10-12-chat", {
        "chat.db-wal": "the empty one's",
        "task.db-wal": "the chat's own",
      });

      const result = await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(result.chatRecords.done).toContain(
        `2026-10-12-chat: set aside ${path.join(privateDirOf("2026-10-12-chat"), "chat.db")}, which held no sessions, in ${path.join(rootDir, ".instrument", ".pre-chats", EMPTY_STORES, "2026-10-12-chat")}, and took the task.db beside it`,
      );
      // The chat's own store under the name the chat opens, its write-ahead
      // log with it, and the empty one set aside with its own, where a
      // person can still read it and nothing else does. Each was read
      // through a copy, so neither gained a file beside it.
      expect(chatFiles("2026-10-12-chat")).toEqual(["chat.db", "chat.db-wal"]);
      expect(
        sessionKeys(".instrument", "chats", "2026-10-12-chat", "chat.db"),
      ).toEqual([SESSION_KEY]);
      expect(
        read(".instrument", "chats", "2026-10-12-chat", "chat.db-wal"),
      ).toBe("the chat's own");
      expect(asideFiles("2026-10-12-chat")).toEqual(["chat.db", "chat.db-wal"]);

      marks = { ...marks, layoutVersion: 0 };
      expect((await migrate()).chatRecords.failed).toBe(0);

      expect(chatFiles("2026-10-12-chat")).toEqual([
        "chat.db",
        "chat.db-shm",
        "chat.db-wal",
      ]);
      expect(asideFiles("2026-10-12-chat")).toEqual(["chat.db", "chat.db-wal"]);
      expect(
        exists(".instrument", ".pre-chats", EMPTY_STORES, "2026-10-12-chat-2"),
      ).toBe(false);
    });

    // The same shadowing in a chat a split already reached: the empty store
    // is at the top of its record folder, where the chat opens it, and the
    // task.db is still below in the folder's own `.instrument/`.
    it("takes the task.db for a chat whose records were already lifted", async () => {
      const recordDir = path.join(
        rootDir,
        ".instrument",
        "chats",
        "2026-10-12-chat",
      );
      fs.mkdirSync(path.join(recordDir, ".instrument"), { recursive: true });
      writeStoreRowsSync(path.join(recordDir, "chat.db"), [
        ["__migration_version__", 9],
      ]);
      writeStoreRowsSync(path.join(recordDir, ".instrument", "task.db"), [
        [SESSION_KEY, {}],
      ]);

      const result = await migrate();
      marks = { ...marks, layoutVersion: 0 };
      await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(chatFiles("2026-10-12-chat")).toEqual(["chat.db"]);
      expect(
        sessionKeys(".instrument", "chats", "2026-10-12-chat", "chat.db"),
      ).toEqual([SESSION_KEY]);
      expect(asideFiles("2026-10-12-chat")).toEqual(["chat.db"]);
    });

    it("leaves both stores alone where each holds sessions", async () => {
      writeChatStores("2026-10-01-chat", {
        "chat.db": [[SESSION_KEY, {}]],
        "task.db": [[OTHER_SESSION_KEY, {}]],
      });

      const result = await migrate();
      marks = { ...marks, layoutVersion: 0 };
      await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(result.chatRecords.done).toContain(
        `2026-10-01-chat: left ${path.join(privateDirOf("2026-10-01-chat"), "chat.db")} (holds sessions) beside ${path.join(privateDirOf("2026-10-01-chat"), "task.db")} (holds sessions)`,
      );
      expect(
        sessionKeys(".instrument", "chats", "2026-10-01-chat", "chat.db"),
      ).toEqual([SESSION_KEY]);
      expect(
        sessionKeys(
          ".instrument",
          "chats",
          "2026-10-01-chat",
          ".instrument",
          "task.db",
        ),
      ).toEqual([OTHER_SESSION_KEY]);
      expect(exists(".instrument", ".pre-chats", EMPTY_STORES)).toBe(false);
    });

    // A chat the 1.x migration staged and could not finish holds the task's
    // own database beside the one that migration wrote for the chat, and
    // names them itself once it finishes.
    it("leaves a staged chat's databases to the 1.x migration", async () => {
      writeChatFiles(".2026-10-01-chat.partial", {
        ".chat.db": "staged",
        "task.db": "the task's own",
      });

      await migrate();

      expect(
        fs
          .readdirSync(
            path.join(
              rootDir,
              ".instrument",
              "chats",
              ".2026-10-01-chat.partial",
              ".instrument",
            ),
          )
          .toSorted(),
      ).toEqual([".chat.db", "task.db"]);
    });

    it("renames the window's database too", async () => {
      const windowPrivate = path.join(
        rootDir,
        ".instrument",
        "window",
        ".instrument",
      );
      fs.mkdirSync(windowPrivate, { recursive: true });
      fs.writeFileSync(path.join(windowPrivate, "task.db"), "tabs");

      await migrate();

      expect(
        fs.readdirSync(path.join(rootDir, ".instrument", "window")),
      ).toEqual(["chat.db"]);
      expect(read(".instrument", "window", "chat.db")).toBe("tabs");
    });

    // The step runs on its own for every workspace, a folder the person
    // picked included, where the rest of the sweep runs only on one in the
    // app's own data: nothing there has ever swept, so nothing has ever
    // named a chat's database.
    describe("named outside the sweep", () => {
      // A chat in a workspace the sweep never reached: its records at the top
      // of its folder, where the chat opens them, and the database the betas
      // wrote still under its own name below.
      function writePickedFolderChat(id: string) {
        const recordDir = path.join(rootDir, ".instrument", "chats", id);
        fs.mkdirSync(path.join(recordDir, ".instrument"), { recursive: true });
        writeStoreRowsSync(path.join(recordDir, "chat.db"), [
          ["__migration_version__", 9],
        ]);
        writeStoreRowsSync(path.join(recordDir, ".instrument", "task.db"), [
          [SESSION_KEY, {}],
        ]);
      }

      it("gives the chat the database holding its conversation, with no marks and no sweep", () => {
        writePickedFolderChat("2026-10-12-chat");

        const named = renameChatDatabases(rootDir);

        expect(named.failed).toBe(0);
        // Where the chat opens it, rather than in the `.instrument/` the
        // split would have lifted it out of: no split runs here.
        expect(
          sessionKeys(".instrument", "chats", "2026-10-12-chat", "chat.db"),
        ).toEqual([SESSION_KEY]);
        // The folder the database came out of stays: only the split, which
        // the rest of the sweep runs, clears it away.
        expect(chatFiles("2026-10-12-chat")).toEqual([
          ".instrument",
          "chat.db",
        ]);
        expect(asideFiles("2026-10-12-chat")).toEqual(["chat.db"]);
        // The rest of the sweep stays for a workspace in the app's own data,
        // and nothing marks this one as swept.
        expect(marks).toEqual({});

        expect(renameChatDatabases(rootDir)).toEqual({ done: [], failed: 0 });
        expect(
          sessionKeys(".instrument", "chats", "2026-10-12-chat", "chat.db"),
        ).toEqual([SESSION_KEY]);
        expect(asideFiles("2026-10-12-chat")).toEqual(["chat.db"]);
      });

      // What it may touch is in the workspace's own `.instrument/` alone, so
      // a link in place of a folder it reads is left as it is rather than
      // followed to whatever the person keeps there.
      it("follows no link out of the workspace's own folder", () => {
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
        try {
          for (const name of ["chats", "window"]) {
            const chat = path.join(outside, name, "2026-10-12-chat");
            fs.mkdirSync(path.join(chat, ".instrument"), { recursive: true });
            fs.writeFileSync(path.join(chat, "chat.db"), "theirs");
            fs.writeFileSync(
              path.join(chat, ".instrument", "task.db"),
              "theirs",
            );
          }
          fs.mkdirSync(path.join(rootDir, ".instrument"), { recursive: true });
          fs.symlinkSync(
            path.join(outside, "chats"),
            path.join(rootDir, ".instrument", "chats"),
          );
          fs.symlinkSync(
            path.join(outside, "window", "2026-10-12-chat"),
            path.join(rootDir, ".instrument", "window"),
          );

          expect(renameChatDatabases(rootDir)).toEqual({
            done: [],
            failed: 0,
          });

          for (const name of ["chats", "window"]) {
            expect(
              fs
                .readdirSync(path.join(outside, name, "2026-10-12-chat"), {
                  recursive: true,
                })
                .map(String)
                .toSorted(),
            ).toEqual([
              ".instrument",
              path.join(".instrument", "task.db"),
              "chat.db",
            ]);
          }
        } finally {
          fs.rmSync(outside, { force: true, recursive: true });
        }
      });
    });

    // What an earlier build left under a chat's tasks/ is nobody's record, so
    // its database keeps its name and is set aside out of the chat's folder.
    it("sets aside the records under a chat's tasks/ without renaming them", async () => {
      const leftOver = path.join(
        rootDir,
        "chats",
        "2026-10-01-chat",
        "tasks",
        "2026-10-01-fork",
        ".instrument",
      );
      fs.mkdirSync(leftOver, { recursive: true });
      fs.writeFileSync(path.join(leftOver, "task.db"), "fork");

      await migrate();

      expect(exists(".instrument", "chats", "2026-10-01-chat", "tasks")).toBe(
        false,
      );
      expect(
        read(
          ".instrument",
          ".pre-chats",
          "chat-task-records",
          "2026-10-01-chat",
          "2026-10-01-fork",
          "task.db",
        ),
      ).toBe("fork");
    });
  });

  describe("a chat's work", () => {
    it("moves a chat's work to its work folder in the machine folder, leaving its records", async () => {
      const chat = path.join(rootDir, "chats", "2026-10-01-chat");
      const record = path.join(
        rootDir,
        ".instrument",
        "chats",
        "2026-10-01-chat",
      );
      fs.mkdirSync(path.join(chat, ".instrument"), { recursive: true });
      fs.writeFileSync(path.join(chat, ".instrument", "settings.json"), "{}");
      fs.mkdirSync(path.join(chat, "attachments"));
      fs.writeFileSync(path.join(chat, "attachments", "a.png"), "png");
      fs.mkdirSync(path.join(chat, "work"));
      fs.writeFileSync(path.join(chat, "work", "report.md"), "report");

      const result = await migrate();

      expect(result.chatRecords.failed).toBe(0);
      expect(fs.readdirSync(record).toSorted()).toEqual([
        "attachments",
        "settings.json",
      ]);
      expect(
        fs.readFileSync(
          path.join(machineDir, "work", "2026-10-01-chat", "work", "report.md"),
          "utf8",
        ),
      ).toBe("report");
    });

    // The 1.x migration makes its chats in the shape earlier builds left, so
    // they are split in the same sweep, after it.
    it("splits the chats the 1.x migration made in the same sweep", async () => {
      vi.mocked(migrateLegacyTasks).mockImplementation(() => {
        const chat = path.join(
          rootDir,
          ".instrument",
          "chats",
          "2026-06-23-a-bug",
        );
        fs.mkdirSync(path.join(chat, ".instrument"), { recursive: true });
        fs.writeFileSync(path.join(chat, ".instrument", "chat.db"), "db");
        fs.writeFileSync(path.join(chat, "notes.md"), "notes");
        return Promise.resolve({ ...NOTHING_ADOPTED, adoptedCount: 1 });
      });

      await migrate();

      expect(read(".instrument", "chats", "2026-06-23-a-bug", "chat.db")).toBe(
        "db",
      );
      expect(
        exists(".instrument", "chats", "2026-06-23-a-bug", ".instrument"),
      ).toBe(false);
      expect(
        fs.readFileSync(
          path.join(machineDir, "work", "2026-06-23-a-bug", "notes.md"),
          "utf8",
        ),
      ).toBe("notes");
    });

    // A chat whose database clashes with one already at its new place keeps
    // its settings back, so it is listed nowhere until the clash is settled.
    it("leaves the mark unwritten while a chat's records clash, so the next boot finishes it", async () => {
      const record = path.join(rootDir, ".instrument", "chats", "a-chat");
      fs.mkdirSync(path.join(record, ".instrument"), { recursive: true });
      fs.writeFileSync(path.join(record, ".instrument", "chat.db"), "older");
      fs.writeFileSync(path.join(record, ".instrument", "settings.json"), "{}");
      fs.writeFileSync(path.join(record, "chat.db"), "current");

      expect((await migrate()).chatRecords.failed).toBe(1);
      expect(marks.layoutVersion).toBeUndefined();
      expect(exists(".instrument", "chats", "a-chat", "settings.json")).toBe(
        false,
      );

      fs.rmSync(path.join(record, ".instrument", "chat.db"));

      expect((await migrate()).chatRecords.failed).toBe(0);
      expect(marks.layoutVersion).toBeDefined();
      expect(exists(".instrument", "chats", "a-chat", "settings.json")).toBe(
        true,
      );
    });

    it("removes the temp folder an external browser cloned a profile into", async () => {
      const clone = path.join(
        rootDir,
        ".instrument",
        "external-browser-tmp",
        "agent-browser-profile-1",
      );
      fs.mkdirSync(clone, { recursive: true });
      fs.writeFileSync(path.join(clone, "Cookies"), "sqlite");

      await migrate();

      expect(exists(".instrument", "external-browser-tmp")).toBe(false);
    });
  });

  // Builds before kept the app's folders at the workspace's top level; the
  // sweep moves them into its `.instrument/` before anything reads them.
  describe("the app's folders", () => {
    it("moves them in before the 1.x migration, which finds every project there", async () => {
      fs.mkdirSync(path.join(rootDir, "topics", "Home", ".instrument"), {
        recursive: true,
      });
      fs.mkdirSync(path.join(rootDir, "chats", "2026-10-01-chat"), {
        recursive: true,
      });
      const seen: string[] = [];
      vi.mocked(migrateLegacyTasks).mockImplementation(() => {
        seen.push(...fs.readdirSync(rootDir).toSorted());
        seen.push(
          ...fs.readdirSync(path.join(rootDir, ".instrument", "topics")),
        );
        return Promise.resolve(NOTHING_ADOPTED);
      });

      const result = await migrate();

      expect(result.appFolders.failed).toBe(0);
      expect(seen).toEqual([".instrument", "Home"]);
      expect(fs.readdirSync(rootDir)).toEqual([".instrument"]);
      expect(marks.layoutVersion).toBeDefined();
    });

    // Windows ignores a folder's mode bits, so nothing there keeps a move out.
    it.skipIf(process.platform === "win32")(
      "leaves the mark unwritten while one could not move, so the next boot retries it",
      async () => {
        fs.mkdirSync(path.join(rootDir, "drafts", "a"), { recursive: true });
        const into = path.join(rootDir, ".instrument", "drafts");
        fs.mkdirSync(path.join(into, "b"), { recursive: true });
        // A folder nothing can be moved into.
        fs.chmodSync(into, 0o555);

        try {
          const first = await migrate();
          expect(first.appFolders.failed).toBe(1);
          expect(marks.layoutVersion).toBeUndefined();
        } finally {
          fs.chmodSync(into, 0o755);
        }

        const second = await migrate();
        expect(second.appFolders.failed).toBe(0);
        expect(marks.layoutVersion).toBeDefined();
        expect(fs.readdirSync(into).toSorted()).toEqual(["a", "b"]);
        expect(exists("drafts")).toBe(false);
      },
    );

    it("leaves the mark unwritten while an entry clashes with one already moved in", async () => {
      fs.mkdirSync(path.join(rootDir, "drafts", "b"), { recursive: true });
      fs.writeFileSync(path.join(rootDir, "drafts", "b", "draft.md"), "older");
      const into = path.join(rootDir, ".instrument", "drafts", "b");
      fs.mkdirSync(into, { recursive: true });
      fs.writeFileSync(path.join(into, "draft.md"), "newer");

      expect((await migrate()).appFolders.failed).toBe(1);
      expect(marks.layoutVersion).toBeUndefined();

      fs.rmSync(path.join(into, "draft.md"));

      expect((await migrate()).appFolders.failed).toBe(0);
      expect(marks.layoutVersion).toBeDefined();
      expect(fs.readFileSync(path.join(into, "draft.md"), "utf8")).toBe(
        "older",
      );
      expect(exists("drafts")).toBe(false);
    });
  });

  describe("layout version mark", () => {
    it("records the mark, then skips the per-task sweep while it is current", async () => {
      await migrate();
      expect(marks.layoutVersion).toBeDefined();

      // A legacy-shaped task appearing after the sweep (e.g. hand-copied into
      // tasks/) is left alone until the layout version is bumped.
      const chatDir = path.join(rootDir, "tasks", "abc");
      fs.mkdirSync(chatDir, { recursive: true });
      fs.writeFileSync(path.join(chatDir, "instrument.json"), `{"name":"Abc"}`);

      await migrate();

      expect(exists("tasks", "abc", "instrument.json")).toBe(true);
      expect(exists("tasks", "abc", ".instrument", "settings.json")).toBe(
        false,
      );
    });

    it("re-runs the sweep when the mark holds a stale version", async () => {
      await migrate();
      marks = { ...marks, layoutVersion: 0 };
      const chatDir = path.join(rootDir, "tasks", "abc");
      fs.mkdirSync(chatDir, { recursive: true });
      fs.writeFileSync(path.join(chatDir, "instrument.json"), `{"name":"Abc"}`);

      await migrate();

      expect(readSettings("abc").name).toBe("Abc");
      expect(exists("tasks", "abc", "instrument.json")).toBe(false);
    });

    it("adopts 1.x tasks only on a sweep, so a boot with a current mark skips it", async () => {
      await migrate();
      await migrate();

      expect(migrateLegacyTasks).toHaveBeenCalledTimes(1);
    });

    it("leaves the mark unwritten while a 1.x task is left over, so the next boot retries it", async () => {
      vi.mocked(migrateLegacyTasks).mockResolvedValueOnce({
        ...NOTHING_ADOPTED,
        leftOver: 1,
      });

      await migrate();
      expect(marks.layoutVersion).toBeUndefined();

      await migrate();
      expect(migrateLegacyTasks).toHaveBeenCalledTimes(2);
      expect(marks.layoutVersion).toBeDefined();
    });

    it("leaves the mark unwritten while a chat's work could not move, so the next boot retries it", async () => {
      const chat = path.join(rootDir, "chats", "2026-10-01-chat");
      fs.mkdirSync(path.join(chat, "work"), { recursive: true });
      fs.writeFileSync(path.join(chat, "work", "report.md"), "report");
      // Something in the way of every work folder.
      fs.writeFileSync(path.join(machineDir, "work"), "not a folder");

      const first = await migrate();
      expect(first.chatRecords.failed).toBeGreaterThan(0);
      expect(marks.layoutVersion).toBeUndefined();

      fs.rmSync(path.join(machineDir, "work"));
      const second = await migrate();
      expect(second.chatRecords.failed).toBe(0);
      expect(marks.layoutVersion).toBeDefined();
      expect(exists(".instrument", "chats", "2026-10-01-chat", "work")).toBe(
        false,
      );
    });

    it("sweeps tasks the legacy projects/ move brought in even when the mark is current", async () => {
      await migrate();
      // A lost legacy mark re-runs pass 1; the tasks it moves in are
      // legacy-shaped and must be normalized despite the current layout mark.
      marks = { ...marks, legacyProjectsMigrated: undefined };
      writeLegacyTask("def", { "sessions.db": "db2" });

      await migrate();

      expect(read("tasks", "def", ".instrument", "task.db")).toBe("db2");
    });
  });

  it("folds user-provided and agent-retrieved into attachments/", async () => {
    const taskRoot = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(path.join(taskRoot, "user-provided"), { recursive: true });
    fs.mkdirSync(path.join(taskRoot, "agent-retrieved"), { recursive: true });
    fs.writeFileSync(path.join(taskRoot, "user-provided", "upload.txt"), "up");
    fs.writeFileSync(path.join(taskRoot, "agent-retrieved", "page.html"), "pg");

    await migrate();

    expect(read("tasks", "abc", "attachments", "upload.txt")).toBe("up");
    expect(read("tasks", "abc", "attachments", "page.html")).toBe("pg");
    expect(exists("tasks", "abc", "user-provided")).toBe(false);
    expect(exists("tasks", "abc", "agent-retrieved")).toBe(false);
  });

  // A throw out of one task used to leave the sweep before the 1.x tasks
  // became chats, so one task nothing could put in shape kept every other
  // one out of the chat list.
  it("counts a task it cannot put in shape and goes on to the rest", async () => {
    const broken = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(broken, { recursive: true });
    // A file where the folder of sent files would be cannot be listed.
    fs.writeFileSync(path.join(broken, "user-provided"), "not a folder");
    const sound = path.join(rootDir, "tasks", "def");
    fs.mkdirSync(path.join(sound, "user-provided"), { recursive: true });
    fs.writeFileSync(path.join(sound, "user-provided", "upload.txt"), "up");

    const result = await migrate();

    expect(read("tasks", "def", "attachments", "upload.txt")).toBe("up");
    expect(result.chatRecords.failed).toBe(1);
    expect(result.chatRecords.done).toContainEqual(
      expect.stringContaining(`could not put ${broken} in shape`),
    );
    expect(migrateLegacyTasks).toHaveBeenCalled();
    expect(marks.layoutVersion).toBeUndefined();
  });

  // Two files of one name in the folders being folded together are two
  // files, and the one whose name is taken lands beside it rather than
  // staying in a folder the work is about to carry off.
  it("lands an attachment whose name is taken beside the one holding it", async () => {
    const taskRoot = path.join(rootDir, "tasks", "abc");
    fs.mkdirSync(path.join(taskRoot, "attachments"), { recursive: true });
    fs.mkdirSync(path.join(taskRoot, "user-provided"), { recursive: true });
    fs.mkdirSync(path.join(taskRoot, "agent-retrieved"), { recursive: true });
    fs.writeFileSync(path.join(taskRoot, "attachments", "shot.png"), "first");
    fs.writeFileSync(path.join(taskRoot, "user-provided", "shot.png"), "sent");
    fs.writeFileSync(path.join(taskRoot, "agent-retrieved", "shot.png"), "got");

    const result = await migrate();

    expect(result.chatRecords.failed).toBe(0);
    expect(result.chatRecords.done).toContain(
      `abc: moved ${path.join(taskRoot, "user-provided", "shot.png")} to ${path.join(taskRoot, "attachments", "shot-2.png")}, its own name taken`,
    );
    expect(read("tasks", "abc", "attachments", "shot.png")).toBe("first");
    expect(read("tasks", "abc", "attachments", "shot-2.png")).toBe("sent");
    expect(read("tasks", "abc", "attachments", "shot-3.png")).toBe("got");
    expect(exists("tasks", "abc", "user-provided")).toBe(false);
    expect(exists("tasks", "abc", "agent-retrieved")).toBe(false);

    marks = { ...marks, layoutVersion: 0 };
    expect((await migrate()).chatRecords).toEqual({ done: [], failed: 0 });
    expect(
      fs.readdirSync(path.join(taskRoot, "attachments")).toSorted(),
    ).toEqual(["shot-2.png", "shot-3.png", "shot.png"]);
  });
});
