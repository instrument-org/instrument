import {
  PRIVATE_FOLDER_NAME,
  SETTINGS_FILE_NAME,
} from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";

import {
  CHAT_DB_FILE_NAME,
  CHAT_FOLDER_NAMES,
  HANDOFF_NOTES_FILE_NAME,
  TASKS_DIR_NAME,
} from "../constants";
import {
  entryExists,
  isDirectorySync,
  mergeEntrySync,
  moveEntrySync,
  removeEntrySync,
  removeIfEmptySync,
} from "./move-entry";
import { BLOBS_FOLDER_NAME } from "./records/blobs";
import { DEVICE_ID_PATTERN } from "./records/device-id";
import { COPY_SUFFIXES, parseRecordFileName } from "./records/file-names";
import { rewriteStoredPaths } from "./rewrite-stored-paths";
import { workspaceLayout } from "./workspace-layout";
import { upgradeLeftoversDir } from "./upgrade-leftovers";

// The names earlier builds used, spelled out rather than built from the
// current ones: they are what is on disk from before.
const AGENT_BROWSER_HOME_DIR_NAME = "agent-browser-home";
const LEGACY_HANDOFF_NOTES_PATH = ["work", "handoff-notes.md"];
const TASK_RECORDS_SET_ASIDE_DIR_NAME = "chat-task-records";
// Where earlier builds copied a skill a chat or a task loaded, below its
// folder (`skills/<source>/<name>`), and the sources of the skills the app
// ships, whose copies are the app's own.
const SKILL_COPY_DIRS = [["skills"], ["work", "skills"]];
const APP_SKILL_SOURCES = ["instrument", "system"];

// A SQLite database and the files beside it, sidecars first: a move cut short
// between them leaves the database where it was, with no sidecar the store
// would pair with a database that is not its own.
const DB_FILE_SUFFIXES = ["-wal", "-shm", "-journal", ""];

/**
 * What a work folder never takes from the folder it moves out of: what holds
 * this computer's absolute paths (a virtualenv's scripts and launchers,
 * pnpm's links) or only scratch, all of which the agent's next command makes
 * again where it now works.
 */
const REBUILT_ENTRY_NAMES = new Set(["node_modules", ".venv", ".tmp"]);

/** What a chat's record folder keeps by name; see `isRecordEntry`. */
const RECORD_ENTRY_NAMES = new Set([
  BLOBS_FOLDER_NAME,
  CHAT_FOLDER_NAMES.attachments,
  HANDOFF_NOTES_FILE_NAME,
  SETTINGS_FILE_NAME,
  ...DB_FILE_SUFFIXES.map((suffix) => `${CHAT_DB_FILE_NAME}${suffix}`),
]);

/** A device's `state.<device>.json`, or a sync engine's copy of one. */
const STATE_FILE_NAME = new RegExp(
  `^state\\.(?:${DEVICE_ID_PATTERN})${COPY_SUFFIXES}\\.json$`,
);

/**
 * Whether an entry of a chat's record folder is a record, which stays:
 * what a beta kept there, and the per-device logs, settings and state the
 * chat-database converter writes there, which a sweep run again after one
 * that left something behind finds beside the work it still has to move.
 * Everything else is work.
 */
function isRecordEntry(name: string): boolean {
  return (
    RECORD_ENTRY_NAMES.has(name) ||
    parseRecordFileName(name) !== undefined ||
    STATE_FILE_NAME.test(name)
  );
}

export interface ChatRecordsSplit {
  /** One line per chat that changed, and one per entry left or failed. */
  done: string[];
  /**
   * Entries that could not be moved, because the move failed or their new
   * place is taken, which the next sweep tries again.
   */
  failed: number;
}

