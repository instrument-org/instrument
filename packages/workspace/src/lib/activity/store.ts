import fs from "node:fs";
import path from "node:path";
import { type DatabaseSync, type SQLInputValue } from "node:sqlite";
import { ulid } from "ulid";

import { ACTIVITY_KIND } from "../local-records/device-files";
import { recordsCopyOf } from "../local-records/held-copies";
import { type DevicesCopy } from "../local-records/records-copy";
import { runningPlace } from "../synced-store/held-stores";
import { getWorkspaceConfig } from "../workspace-config";
import { versionMatches, workspaceTables } from "../workspace-db";
import { tailHash } from "../records/record-writer";
import { type LinesRead, readLinesFrom } from "../workspace-files";
import { workspaceLayout } from "../workspace-layout";
import {
  ACTIVITY_FOLDER,
  activityFileOf,
  activityFiles,
  lineOf,
  monthEndOf,
  monthStartOf,
  rowOf,
} from "./log-file";
import {
  ACTIVITY_FACETS,
  type ActivityEntry,
  type ActivityFacet,
  type ActivityFilter,
  type ActivityRow,
  ActivityRowSchema,
  type ActivitySort,
} from "./schema";

/**
 * The activity log's index: every device's requests, as the files in the
 * local copy of the workspace's devices folder hold them (`log-file.ts`),
 * in the `activity` table of `workspace.db` on this computer, for the
 * Settings panel to filter, sort and count. The files are the record and
 * the table is rebuilt from them; `activity_files` keeps how far each file
 * has been read, so a look reads only what a file gained. A request this
 * device makes goes to its own file and into the table at once, and the
 * copy sends the file to the workspace.
 */
const ACTIVITY_VERSION = 6;

/**
 * Where the activity files are read and written: the local copy of the
 * running workspace's devices folder, or, with no copy (a script naming a
 * workspace of its own), the workspace's own.
 */
function activityFolders(): { copy?: DevicesCopy; devicesDir: string } {
  const copy = recordsCopyOf(runningPlace());
  return copy
    ? { copy, devicesDir: copy.localDir }
    : { devicesDir: workspaceLayout(getWorkspaceConfig().rootDir).devicesDir };
}

/** A file of this device's in the devices folder, as the copy names it. */
function ownActivityFile(file: string): string {
  return path.posix.join(
    getWorkspaceConfig().deviceId,
    ACTIVITY_FOLDER,
    path.basename(file),
  );
}

const COLUMNS = {
  cacheReadTokens: "cache_read_tokens",
  cacheWriteTokens: "cache_write_tokens",
  chatId: "chat_id",
  connectionName: "connection_name",
  connectionType: "connection_type",
  costUsd: "cost_usd",
  device: "device",
  durationMs: "duration_ms",
  error: "error",
  finishReason: "finish_reason",
  firstOutputMs: "first_output_ms",
  id: "id",
  imageQuality: "image_quality",
  inputTokens: "input_tokens",
  kind: "kind",
  modelRequested: "model_requested",
  modelServed: "model_served",
  outputTokens: "output_tokens",
  purpose: "purpose",
  reasoningTokens: "reasoning_tokens",
  responseId: "response_id",
  sessionId: "session_id",
  startedAt: "started_at",
  status: "status",
  surface: "surface",
  totalTokens: "total_tokens",
  trigger: "trigger",
} as const satisfies Record<keyof ActivityRow, string>;

const KEYS = Object.keys(COLUMNS) as (keyof ActivityRow)[]; // Object.keys widens to string[]

const INSERT_ROW = `INSERT OR IGNORE INTO activity (${KEYS.map((key) => COLUMNS[key]).join(", ")}) VALUES (${KEYS.map(() => "?").join(", ")})`;

const SELECT_ROW = Object.entries(COLUMNS)
  .map(([key, column]) => `${column} AS "${key}"`)
  .join(", ");

