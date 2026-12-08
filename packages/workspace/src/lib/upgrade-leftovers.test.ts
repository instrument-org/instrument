import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { FolderHeldUpError } from "./local-records/folder-gate";
import {
  LEFT_IN_WORKSPACE_FILE_NAME,
  moveUpgradeLeftovers,
} from "./upgrade-leftovers";

const dir = withTempDir("upgrade-leftovers");
const from = () =>
  path.join(dir.path, "workspace", ".instrument", ".pre-chats");
const to = () => path.join(dir.path, "machine", "1.x-upgrade-leftovers");

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Every file under a folder, by its path there. */
function files(root: string): string[] {
  return fs.existsSync(root)
    ? fs
        .readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) =>
          path.relative(root, path.join(entry.parentPath, entry.name)),
        )
        .toSorted()
    : [];
}

const run = <T>(_file: string, operation: () => Promise<T>) => operation();

it("moves each file here, leaving and listing the ones the service keeps by name only", async () => {
  write(path.join(from(), "task-records", "chat_a", "task.db"), "a");
  write(path.join(from(), "projects", "Notes", "AGENTS.md"), "notes");
  write(path.join(from(), "empty-tasks", "t", "settings.json"), "{}");
  const evicted = path.join(from(), "projects", "Notes", "AGENTS.md");

  const moved = await moveUpgradeLeftovers({
    from: from(),
    inFolder: run,
    isKeptByNameOnly: (file) => file === evicted,
    to: to(),
  });

  expect(moved).toEqual({
    left: [path.join("projects", "Notes", "AGENTS.md")],
    moved: 2,
  });
  expect(files(to())).toEqual([
    path.join("empty-tasks", "t", "settings.json"),
    LEFT_IN_WORKSPACE_FILE_NAME,
    path.join("task-records", "chat_a", "task.db"),
  ]);
  expect(
    fs.readFileSync(
      path.join(to(), "task-records", "chat_a", "task.db"),
      "utf8",
    ),
  ).toBe("a");
  // Only the folders holding the file left behind stay.
  expect(files(from())).toEqual([path.join("projects", "Notes", "AGENTS.md")]);
  expect(fs.readdirSync(from())).toEqual(["projects"]);
});

it("leaves where it is a file iCloud Drive evicted before macOS 14, listed by its own name", async () => {
  const placeholder = path.join(from(), "projects", ".AGENTS.md.icloud");
  write(placeholder, "placeholder");

  const moved = await moveUpgradeLeftovers({
    from: from(),
    inFolder: run,
    isKeptByNameOnly: () => false,
    to: to(),
  });

  expect(moved).toEqual({
    left: [path.join("projects", "AGENTS.md")],
    moved: 0,
  });
  expect(fs.existsSync(placeholder)).toBe(true);
});

it("reads nothing a reader would wait on, and lists it", async () => {
  const stuck = path.join(from(), "task-records", "chat_a", "task.db");
  fs.mkdirSync(path.dirname(stuck), { recursive: true });
  // A FIFO blocks whoever opens it until a writer does.
  execFileSync("mkfifo", [stuck]);

  const moved = await moveUpgradeLeftovers({
    from: from(),
    inFolder: run,
    isKeptByNameOnly: () => false,
    to: to(),
  });

  expect(moved.left).toEqual([path.join("task-records", "chat_a", "task.db")]);
});

it("carries on at the next launch after an operation the folder held up, losing nothing", async () => {
  write(path.join(from(), "a.json"), "a");
  write(path.join(from(), "b.json"), "b");
  const heldUp = path.join(from(), "b.json");

  await expect(
    moveUpgradeLeftovers({
      from: from(),
      inFolder: (file, operation) =>
        file === heldUp
          ? Promise.reject(new FolderHeldUpError(file))
          : operation(),
      isKeptByNameOnly: () => false,
      to: to(),
    }),
  ).rejects.toThrow(FolderHeldUpError);
  expect([...files(from()), ...files(to())].toSorted()).toEqual([
    "a.json",
    "b.json",
  ]);

  expect(
    await moveUpgradeLeftovers({
      from: from(),
      inFolder: run,
      isKeptByNameOnly: () => false,
      to: to(),
    }),
  ).toEqual({ left: [], moved: 1 });
  expect(files(to())).toEqual(["a.json", "b.json"]);
  expect(fs.existsSync(from())).toBe(false);
});
