import { statSync } from "node:fs";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";

import { ToolRefusal } from "./tool";

/**
 * SQLite's codes for a database it reached but couldn't read: busy, locked,
 * damaged, or not a database. Anything else opening it, `SQLITE_CANTOPEN`
 * above all, is macOS keeping Instrument out.
 */
const UNREADABLE_DATABASE: ReadonlySet<number> = new Set([5, 6, 11, 26]);

/** The path with a leading `~` made the home folder. */
export function expandHome(file: string): string {
  return file.startsWith("~/") ? `${os.homedir()}${file.slice(1)}` : file;
}

/**
 * A database one of the Mac's own apps keeps in a folder macOS protects,
 * open read-only. Read-only still reads what the write-ahead log holds, so
 * what the app just saved is there. Throws `refused` where macOS keeps
 * Instrument out, and says `missing` where there is no such file.
 */
export function openProtectedDatabase(
  file: string,
  {
    app,
    missing,
    name,
    refused,
    table,
  }: {
    /** The app that keeps it. */
    app: string;
    missing: string;
    /** What it is, to open a sentence: "Messages' history". */
    name: string;
    refused: () => Error;
    /** A table it always has, read to find out whether macOS allows it. */
    table: string;
  },
): DatabaseSync {
  const path = expandHome(file);
  try {
    statSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new ToolRefusal(missing);
    }
    throw refused();
  }
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(path, { readOnly: true });
    // A read of the schema is what fails when macOS refuses the file.
    database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get();
    return database;
  } catch (error) {
    database?.close();
    if (
      error instanceof Error &&
      "errcode" in error &&
      UNREADABLE_DATABASE.has(Number(error.errcode) & 0xff)
    ) {
      const why = "errstr" in error ? String(error.errstr) : error.message;
      throw new ToolRefusal(
        `${name} could not be read just now (${why}), though Instrument is let in. Try again in a moment; if it keeps failing, quitting and reopening ${app} usually clears it.`,
      );
    }
    throw refused();
  }
}

/** The columns a table has here, none where there is no such table: Apple documents none of them and adds and drops some between versions. */
export function tableColumns(
  database: DatabaseSync,
  table: string,
): Set<string> {
  return new Set(
    database
      .prepare("SELECT name FROM pragma_table_info(?)")
      .all(table)
      .map((row) => String(row.name)),
  );
}