// The model a person filters and sorts by: the one that answered when the
// response said, otherwise the one asked for.
const MODEL = "COALESCE(model_served, model_requested)";
// A row's origin, as the filter writes it.
const ORIGIN =
  "CASE WHEN chat_id IS NOT NULL THEN 'chat:' || chat_id WHEN surface IS NOT NULL THEN 'surface:' || surface END";

const FACET_EXPRESSIONS: Record<ActivityFacet, string> = {
  // A connection by the name Providers shows it under, or its kind when it has none.
  connection: "COALESCE(connection_name, connection_type)",
  kind: "kind",
  model: MODEL,
  origin: ORIGIN,
  purpose: "purpose",
  status: "status",
};

const SORT_EXPRESSIONS: Record<ActivitySort["column"], string> = {
  durationMs: "duration_ms",
  kind: "kind",
  model: MODEL,
  purpose: "purpose",
  startedAt: "started_at",
  totalTokens: "total_tokens",
};

let reported = false;

/**
 * Makes the activity tables in a workspace's database where they are
 * missing, at first use.
 */
function makeActivityTable(database: DatabaseSync): void {
  database.exec("BEGIN");
  try {
    // The table is an index of the files, so one made by an earlier build
    // is dropped and read again from them.
    if (!versionMatches(database, "activity", ACTIVITY_VERSION)) {
      database.exec(
        "DROP TABLE IF EXISTS activity; DROP TABLE IF EXISTS activity_files;",
      );
    }
    database.exec(`
      CREATE TABLE IF NOT EXISTS activity (
        id TEXT PRIMARY KEY,
        started_at INTEGER NOT NULL,
        duration_ms INTEGER,
        status TEXT NOT NULL,
        error TEXT,
        finish_reason TEXT,
        kind TEXT NOT NULL,
        purpose TEXT NOT NULL,
        session_id TEXT,
        chat_id TEXT,
        surface TEXT,
        connection_type TEXT,
        connection_name TEXT,
        model_requested TEXT,
        model_served TEXT,
        response_id TEXT,
        input_tokens INTEGER,
        cache_read_tokens INTEGER,
        cache_write_tokens INTEGER,
        output_tokens INTEGER,
        reasoning_tokens INTEGER,
        total_tokens INTEGER,
        device TEXT,
        image_quality TEXT,
        cost_usd REAL,
        first_output_ms INTEGER,
        trigger TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS activity_files (
        path TEXT PRIMARY KEY,
        size INTEGER NOT NULL,
        mtime_ms REAL NOT NULL,
        read_to INTEGER NOT NULL,
        tail TEXT NOT NULL
      ) STRICT;
    `);
    database.exec(`
      CREATE INDEX IF NOT EXISTS activity_started ON activity (started_at, id);
      CREATE INDEX IF NOT EXISTS activity_kind ON activity (kind, started_at);
      CREATE INDEX IF NOT EXISTS activity_purpose ON activity (purpose, started_at);
      CREATE INDEX IF NOT EXISTS activity_connection ON activity (connection_type, started_at);
      CREATE INDEX IF NOT EXISTS activity_chat ON activity (chat_id, started_at);
    `);
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) {
      database.exec("ROLLBACK");
    }
    throw error;
  }
}

/**
 * The served workspace's database with its activity tables, or undefined
 * where there is nowhere to keep one (tests and scripts with no
 * `workspaceDbFile`) or it could not be opened, which leaves recording off.
 */
const openStore = workspaceTables((database) => {
  makeActivityTable(database);
  return database;
});

/**
 * Brings the table up to every device's files in the local copy: reads what
 * each file gained since it was last read, whole lines only, and adds the
 * rows it has not seen. A file that no longer begins with what was read of
 * it (shorter, or its last read bytes changed), which one writer appending
 * never does but a device clearing its own does, has its month's rows for
 * that device dropped and is read again from its start; a file gone from
 * the copy takes its rows with it. What the workspace folder has that the
 * copy lacks is taken in in the background, never waited for, and read by a
 * later look. Cheap when nothing changed: a stat per file.
 */