/**
 * Takes each chat's work out of the folder that holds its records, as builds
 * before kept them together: the records (`chat.db`, `settings.json`) up out
 * of the folder's `.instrument/` to its top, beside `attachments/`, and the
 * handoff notes from `work/` beside them; everything else (`work/`,
 * `downloads/`, `.tool-output/`, the agent's own files, the package template)
 * into the chat's work folder (`workFoldersDir`), at the same
 * place below it, so a path stored relative to the old folder reads the same
 * file. The window's record folder is split the same way.
 *
 * A virtualenv, `node_modules` and the scratch folder are dropped rather than
 * moved, and so are `agent-browser`'s old home and the copies of the app's
 * own skills an earlier build made when one was loaded, whose packages'
 * links break on a move and which the app reads where it keeps them now
 * (a skill the agent wrote beside them under another name moves with the
 * rest). A `tasks/` folder an earlier
 * build left in a chat goes to the work folder with the rest, but for each
 * old task's own records, which are set aside with what the migrations kept
 * (`upgradeLeftoversDir`).
 *
 * Each entry is renamed (copied, then removed, across volumes, and retried
 * for a moment on Windows) only where its new place is free; a folder whose
 * new place is taken has its entries moved into it one by one, and an entry
 * still taken is left where it was. Settings move only after the database,
 * so a chat whose database could not move stays listed nowhere rather than
 * opening an empty one. Anything that fails, or whose place is taken, is
 * left in place and counted (`failed`), so the sweep is not marked done and
 * the next one tries it again. Writes a path the app stored into the old
 * folder where the work went (`rewriteStoredPaths`). Synchronous, with no
 * store open.
 *
 * A link anywhere in an old chat folder is acted on as a link, never
 * through: it moves with the work as a link, and one in place of what is
 * dropped is unlinked, so nothing it points to outside the workspace is
 * moved or deleted. The split never reads into a folder reached through a
 * link (the chat's `.instrument/`, `tasks/`, `work/`, a skills folder), and
 * a `chats/` folder that is itself a link is left whole.
 */
export function splitChatRecords({
  machineDir,
  rootDir,
  workFoldersDir,
}: {
  machineDir: string;
  rootDir: string;
  /** Where each chat's work goes, a folder per chat. */
  workFoldersDir: string;
}): ChatRecordsSplit {
  const split: ChatRecordsSplit = { done: [], failed: 0 };
  const layout = workspaceLayout(rootDir);
  const { chatsDir } = layout;
  const windowRecordDir = layout.windowDir;
  const windowWorkDir = path.join(workFoldersDir, "window");

  if (entryExists(chatsDir) && !isDirectorySync(chatsDir)) {
    split.done.push(`left ${chatsDir}: it is a link`);
  }
  const folders = [
    ...(isDirectorySync(chatsDir) ? readDirs(chatsDir, split) : [])
      // A name with a dot is a chat the 1.x migration has not finished.
      .filter((name) => !name.startsWith("."))
      .map((name) => ({
        name,
        recordDir: path.join(chatsDir, name),
        workDir: path.join(workFoldersDir, name),
      })),
    ...(isDirectorySync(windowRecordDir)
      ? [
          {
            name: "window",
            recordDir: windowRecordDir,
            workDir: windowWorkDir,
          },
        ]
      : []),
  ];
  for (const folder of folders) {
    splitOne({
      ...folder,
      setAsideDir: path.join(
        upgradeLeftoversDir(machineDir),
        TASK_RECORDS_SET_ASIDE_DIR_NAME,
        folder.name,
      ),
      split,
    });
  }
  split.done.push(
    ...rewriteStoredPaths({
      machineDir,
      moves: [
        { from: chatsDir, to: workFoldersDir },
        { from: windowRecordDir, to: windowWorkDir },
      ],
      rootDir,
    }),
  );
  return split;
}

/**
 * The names in `dir`, none where it cannot be listed. Given `split`, a
 * listing that fails for anything but the folder being gone counts as
 * failed, so the sweep runs again rather than leave what it could not see.
 */
function readEntries(dir: string, split?: ChatRecordsSplit): string[] {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    countUnlisted(split, dir, error);
    return [];
  }
}

function countUnlisted(
  split: ChatRecordsSplit | undefined,
  dir: string,
  error: unknown,
) {
  if (
    split === undefined ||
    (error instanceof Error && "code" in error && error.code === "ENOENT")
  ) {
    return;
  }
  split.failed++;
  split.done.push(`could not list ${dir} (${String(error)}); left it there`);
}

/**
 * Whether each name below `dir` in turn is a folder, never a link, so what
 * is done in the last one stays inside `dir`.
 */
