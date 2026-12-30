import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/** One call as the list stores it, with what a test leaves out as macOS leaves it. */
export interface StoredCall {
  answered?: boolean;
  /** When it started, as an ISO time. */
  at: string;
  name?: string;
  /** Stored as bytes, as older macOS does, rather than as text. */
  numberAsBytes?: boolean;
  number?: string;
  outgoing?: boolean;
  seconds?: number;
  service?: string;
}

/** The columns the reader uses, of the ones ZCALLRECORD has on macOS. */
const COLUMNS = {
  ZADDRESS: "VARCHAR",
  ZANSWERED: "INTEGER",
  ZDATE: "TIMESTAMP",
  ZDURATION: "FLOAT",
  ZNAME: "VARCHAR",
  ZORIGINATED: "INTEGER",
  ZSERVICE_PROVIDER: "VARCHAR",
};

const APPLE_EPOCH_MS = 978_307_200_000;

/**
 * Writes a call list as macOS keeps one, in `file`: a Core Data store in WAL
 * mode, without the columns `without` names. The database is answered open,
 * so its rows stay in the write-ahead log until the test closes it.
 */
export function writeCallHistory(
  file: string,
  calls: StoredCall[],
  { without = [] }: { without?: string[] } = {},
): DatabaseSync {
  mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  const columns = Object.entries(COLUMNS).filter(
    ([name]) => !without.includes(name),
  );
  database.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE ZCALLRECORD (Z_PK INTEGER PRIMARY KEY${columns
      .map(([name, type]) => `, ${name} ${type}`)
      .join("")});
  `);
  for (const call of calls) {
    const { number } = call;
    const values: Record<string, SQLInputValue> = {
      ZADDRESS:
        number === undefined
          ? null
          : call.numberAsBytes
            ? Buffer.from(number)
            : number,
      ZANSWERED: call.answered === true ? 1 : 0,
      ZDATE: (Date.parse(call.at) - APPLE_EPOCH_MS) / 1000,
      ZDURATION: call.seconds ?? 0,
      ZNAME: call.name ?? null,
      ZORIGINATED: call.outgoing === true ? 1 : 0,
      ZSERVICE_PROVIDER: call.service ?? "com.apple.Telephony",
    };
    const names = columns.map(([name]) => name);
    database
      .prepare(
        `INSERT INTO ZCALLRECORD (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      )
      .run(...names.map((name) => values[name] ?? null));
  }
  return database;
}
