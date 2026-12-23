import { type DatabaseSync } from "node:sqlite";

import { getWorkspaceConfig } from "../workspace-config";
import * as reporter from "../reporter";
import {
  openWorkspaceDb,
  versionMatches,
  workspaceTables,
} from "../workspace-db";
import { realSetTimeout } from "./real-timers";

/**
 * What the local copy (`records-copy.ts`) keeps about the workspace folder,
 * in `workspace.db` on this computer, by a file's path in the copied folder
 * (`<device>/bookmarks.jsonl` in the devices folder; a chat's files under
 * `chats/`, `chats/<id>/settings.<device>.jsonl`). Only the copier writes
 * them, from its own process, which opens the database itself.
 *
 * **Sent positions**, for this device's files: how many bytes the folder's
 * copy was last left holding, and a hash of the last of them (`tailHash`).
 * Only sending writes a row, once the bytes are on disk in the folder, so a
 * row may lag the folder (a crash after a send) but never runs ahead of it,
 * and sending recognizes a folder copy that grew past its row. Where there
 * is no row, or no database, sending compares the two copies whole.
 *
 * **Files taken in**, for every other file: the folder copy's size and
 * modification time when it was last taken in, so a launch reads again
 * only what changed since, and downloads nothing the service evicted that
 * the local copy already has.
 */
export interface SentPosition {
  size: number;
  tail: string;
}

/** A folder file as it was when last taken in. */
export interface TakenInFile {
  mtimeMs: number;
  size: number;
}

/** Rows by a file's path in the copied folder. */
interface FileRows<T> {
  delete(file: string): void;
  /** Drops every row of a file whose path begins with `prefix`. */
  deleteUnder(prefix: string): void;
  get(file: string): T | undefined;
  /** Whether some file whose path begins with `prefix` has a row. */
  hasUnder(prefix: string): boolean;
  set(file: string, row: T): void;
}

export type SentPositions = FileRows<SentPosition>;
export type TakenInFiles = FileRows<TakenInFile>;

/** Rows kept in memory only, for a copy with no database (tests, scripts). */
export function rowsInMemory<T>(kept = new Map<string, T>()): FileRows<T> {
  return {
    delete: (file) => kept.delete(file),
    deleteUnder: (prefix) => {
      for (const file of kept.keys()) {
        if (file.startsWith(prefix)) {
          kept.delete(file);
        }
      }
    },
    get: (file) => kept.get(file),
    hasUnder: (prefix) =>
      [...kept.keys()].some((file) => file.startsWith(prefix)),
    set: (file, row) => kept.set(file, row),
  };
}

/** The rows of a copy of another folder, kept beside the devices folder's under a prefix of their own. */
export function rowsUnder<T>(rows: FileRows<T>, prefix: string): FileRows<T> {
  return {
    delete: (file) => rows.delete(prefix + file),
    deleteUnder: (under) => rows.deleteUnder(prefix + under),
    get: (file) => rows.get(prefix + file),
    hasUnder: (under) => rows.hasUnder(prefix + under),
    set: (file, row) => rows.set(prefix + file, row),
  };
}

/** The shape of the tables. A change drops the rows, which costs one whole comparison and one read per file. */
const VERSION = 2;

/** The upper end of a range of paths that begin with `prefix`: past every one of them. */
function pastPrefix(prefix: string): string {
  const last = prefix.charCodeAt(prefix.length - 1);
  return prefix.slice(0, -1) + String.fromCharCode(last + 1);
}

function setUpTables(database: DatabaseSync) {
  database.exec("BEGIN");
  try {
    if (!versionMatches(database, "sent-positions", VERSION)) {
      database.exec(
        "DROP TABLE IF EXISTS sent_positions; DROP TABLE IF EXISTS taken_in;",
      );
    }
    database.exec(
      "CREATE TABLE IF NOT EXISTS sent_positions (file TEXT PRIMARY KEY, size INTEGER NOT NULL, tail TEXT NOT NULL) STRICT",
    );
    database.exec(
      "CREATE TABLE IF NOT EXISTS taken_in (file TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ms REAL NOT NULL) STRICT",
    );
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) {
      database.exec("ROLLBACK");
    }
    throw error;
  }
  return {
    sent: {
      delete: database.prepare("DELETE FROM sent_positions WHERE file = ?"),
      deleteRange: database.prepare(
        "DELETE FROM sent_positions WHERE file >= ? AND file < ?",
      ),
      anyInRange: database.prepare(
        "SELECT 1 FROM sent_positions WHERE file >= ? AND file < ? LIMIT 1",
      ),
      read: database.prepare(
        "SELECT size, tail FROM sent_positions WHERE file = ?",
      ),
      write: database.prepare(
        "INSERT INTO sent_positions (file, size, tail) VALUES (?, ?, ?) ON CONFLICT (file) DO UPDATE SET size = excluded.size, tail = excluded.tail",
      ),
    },
    takenIn: {
      delete: database.prepare("DELETE FROM taken_in WHERE file = ?"),
      deleteRange: database.prepare(
        "DELETE FROM taken_in WHERE file >= ? AND file < ?",
      ),
      anyInRange: database.prepare(
        "SELECT 1 FROM taken_in WHERE file >= ? AND file < ? LIMIT 1",
      ),
      read: database.prepare(
        "SELECT size, mtime_ms FROM taken_in WHERE file = ?",
      ),
      write: database.prepare(
        "INSERT INTO taken_in (file, size, mtime_ms) VALUES (?, ?, ?) ON CONFLICT (file) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms",
      ),
    },
  };
}

type Tables = ReturnType<typeof setUpTables>;

const tables = workspaceTables(setUpTables);