async function catchUpActivity(database: DatabaseSync): Promise<void> {
  const { copy, devicesDir } = activityFolders();
  // What the workspace folder has is taken in meanwhile, and read next time.
  void copy?.takeIn([ACTIVITY_KIND]);
  const known = new Map(
    database
      .prepare("SELECT path, size, mtime_ms, read_to, tail FROM activity_files")
      .all()
      .map((row) => [
        String(row.path),
        {
          mtimeMs: Number(row.mtime_ms),
          readTo: Number(row.read_to),
          size: Number(row.size),
          tail: String(row.tail),
        },
      ]),
  );
  const insert = database.prepare(INSERT_ROW);
  const remember = database.prepare(
    "INSERT INTO activity_files (path, size, mtime_ms, read_to, tail) VALUES (?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, read_to = excluded.read_to, tail = excluded.tail",
  );
  const forgetFile = database.prepare(
    "DELETE FROM activity_files WHERE path = ?",
  );
  const forgetMonth = database.prepare(
    "DELETE FROM activity WHERE device = ? AND started_at >= ? AND started_at < ?",
  );
  const dropMonth = (device: string, file: string) => {
    forgetMonth.run(device, monthStartOf(file), monthEndOf(file));
  };
  const files = activityFiles(devicesDir);
  const listed = new Set(files.map(({ file }) => file));
  for (const [file] of known) {
    if (!listed.has(file)) {
      dropMonth(path.basename(path.dirname(path.dirname(file))), file);
      forgetFile.run(file);
    }
  }
  for (const { device, file } of files) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    const seen = known.get(file);
    if (seen && seen.size === stat.size && seen.mtimeMs === stat.mtimeMs) {
      continue;
    }
    let read: LinesRead;
    let tail: string;
    let again = false;
    try {
      again =
        seen !== undefined &&
        (stat.size < seen.readTo ||
          (await tailBefore(file, seen.readTo)) !== seen.tail);
      read = await readLinesFrom(file, seen && !again ? seen.readTo : 0);
      tail = await tailBefore(file, read.end);
    } catch {
      continue;
    }
    database.exec("BEGIN");
    try {
      if (again) {
        dropMonth(device, file);
      }
      for (const line of read.lines) {
        const row = rowOf(line, device);
        if (row) {
          insert.run(...KEYS.map((key) => row[key]));
        }
      }
      remember.run(file, stat.size, stat.mtimeMs, read.end, tail);
      database.exec("COMMIT");
    } catch (error) {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
      report(error);
    }
  }
}