function isFolderBelow(dir: string, ...names: string[]): boolean {
  let at = dir;
  for (const name of names) {
    at = path.join(at, name);
    if (!isDirectorySync(at)) {
      return false;
    }
  }
  return true;
}

/** The folders in `dir`, leaving out links to folders; `split` as {@link readEntries}. */
function readDirs(dir: string, split?: ChatRecordsSplit): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    countUnlisted(split, dir, error);
    return [];
  }
}

/**
 * Leaves an entry whose new place is taken where it was, counted as failed
 * so the next sweep tries it again.
 */
function leave(split: ChatRecordsSplit, from: string, to: string) {
  split.failed++;
  split.done.push(`left ${from}: ${to} is already there`);
}

/**
 * Runs one step of a chat's split, counting it as failed and logging why
 * when it throws, so the rest of the chat goes on.
 */
function step(split: ChatRecordsSplit, what: string, run: () => void): boolean {
  try {
    run();
    return true;
  } catch (error) {
    split.failed++;
    split.done.push(`could not ${what} (${String(error)}); left it there`);
    return false;
  }
}

function splitOne({
  name,
  recordDir,
  setAsideDir,
  split,
  workDir,
}: {
  name: string;
  recordDir: string;
  setAsideDir: string;
  split: ChatRecordsSplit;
  workDir: string;
}) {
  const moved: string[] = [];
  const privateDir = path.join(recordDir, PRIVATE_FOLDER_NAME);

  // The records, up out of the private dir, which a link is not.
  if (entryExists(privateDir) && !isDirectorySync(privateDir)) {
    split.done.push(`left ${privateDir}: it is a link`);
  } else {
    takeRecordsOut({ moved, privateDir, recordDir, split });
  }

  // The handoff notes are the conversation's, so they stay with its records.
  // Notes already beside them keep their place and the older ones are left
  // where they are, to go to the work folder with the rest of `work/`.
  const notes = path.join(recordDir, ...LEGACY_HANDOFF_NOTES_PATH);
  const notesTo = path.join(recordDir, HANDOFF_NOTES_FILE_NAME);
  if (
    isFolderBelow(recordDir, ...LEGACY_HANDOFF_NOTES_PATH.slice(0, -1)) &&
    entryExists(notes)
  ) {
    if (entryExists(notesTo)) {
      leave(split, notes, notesTo);
    } else {
      step(split, `move ${notes}`, () => {
        moveEntrySync(notes, notesTo);
        moved.push(LEGACY_HANDOFF_NOTES_PATH.join("/"));
      });
    }
  }

  dropAppSkillCopies({ dir: recordDir, moved, split });

  // An earlier build's task folders keep their files, which go with the
  // chat's work, but not their records or what rebuilds.
  const tasksDir = path.join(recordDir, TASKS_DIR_NAME);
  // A link moves with the rest as a link, nothing in it read.
  const hasTasks = isFolderBelow(recordDir, TASKS_DIR_NAME);
  for (const task of hasTasks ? readDirs(tasksDir, split) : []) {
    const taskDir = path.join(tasksDir, task);
    dropAppSkillCopies({
      dir: taskDir,
      label: `${TASKS_DIR_NAME}/${task}/`,
      moved,
      split,
    });
    const taskRecords = path.join(taskDir, PRIVATE_FOLDER_NAME);
    if (entryExists(taskRecords)) {
      const to = path.join(setAsideDir, task);
      if (entryExists(to)) {
        leave(split, taskRecords, to);
      } else {
        step(split, `set aside ${taskRecords}`, () => {
          moveEntrySync(taskRecords, to);
          moved.push(`tasks/${task}/.instrument (set aside)`);
        });
      }
    }
    for (const rebuilt of REBUILT_ENTRY_NAMES) {
      const entry = path.join(taskDir, rebuilt);
      if (entryExists(entry)) {
        step(split, `remove ${entry}`, () => {
          removeEntrySync(entry);
        });
      }
    }
    removeIfEmptySync(taskDir);
  }
  if (hasTasks) {
    removeIfEmptySync(tasksDir);
  }

  for (const entry of readEntries(recordDir, split)) {
    if (isRecordEntry(entry) || entry === PRIVATE_FOLDER_NAME) {
      continue;
    }
    const from = path.join(recordDir, entry);
    if (REBUILT_ENTRY_NAMES.has(entry)) {
      step(split, `remove ${from}`, () => {
        removeEntrySync(from);
        moved.push(`${entry} (removed)`);
      });
      continue;
    }
    step(split, `move ${from}`, () => {
      if (
        mergeEntrySync(from, path.join(workDir, entry), (left, taken) => {
          leave(split, left, taken);
        })
      ) {
        moved.push(entry);
      }
    });
  }

  if (moved.length > 0) {
    split.done.push(
      `${name}: ${moved.join(", ")}, with its work in ${workDir}`,
    );
  }
}