/**
 * Rows of one of the tables, through `table`, or in memory where it has
 * none. A read or write that fails is reported once and reads as no row,
 * which costs a whole comparison or a read again and loses nothing.
 */
function rowsOf<T>(
  table: () => Tables["sent"] | Tables["takenIn"] | undefined,
  report: (error: Error) => void,
  toRow: (row: Record<string, unknown>) => T | undefined,
  toValues: (row: T) => (number | string)[],
): FileRows<T> {
  const fallback = rowsInMemory<T>();
  let reported = false;
  const guarded = <R>(operation: () => R): R | undefined => {
    try {
      return operation();
    } catch (error) {
      if (!reported) {
        reported = true;
        report(
          new Error("The local copy's rows could not be read or kept", {
            cause: error,
          }),
        );
      }
      return undefined;
    }
  };
  return {
    delete: (file) => {
      const rows = table();
      if (!rows) {
        fallback.delete(file);
        return;
      }
      guarded(() => rows.delete.run(file));
    },
    deleteUnder: (prefix) => {
      const rows = table();
      if (!rows) {
        fallback.deleteUnder(prefix);
        return;
      }
      guarded(() => rows.deleteRange.run(prefix, pastPrefix(prefix)));
    },
    get: (file) => {
      const rows = table();
      if (!rows) {
        return fallback.get(file);
      }
      const row = guarded(() => rows.read.get(file));
      return row ? toRow(row) : undefined;
    },
    hasUnder: (prefix) => {
      const rows = table();
      if (!rows) {
        return fallback.hasUnder(prefix);
      }
      return (
        guarded(() => rows.anyInRange.get(prefix, pastPrefix(prefix))) !==
        undefined
      );
    },
    set: (file, row) => {
      const rows = table();
      if (!rows) {
        fallback.set(file, row);
        return;
      }
      guarded(() => rows.write.run(file, ...toValues(row)));
    },
  };
}

const POSITION = {
  toRow: (row: Record<string, unknown>): SentPosition | undefined =>
    typeof row.size === "number" && typeof row.tail === "string"
      ? { size: row.size, tail: row.tail }
      : undefined,
  toValues: (row: SentPosition) => [row.size, row.tail],
};

const TAKEN_IN = {
  toRow: (row: Record<string, unknown>): TakenInFile | undefined =>
    typeof row.size === "number" && typeof row.mtime_ms === "number"
      ? { mtimeMs: row.mtime_ms, size: row.size }
      : undefined,
  toValues: (row: TakenInFile) => [row.size, row.mtimeMs],
};

/**
 * The rows of the served workspace's `workspace.db`, as it was when they
 * were asked for, or in memory where it has none or another workspace is
 * served since: for a copy in the process the workspace runs in (tests,
 * scripts).
 */
function servedTable(which: "sent" | "takenIn") {
  const dbFile = getWorkspaceConfig().workspaceDbFile;
  return () =>
    getWorkspaceConfig().workspaceDbFile === dbFile
      ? tables()?.[which]
      : undefined;
}

const reportToWorkspace = (error: Error) => {
  reporter.report(error);
};

/** The served workspace's sent positions. */
export function workspacePositions(): SentPositions {
  return rowsOf(
    servedTable("sent"),
    reportToWorkspace,
    POSITION.toRow,
    POSITION.toValues,
  );
}

/** The served workspace's files taken in. */
export function workspaceTakenIn(): TakenInFiles {
  return rowsOf(
    servedTable("takenIn"),
    reportToWorkspace,
    TAKEN_IN.toRow,
    TAKEN_IN.toValues,
  );
}

/** How long the copier waits before trying its tables again, one after another, the last repeated. */
const TABLES_RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

/**
 * The rows of a `workspace.db` the copier opens itself, in its own
 * process. Opening it and making the tables are tried again, waiting
 * longer each time, until they work (another process may hold the file a
 * while at launch); `ready` answers then, and the copier does nothing that
 * reads a row before it, since rows read from memory meanwhile would say
 * nothing was ever sent or taken in.
 */
export function rowsInDatabase(
  open: () => DatabaseSync,
  report: (error: Error) => void,
  retryMs: readonly number[] = TABLES_RETRY_MS,
): {
  close(): void;
  positions: SentPositions;
  ready: Promise<void>;
  takenIn: TakenInFiles;
} {
  let made: Tables | undefined;
  let database: DatabaseSync | undefined;
  let closed = false;
  const ready = (async () => {
    for (let attempt = 0; !closed; attempt++) {
      try {
        database ??= open();
        made = setUpTables(database);
        return;
      } catch (error) {
        if (attempt === 0) {
          report(
            new Error("The local copy's tables could not be made yet", {
              cause: error,
            }),
          );
        }
      }
      await new Promise((resolve) => {
        realSetTimeout(
          resolve,
          retryMs[Math.min(attempt, retryMs.length - 1)] ?? 1000,
        );
      });
    }
  })();
  return {
    close: () => {
      closed = true;
      made = undefined;
      database?.close();
    },
    positions: rowsOf(
      () => made?.sent,
      report,
      POSITION.toRow,
      POSITION.toValues,
    ),
    ready,
    takenIn: rowsOf(
      () => made?.takenIn,
      report,
      TAKEN_IN.toRow,
      TAKEN_IN.toValues,
    ),
  };
}

/**
 * Opens `workspace.db` in the copier's process. One SQLite cannot read is
 * left where it is, failing the open, which `rowsInDatabase` tries again:
 * only main moves it aside and makes it again, and the copier doing the
 * same could move aside the file main has just made.
 */
export function openCopierDatabase(file: string): DatabaseSync {
  return openWorkspaceDb(file, { moveAside: false }).database;
}
