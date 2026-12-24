import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { moveLegacyOutputsToFiles } from "./legacy-outputs";
import { legacyTaskRecordsDir } from "./migrate-legacy-tasks";
import { movedOutputOf } from "./moved-outputs";
import { upgradeLeftoversDir } from "./upgrade-leftovers";
import { workspaceLayout } from "./workspace-layout";

/** Whether the next path rewrite ends the process instead, as a launch cut off before it. */
const cut = vi.hoisted(() => ({ beforeRewrite: false }));

vi.mock("./rewrite-stored-paths", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./rewrite-stored-paths")>();
  return {
    ...actual,
    rewriteStoredPaths: (
      ...args: Parameters<typeof actual.rewriteStoredPaths>
    ) => {
      if (cut.beforeRewrite) {
        cut.beforeRewrite = false;
        throw new Error("cut off");
      }
      return actual.rewriteStoredPaths(...args);
    },
  };
});

let base: string;
let rootDir: string;
let machineDir: string;
let workFoldersDir: string;
let filesDir: string;

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outputs-")));
  rootDir = path.join(base, "workspace");
  machineDir = path.join(base, "machine");
  workFoldersDir = path.join(base, "work");
  filesDir = path.join(base, "Files");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(base, { force: true, recursive: true });
});

function write(file: string, contents = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

/** A chat made from a 1.x task called `name`, with `files` in its work folder. */
function convertedChat(
  chatId: string,
  name: string | undefined,
  files: Record<string, string>,
) {
  fs.mkdirSync(path.join(workspaceLayout(rootDir).chatsDir, chatId), {
    recursive: true,
  });
  if (name !== undefined) {
    write(
      path.join(legacyTaskRecordsDir(rootDir, chatId), "settings.json"),
      JSON.stringify({ name }),
    );
  }
  for (const [file, contents] of Object.entries(files)) {
    write(path.join(workFoldersDir, chatId, file), contents);
  }
}

/** Everything under `dir`, with `/` between names on every system. */
function listed(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split(path.sep).join("/"))
    .toSorted();
}

function move() {
  return moveLegacyOutputsToFiles({
    filesDir,
    machineDir,
    rootDir,
    workFoldersDir,
  });
}