/**
 * Moves a chat's records (`chat.db` and the files beside it, then
 * `settings.json`) up out of its own `.instrument/`, a folder, to the top
 * of its record folder, and drops `agent-browser`'s old home there.
 */
function takeRecordsOut({
  moved,
  privateDir,
  recordDir,
  split,
}: {
  moved: string[];
  privateDir: string;
  recordDir: string;
  split: ChatRecordsSplit;
}) {
  let databaseMoved = true;
  for (const suffix of DB_FILE_SUFFIXES) {
    const file = `${CHAT_DB_FILE_NAME}${suffix}`;
    const from = path.join(privateDir, file);
    const to = path.join(recordDir, file);
    if (!entryExists(from)) {
      continue;
    }
    if (entryExists(to)) {
      leave(split, from, to);
      databaseMoved = false;
      continue;
    }
    databaseMoved =
      step(split, `move ${from}`, () => {
        moveEntrySync(from, to);
        moved.push(`.instrument/${file}`);
      }) && databaseMoved;
  }
  const settings = path.join(privateDir, SETTINGS_FILE_NAME);
  if (databaseMoved && entryExists(settings)) {
    const to = path.join(recordDir, SETTINGS_FILE_NAME);
    if (entryExists(to)) {
      leave(split, settings, to);
    } else {
      step(split, `move ${settings}`, () => {
        moveEntrySync(settings, to);
        moved.push(`.instrument/${SETTINGS_FILE_NAME}`);
      });
    }
  }
  const agentBrowserHome = path.join(privateDir, AGENT_BROWSER_HOME_DIR_NAME);
  if (entryExists(agentBrowserHome)) {
    step(split, `remove ${agentBrowserHome}`, () => {
      removeEntrySync(agentBrowserHome);
    });
  }
  removeIfEmptySync(privateDir);
  if (entryExists(privateDir)) {
    split.done.push(
      `left ${privateDir} holding ${readEntries(privateDir).join(", ")}`,
    );
  }
}

/**
 * Removes the copies of the app's own skills that an earlier build made in a
 * chat's or a task's folder (`skills/instrument/<name>/`, under `work/` in
 * older ones), each a folder holding a `SKILL.md`. Anything else there, a
 * skill the agent wrote under another name among it, stays to move with the
 * rest of the work.
 */
function dropAppSkillCopies({
  dir,
  label = "",
  moved,
  split,
}: {
  dir: string;
  /** What `moved` names `dir` by. */
  label?: string;
  moved: string[];
  split: ChatRecordsSplit;
}) {
  for (const copies of SKILL_COPY_DIRS) {
    if (!isFolderBelow(dir, ...copies)) {
      continue;
    }
    const skillsDir = path.join(dir, ...copies);
    for (const source of APP_SKILL_SOURCES) {
      if (!isFolderBelow(skillsDir, source)) {
        continue;
      }
      const sourceDir = path.join(skillsDir, source);
      // A copy that is a link is unlinked, leaving what it points to.
      for (const name of readEntries(sourceDir)) {
        const copy = path.join(sourceDir, name);
        if (!entryExists(path.join(copy, "SKILL.md"))) {
          continue;
        }
        step(split, `remove ${copy}`, () => {
          removeEntrySync(copy);
          moved.push(
            `${label}${[...copies, source, name].join("/")} (removed)`,
          );
        });
      }
      removeIfEmptySync(sourceDir);
    }
    // And the folders holding them, where nothing else was in them.
    for (let depth = copies.length; depth > 0; depth--) {
      removeIfEmptySync(path.join(dir, ...copies.slice(0, depth)));
    }
  }
}
