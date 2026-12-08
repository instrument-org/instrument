import { getWorkspaceConfig } from "../workspace-config";
import { versionMatches, workspaceTables } from "../workspace-db";

/**
 * What the local copy (`records-copy.ts`) keeps about the workspace folder,
 * in `workspace.db` on this computer, by a file's path in the devices
 * folder (`<device>/bookmarks.jsonl`).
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

/** Rows by a file's path in the devices folder. */
interface FileRows<T> {
  delete(file: string): void;
  get(file: string): T | undefined;
  set(file: string, row: T): void;
}

export type SentPositions = FileRows<SentPosition>;
export type TakenInFiles = FileRows<TakenInFile>;

/** Rows kept in memory only, for a copy with no database (tests, scripts). */
export function rowsInMemory<T>(kept = new Map<string, T>()): FileRows<T> {
  return {
    delete: (file) => kept.delete(file),
    get: (file) => kept.get(file),
    set: (file, row) => kept.set(file, row),
  };
}

/** The shape of the tables. A change drops the rows, which costs one whole comparison and one read per file. */
const VERSION = 2;

const tables = workspaceTables((database) => {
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
      read: database.prepare(
        "SELECT size, tail FROM sent_positions WHERE file = ?",
      ),
      write: database.prepare(
        "INSERT INTO sent_positions (file, size, tail) VALUES (?, ?, ?) ON CONFLICT (file) DO UPDATE SET size = excluded.size, tail = excluded.tail",
      ),
    },
    takenIn: {
      delete: database.prepare("DELETE FROM taken_in WHERE file = ?"),
      read: database.prepare(
        "SELECT size, mtime_ms FROM taken_in WHERE file = ?",
      ),
      write: database.prepare(
        "INSERT INTO taken_in (file, size, mtime_ms) VALUES (?, ?, ?) ON CONFLICT (file) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms",
      ),
    },
  };
});

/**
 * Rows of the served workspace's `workspace.db`, as it was when they were
 * asked for, or in memory where it has none or another workspace is served
 * since. A read or write that fails is reported once and reads as no row,
 * which costs a whole comparison or a read again and loses nothing.
 */
function workspaceRows<T>(
  which: "sent" | "takenIn",
  toRow: (row: Record<string, unknown>) => T | undefined,
  toValues: (row: T) => (number | string)[],
): FileRows<T> {
  const fallback = rowsInMemory<T>();
  const dbFile = getWorkspaceConfig().workspaceDbFile;
  let reported = false;
  const table = () =>
    getWorkspaceConfig().workspaceDbFile === dbFile
      ? tables()?.[which]
      : undefined;
  const guarded = <R>(operation: () => R): R | undefined => {
    try {
      return operation();
    } catch (error) {
      if (!reported) {
        reported = true;
        getWorkspaceConfig().captureException(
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
    get: (file) => {
      const rows = table();
      if (!rows) {
        return fallback.get(file);
      }
      const row = guarded(() => rows.read.get(file));
      return row ? toRow(row) : undefined;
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

/** The served workspace's sent positions. */
export function workspacePositions(): SentPositions {
  return workspaceRows(
    "sent",
    (row) =>
      typeof row.size === "number" && typeof row.tail === "string"
        ? { size: row.size, tail: row.tail }
        : undefined,
    (row) => [row.size, row.tail],
  );
}

/** The served workspace's files taken in. */
export function workspaceTakenIn(): TakenInFiles {
  return workspaceRows(
    "takenIn",
    (row) =>
      typeof row.size === "number" && typeof row.mtime_ms === "number"
        ? { mtimeMs: row.mtime_ms, size: row.size }
        : undefined,
    (row) => [row.size, row.mtimeMs],
  );
}