describe("moveLegacyOutputsToFiles", () => {
  it("finds a task's records the copier moved into the machine folder", () => {
    convertedChat("squares", undefined, { "output/squares.pdf": "pdf" });
    write(
      path.join(
        upgradeLeftoversDir(machineDir),
        "task-records",
        "squares",
        "settings.json",
      ),
      JSON.stringify({ name: "Squares" }),
    );

    move();

    expect(listed(filesDir)).toEqual(["Squares", "Squares/squares.pdf"]);
  });

  // The copier moves the set-aside records a file at a time and leaves one
  // the service keeps by name only, so each copy may hold part of them.
  it("reads a task's title from the copy that has its file, past one evicted as a placeholder", () => {
    convertedChat("squares", undefined, { "output/squares.pdf": "pdf" });
    write(
      path.join(
        upgradeLeftoversDir(machineDir),
        "task-records",
        "squares",
        "settings.json",
      ),
      JSON.stringify({ name: "Squares" }),
    );
    write(
      path.join(legacyTaskRecordsDir(rootDir, "squares"), ".task.db.icloud"),
      "a placeholder",
    );

    move();

    expect(listed(filesDir)).toEqual(["Squares", "Squares/squares.pdf"]);
  });

  it.runIf(process.platform === "darwin")(
    "never reads a task's file the service keeps by name only",
    () => {
      convertedChat("squares", undefined, { "output/squares.pdf": "pdf" });
      write(
        path.join(
          upgradeLeftoversDir(machineDir),
          "task-records",
          "squares",
          "settings.json",
        ),
        JSON.stringify({ name: "Squares" }),
      );
      const evicted = path.join(
        legacyTaskRecordsDir(rootDir, "squares"),
        "settings.json",
      );
      write(evicted, JSON.stringify({ name: "Evicted" }));
      const statSync = fs.statSync.bind(fs);
      vi.spyOn(fs, "statSync").mockImplementation(((
        file: fs.PathLike,
        options?: fs.StatSyncOptions,
      ) => {
        const stats = statSync(file, options);
        return file === evicted && stats
          ? Object.assign(stats, { blocks: 0 })
          : stats;
      }) as typeof fs.statSync);
      const readFileSync = vi.spyOn(fs, "readFileSync");

      move();

      expect(listed(filesDir)).toEqual(["Squares", "Squares/squares.pdf"]);
      expect(readFileSync.mock.calls.map(([file]) => file)).not.toContain(
        evicted,
      );
    },
  );

  it("moves a 1.x task's output into a Files folder named for its chat", () => {
    convertedChat("squares", "Red and blue squares PDF", {
      "output/charts/one.png": "1",
      "output/squares.pdf": "pdf",
      "work/make.py": "py",
    });

    expect(move().failed).toBe(0);

    expect(listed(filesDir)).toEqual([
      "Red and blue squares PDF",
      "Red and blue squares PDF/charts",
      "Red and blue squares PDF/charts/one.png",
      "Red and blue squares PDF/squares.pdf",
    ]);
    expect(listed(path.join(workFoldersDir, "squares"))).toEqual([
      "work",
      "work/make.py",
    ]);
    for (const relative of ["output/squares.pdf", "output/charts/one.png"]) {
      expect(movedOutputOf({ chatId: "squares", machineDir, relative })).toBe(
        path.join(
          filesDir,
          "Red and blue squares PDF",
          relative.slice("output/".length),
        ),
      );
    }
    expect(
      movedOutputOf({
        chatId: "squares",
        machineDir,
        relative: "work/make.py",
      }),
    ).toBeUndefined();
  });

  it("joins a folder already there, numbering a name it holds", () => {
    write(path.join(filesDir, "Report", "summary.md"), "mine");
    convertedChat("report", "Report", {
      "output/data.csv": "csv",
      "output/summary.md": "theirs",
    });

    move();

    expect(listed(path.join(filesDir, "Report"))).toEqual([
      "data.csv",
      "summary-2.md",
      "summary.md",
    ]);
    expect(
      fs.readFileSync(path.join(filesDir, "Report", "summary.md"), "utf8"),
    ).toBe("mine");
    expect(
      movedOutputOf({
        chatId: "report",
        machineDir,
        relative: "output/summary.md",
      }),
    ).toBe(path.join(filesDir, "Report", "summary-2.md"));
  });

  it("makes no folder for a task that handed nothing over", () => {
    convertedChat("empty", "Nothing made", { "work/notes.txt": "x" });
    fs.mkdirSync(path.join(workFoldersDir, "empty", "output"));

    move();

    expect(fs.existsSync(filesDir)).toBe(false);
    expect(listed(path.join(workFoldersDir, "empty"))).toEqual([
      "work",
      "work/notes.txt",
    ]);
  });

  it("leaves the output/ of a chat no 1.x task was made into", () => {
    convertedChat("native", undefined, { "output/mine.txt": "x" });

    move();

    expect(fs.existsSync(filesDir)).toBe(false);
    expect(listed(path.join(workFoldersDir, "native"))).toEqual([
      "output",
      "output/mine.txt",
    ]);
  });

  it("finds nothing more to move when run again", () => {
    convertedChat("squares", "Squares", { "output/squares.pdf": "pdf" });
    move();

    expect(move()).toEqual({ done: [], failed: 0 });
    expect(listed(filesDir)).toEqual(["Squares", "Squares/squares.pdf"]);
  });

  it("writes a stored path where a sweep cut off after its move took it", () => {
    write(path.join(filesDir, "Squares", "squares.pdf"), "mine");
    convertedChat("squares", "Squares", { "output/squares.pdf": "pdf" });
    const was = path.join(workFoldersDir, "squares", "output", "squares.pdf");
    const permissions = path.join(
      machineDir,
      WORKSPACE_MACHINE_ENTRIES.permissions,
    );
    write(permissions, JSON.stringify({ folders: [{ path: was }] }));
    cut.beforeRewrite = true;

    expect(move).toThrow("cut off");
    move();

    expect(JSON.parse(fs.readFileSync(permissions, "utf8"))).toEqual({
      folders: [{ path: path.join(filesDir, "Squares", "squares-2.pdf") }],
    });
  });
});
