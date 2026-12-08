import { getWorkspaceConfig } from "../workspace-config";
import { versionMatches, workspaceTables } from "../workspace-db";

/**
 * How far each of this device's files was sent to the workspace folder, kept
 * in `workspace.db` on this computer by the file's path in the devices
 * folder (`<device>/bookmarks.jsonl`): how many bytes the folder's copy was
 * last left holding, and a hash of the last of them (`tailHash`).
 *
 * Only sending (`records-copy.ts`) writes a row, once the bytes are on disk
 * in the folder, so a row may lag the folder (a crash after a send) but
 * never runs ahead of it, and sending recognizes a folder copy that grew
 * past its row. Where there is no row, or no database, sending compares the
 * two copies whole.
 */
export interface SentPosition {
  size: number;
  tail: string;
}

export interface SentPositions {
  delete(file: string): void;
  get(file: string): SentPosition | undefined;
  set(file: string, position: SentPosition): void;
}

/** Positions kept in memory only, for a copy with no database (tests, scripts). */
export function positionsInMemory(
  kept = new Map<string, SentPosition>(),
): SentPositions {
  return {
    delete: (file) => kept.delete(file),
    get: (file) => kept.get(file),
    set: (file, position) => kept.set(file, position),
  };
}

/** The shape of the table. A change drops the rows, which costs one whole comparison per file. */
const VERSION = 1;

const tables = workspaceTables((database) => {
  database.exec("BEGIN");
  try {
    if (!versionMatches(database, "sent-positions", VERSION)) {
      database.exec("DROP TABLE IF EXISTS sent_positions");
    }
    database.exec(
      "CREATE TABLE IF NOT EXISTS sent_positions (file TEXT PRIMARY KEY, size INTEGER NOT NULL, tail TEXT NOT NULL) STRICT",
    );
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) {
      database.exec("ROLLBACK");
    }
    throw error;
  }
  return {
    delete: database.prepare("DELETE FROM sent_positions WHERE file = ?"),
    read: database.prepare(
      "SELECT size, tail FROM sent_positions WHERE file = ?",
    ),
    write: database.prepare(
      "INSERT INTO sent_positions (file, size, tail) VALUES (?, ?, ?) ON CONFLICT (file) DO UPDATE SET size = excluded.size, tail = excluded.tail",
    ),
  };
});

/**
 * The served workspace's positions in `workspace.db`, or in memory where it
 * has none. A read or write that fails is reported once and reads as no
 * row, which costs a whole comparison and loses nothing.
 */
export function workspacePositions(): SentPositions {
  const fallback = positionsInMemory();
  let reported = false;
  const guarded = <T>(operation: () => T): T | undefined => {
    try {
      return operation();
    } catch (error) {
      if (!reported) {
        reported = true;
        getWorkspaceConfig().captureException(
          new Error("Sent positions could not be read or kept", {
            cause: error,
          }),
        );
      }
      return undefined;
    }
  };
  return {
    delete: (file) => {
      const table = tables();
      if (!table) {
        fallback.delete(file);
        return;
      }
      guarded(() => table.delete.run(file));
    },
    get: (file) => {
      const table = tables();
      if (!table) {
        return fallback.get(file);
      }
      const row = guarded(() => table.read.get(file));
      if (typeof row?.size !== "number" || typeof row.tail !== "string") {
        return undefined;
      }
      return { size: row.size, tail: row.tail };
    },
    set: (file, position) => {
      const table = tables();
      if (!table) {
        fallback.set(file, position);
        return;
      }
      guarded(() => table.write.run(file, position.size, position.tail));
    },
  };
}