/** A hash of the last bytes of a file in the local copy before `end` (`tailHash`). */
async function tailBefore(file: string, end: number): Promise<string> {
  const handle = await fs.promises.open(file, "r");
  try {
    const start = Math.max(0, end - 4096);
    const bytes = Buffer.alloc(end - start);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
    return tailHash(bytes.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/** The catch-up running, which the next one waits for so no two read a file at once. */
let caughtUp: Promise<void> = Promise.resolve();

/** The index brought up to the files, ready to read. */
async function readable(): Promise<DatabaseSync | undefined> {
  const db = openStore();
  if (db) {
    const catchingUp = caughtUp.then(() => catchUpActivity(db));
    caughtUp = catchingUp.catch(() => undefined);
    await catchingUp;
  }
  return db;
}

function report(error: unknown) {
  if (reported) {
    return;
  }
  reported = true;
  getWorkspaceConfig().captureException(
    new Error("The activity log could not be written", { cause: error }),
  );
}

function totalOf(entry: ActivityEntry): null | number {
  if (entry.inputTokens == null && entry.outputTokens == null) {
    return null;
  }
  return (entry.inputTokens ?? 0) + (entry.outputTokens ?? 0);
}

/**
 * Records one request: a line in this device's file for the month, and a
 * row in the index. Never throws and never waits on the caller's behalf: a
 * record that cannot be written loses the row rather than slow or break the
 * request it describes.
 */
export function insertActivity(entry: ActivityEntry): void {
  const { deviceId, mayKeepHistory } = getWorkspaceConfig();
  if (mayKeepHistory?.() === false) {
    return;
  }
  const db = openStore();
  if (!db) {
    return;
  }
  const row: ActivityRow = {
    cacheReadTokens: entry.cacheReadTokens ?? null,
    cacheWriteTokens: entry.cacheWriteTokens ?? null,
    chatId: entry.chatId ?? null,
    connectionName: entry.connectionName ?? null,
    connectionType: entry.connectionType ?? null,
    costUsd: entry.costUsd ?? null,
    device: deviceId,
    durationMs: entry.durationMs == null ? null : Math.round(entry.durationMs),
    error: entry.error ?? null,
    finishReason: entry.finishReason ?? null,
    firstOutputMs:
      entry.firstOutputMs == null ? null : Math.round(entry.firstOutputMs),
    id: ulid(entry.startedAt),
    imageQuality: entry.imageQuality ?? null,
    inputTokens: entry.inputTokens ?? null,
    kind: entry.kind,
    modelRequested: entry.modelRequested ?? null,
    modelServed: entry.modelServed ?? null,
    outputTokens: entry.outputTokens ?? null,
    purpose: entry.purpose,
    reasoningTokens: entry.reasoningTokens ?? null,
    responseId: entry.responseId ?? null,
    sessionId: entry.sessionId ?? null,
    startedAt: Math.round(entry.startedAt),
    status: entry.status,
    surface: entry.surface ?? null,
    totalTokens: totalOf(entry),
    trigger: entry.trigger ?? null,
  };
  try {
    const { copy, devicesDir } = activityFolders();
    const file = activityFileOf(devicesDir, deviceId, row.startedAt);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // oxlint-disable-next-line studio/no-sync-content-read -- synchronous on purpose: an async append needs a queue and a flush the quit waits for, and the file is in the local copy, on this computer's own disk.
    fs.appendFileSync(file, lineOf(row));
    db.prepare(INSERT_ROW).run(...KEYS.map((key) => row[key]));
    copy?.wrote(ownActivityFile(file));
  } catch (error) {
    report(error);
  }
}

/**
 * Writes this device's file again with only the `kept` lines, or removes it
 * when none are, saying so to the local copy first with what it held, so
 * sending replaces the workspace's copy rather than taking the lines back.
 */
function rewriteOwn(file: string, before: string, kept: string[]): void {
  const { copy } = activityFolders();
  const name = ownActivityFile(file);
  copy?.rewriting(name, Buffer.from(before));
  if (kept.length === 0) {
    fs.rmSync(file, { force: true });
  } else {
    const temp = `${file}.clearing`;
    fs.writeFileSync(temp, kept.map((line) => `${line}\n`).join(""));
    fs.renameSync(temp, file);
  }
  copy?.wrote(name);
}

/** How long a clear waits for this device's files in the workspace folder to be taken in. */
const OWN_FILES_WAIT_MS = 10_000;

/**
 * Takes every file of this device's the workspace folder has into the local
 * copy, so a clear or removal sees each line this device wrote, a month
 * only the folder had included, and none comes back from it. Throws where
 * one could not be read in time, so nothing is cleared by half.
 */
async function takeInOwnFiles(): Promise<void> {
  const { copy } = activityFolders();
  if (copy && !(await copy.takeInOwn(ACTIVITY_KIND, OWN_FILES_WAIT_MS))) {
    throw new Error(
      "Couldn’t read this computer’s activity in the workspace folder. Try again in a moment.",
    );
  }
}

/** When a line says its request started, or nothing for one that will not parse. */
function startOf(line: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    const at =
      typeof parsed === "object" && parsed !== null && "at" in parsed
        ? Date.parse(String(parsed.at))
        : Number.NaN;
    return Number.isNaN(at) ? undefined : at;
  } catch {
    return undefined;
  }
}

/**
 * Removes the requests this device made at or after `since`, or all of
 * them without it, from its own files and from the index, so the list reads
 * without them. Another device's files are that device's alone to write and
 * are left as they are. A month wholly in that time goes; the month it
 * starts in is written again with its earlier lines. Answers how many went
 * from the index.
 */
export async function clearOwnActivity(
  since?: number,
): Promise<{ removed: number }> {
  await takeInOwnFiles();
  const { deviceId } = getWorkspaceConfig();
  const from = since ?? Number.NEGATIVE_INFINITY;
  const own = activityFiles(activityFolders().devicesDir).filter(
    ({ device, file }) => device === deviceId && monthEndOf(file) > from,
  );
  for (const { file } of own) {
    let text: string;
    try {
      // oxlint-disable-next-line studio/no-sync-content-read -- this device's own file in the local copy; synchronous so no request appended meanwhile is lost
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const kept = text
      .split("\n")
      .filter((line) => (startOf(line) ?? Number.POSITIVE_INFINITY) < from);
    rewriteOwn(file, text, kept);
  }
  const db = openStore();
  if (!db) {
    return { removed: 0 };
  }
  const forget = db.prepare("DELETE FROM activity_files WHERE path = ?");
  for (const { file } of own) {
    forget.run(file);
  }
  const removed = Number(
    db
      .prepare("DELETE FROM activity WHERE device = ? AND started_at >= ?")
      .run(deviceId, since ?? Number.MIN_SAFE_INTEGER).changes,
  );
  return { removed };
}

/** The id a line records its request under, or nothing for one that will not parse. */
function idOf(line: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    return typeof parsed === "object" &&
      parsed !== null &&
      "id" in parsed &&
      typeof parsed.id === "string"
      ? parsed.id
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Removes the requests named, those of them this device made, from its own
 * files and from the index, as `clearOwnActivity` removes a time's worth.
 * Answers how many went from the index.
 */
export async function removeOwnActivity(
  ids: readonly string[],
): Promise<{ removed: number }> {
  if (ids.length === 0) {
    return { removed: 0 };
  }
  await takeInOwnFiles();
  const { deviceId } = getWorkspaceConfig();
  const gone = new Set(ids);
  const own = activityFiles(activityFolders().devicesDir).filter(
    ({ device }) => device === deviceId,
  );
  const db = openStore();
  for (const { file } of own) {
    let text: string;
    try {
      // oxlint-disable-next-line studio/no-sync-content-read -- this device's own file in the local copy; synchronous so no request appended meanwhile is lost
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n").filter((line) => line.trim() !== "");
    const kept = lines.filter((line) => {
      const id = idOf(line);
      return id === undefined || !gone.has(id);
    });
    if (kept.length === lines.length) {
      continue;
    }
    rewriteOwn(file, text, kept);
    db?.prepare("DELETE FROM activity_files WHERE path = ?").run(file);
  }
  if (!db) {
    return { removed: 0 };
  }
  const forget = db.prepare("DELETE FROM activity WHERE device = ? AND id = ?");
  let removed = 0;
  for (const id of gone) {
    removed += Number(forget.run(deviceId, id).changes);
  }
  return { removed };
}

/** How many requests this device made at or after `since`, or ever without it. */
export async function countOwnActivity(since?: number): Promise<number> {
  const row = (await readable())
    ?.prepare(
      "SELECT count(*) AS count FROM activity WHERE device = ? AND started_at >= ?",
    )
    .get(getWorkspaceConfig().deviceId, since ?? Number.MIN_SAFE_INTEGER);
  return Number(row?.count ?? 0);
}

/** A WHERE clause and its parameters for the filters. */
function where(filter: ActivityFilter) {
  const clauses: string[] = [];
  const params: SQLInputValue[] = [];
  const anyOf = (expression: string, values: readonly string[] | undefined) => {
    if (!values || values.length === 0) {
      return;
    }
    clauses.push(`${expression} IN (${values.map(() => "?").join(", ")})`);
    params.push(...values);
  };
  for (const facet of ACTIVITY_FACETS) {
    anyOf(FACET_EXPRESSIONS[facet], filter[facet]);
  }
  if (filter.since !== undefined) {
    clauses.push("started_at >= ?");
    params.push(filter.since);
  }
  if (filter.until !== undefined) {
    clauses.push("started_at < ?");
    params.push(filter.until);
  }
  return {
    params,
    sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
  };
}

/** One page of rows under the filters, in the order asked for. */
export async function listActivity({
  filter,
  limit,
  offset,
  sort,
}: {
  filter: ActivityFilter;
  limit: number;
  offset: number;
  sort: ActivitySort;
}): Promise<ActivityRow[]> {
  const db = await readable();
  if (!db) {
    return [];
  }
  const { params, sql } = where(filter);
  const direction = sort.direction === "asc" ? "ASC" : "DESC";
  // Rows with nothing to sort by go last either way, and the id breaks ties
  // so a page boundary never repeats or skips a row.
  const rows = db
    .prepare(
      `SELECT ${SELECT_ROW} FROM activity ${sql} ORDER BY ${SORT_EXPRESSIONS[sort.column]} IS NULL, ${SORT_EXPRESSIONS[sort.column]} ${direction}, id ${direction} LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset);
  return rows.map((row) => ActivityRowSchema.parse(row));
}

/** One request by its id. */
export async function getActivity(
  id: string,
): Promise<ActivityRow | undefined> {
  const row = (await readable())
    ?.prepare(`SELECT ${SELECT_ROW} FROM activity WHERE id = ?`)
    .get(id);
  return row ? ActivityRowSchema.parse(row) : undefined;
}

const CSV_COLUMNS: [
  header: string,
  read: (row: ActivityRow) => null | number | string,
][] = [
  ["Started", (row) => new Date(row.startedAt).toISOString()],
  ["Duration (ms)", (row) => row.durationMs],
  ["Result", (row) => row.status],
  ["Type", (row) => row.kind],
  ["For", (row) => row.purpose],
  ["Chat", (row) => row.chatId],
  ["Session", (row) => row.sessionId],
  ["Surface", (row) => row.surface],
  ["Device", (row) => row.device],
  ["Connection", (row) => row.connectionName ?? row.connectionType],
  ["Model asked for", (row) => row.modelRequested],
  ["Model answered", (row) => row.modelServed],
  ["Image quality", (row) => row.imageQuality],
  ["Input tokens", (row) => row.inputTokens],
  ["Cache read tokens", (row) => row.cacheReadTokens],
  ["Cache write tokens", (row) => row.cacheWriteTokens],
  ["Output tokens", (row) => row.outputTokens],
  ["Reasoning tokens", (row) => row.reasoningTokens],
  ["Total tokens", (row) => row.totalTokens],
  ["Finish reason", (row) => row.finishReason],
  ["Error", (row) => row.error],
  ["Request ID", (row) => row.id],
  ["Response ID", (row) => row.responseId],
];

function csvCell(value: null | number | string): string {
  if (value === null) {
    return "";
  }
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Every row under the filters as CSV, newest first, with a header line. */
export async function activityCsv(filter: ActivityFilter): Promise<string> {
  const lines = [CSV_COLUMNS.map(([header]) => csvCell(header)).join(",")];
  const db = await readable();
  if (db) {
    const { params, sql } = where(filter);
    for (const row of db
      .prepare(
        `SELECT ${SELECT_ROW} FROM activity ${sql} ORDER BY started_at DESC, id DESC`,
      )
      .iterate(...params)) {
      const parsed = ActivityRowSchema.parse(row);
      lines.push(
        CSV_COLUMNS.map(([, read]) => csvCell(read(parsed))).join(","),
      );
    }
  }
  return `${lines.join("\n")}\n`;
}
