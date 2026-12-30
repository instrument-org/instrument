import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import fs from "node:fs";
import path from "node:path";
import { type StatementSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import superjson from "superjson";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { cacheByChatGeneration } from "./chat-generation";
import {
  type KeptDeletions,
  recordsDir,
  sessionOfChat,
} from "./record-folders";
import { writingChatRecords } from "./records/chat-records";
import { parseRecordFileName } from "./records/file-names";
import { captureOrWarn, versionMatches, workspaceTables } from "./workspace-db";

/**
 * The shape of what the index holds. Any change to a table, or to the value a
 * row carries, bumps this, including a change to how a value is derived: a
 * release that leaves it alone reads the rows an earlier one wrote. An index
 * built under another version is thrown away and rebuilt from the records as it
 * is read: the index is derived, so it is never migrated. Its tables are in `workspace.db`, beside tables it never touches.
 */
const INDEX_VERSION = 47;

/**
 * What the index keeps, one row per session: each a value derived from that
 * session in its chat's store, and the stamp of the store it was derived from.
 */
export type IndexTable =
  | "app_uses"
  | "chat_digests"
  | "chat_histories"
  | "chat_projects"
  | "task_hosts"
  | "task_statuses"
  | "told_environments";

/**
 * Whether each chat is deleted, by its session: what `loadChatIndex` reads
 * before anything lists, so not derived through `indexedByRecords`, which
 * reads a listed chat's records by its id.
 */
const DELETIONS_TABLE = "chat_deletions";

const TABLES = [
  "app_uses",
  "chat_digests",
  "chat_histories",
  "chat_projects",
  "task_hosts",
  "task_statuses",
  "told_environments",
  DELETIONS_TABLE,
] as const satisfies (IndexTable | typeof DELETIONS_TABLE)[];

/**
 * What was said in each chat, a row per message with words, and the
 * full-text index over it (`chat_messages_words`), which the triggers keep in
 * step. Filled as a chat's digest is derived, so the two share a version.
 * A message that goes leaves none of its words in the index (`secure-delete`),
 * which otherwise has them until its segments are next merged.
 */
const MESSAGES_TABLE = "chat_messages";
const MESSAGES_SETUP = `
  CREATE TABLE IF NOT EXISTS ${MESSAGES_TABLE} (row INTEGER PRIMARY KEY, chat TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL, UNIQUE (chat, message)) STRICT;
  CREATE VIRTUAL TABLE IF NOT EXISTS ${MESSAGES_TABLE}_words USING fts5(text, content='${MESSAGES_TABLE}', content_rowid='row');
  CREATE TRIGGER IF NOT EXISTS ${MESSAGES_TABLE}_added AFTER INSERT ON ${MESSAGES_TABLE} BEGIN
    INSERT INTO ${MESSAGES_TABLE}_words (rowid, text) VALUES (new.row, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS ${MESSAGES_TABLE}_removed AFTER DELETE ON ${MESSAGES_TABLE} BEGIN
    INSERT INTO ${MESSAGES_TABLE}_words (${MESSAGES_TABLE}_words, rowid, text) VALUES ('delete', old.row, old.text);
  END;
`;

/** Tables an index of an earlier version kept, dropped with the rest of it. */
const RETIRED_TABLES = ["task_standings"];

/**
 * A derived value, and whether it may be kept. A value read around a failure
 * (a store that would not open, a record that would not parse) is still the
 * best answer for now, but keeping it would go on serving the failure until
 * something next writes the store, which for an idle chat may be never.
 */
export interface Derived<Value> {
  keep: boolean;
  value: Value;
}

/** A value read in full, which the index may keep. */
export function kept<Value>(value: Value): Derived<Value> {
  return { keep: true, value };
}

/** A value read around a failure, which is answered once and kept nowhere. */
export function unkept<Value>(value: Value): Derived<Value> {
  return { keep: false, value };
}

/**
 * A value derived from one session in a chat's store, kept until it changes:
 * in memory by that session's write count, which every write to it in this
 * process moves and a write to another session does not, and across launches
 * in the index, by how much of each of the chat's files it was read from.
 * Only a value whose session has moved is computed again, and one the
 * computation marks `unkept` is kept in neither place.
 *
 * A row's stamp says what its value was read from, never merely what the
 * files held around the time: for a chat held in memory, how far its fold has
 * read each file; for one that is not, each file's size, which is how far a
 * fold of it reads. A value is kept only when that stamp is the same before
 * and after it is computed, so nothing landed or folded in meanwhile, and
 * no row is read or kept while the chat has writes not yet in its files,
 * since a read then answers from those writes.
 *
 * Where a read gives `isSettled`, a value of a chat that is not yet settled
 * is kept in memory alone, and goes in the index with the first read after the chat
 * settles. A process that ends before then leaves no row, so the next launch
 * opens the chat's records, which is what settles a turn left in flight.
 *
 * The index only ever speeds a read up: a row it cannot read or write is
 * derived as though it were absent.
 */
export function indexedByRecords<Value>(table: IndexTable) {
  /** The stamp of each value held in memory that has yet to go in the index. */
  const unsaved = new WeakMap<Derived<Value>, string>();
  const memory = cacheByChatGeneration<Derived<Value>>(
    (derived) => derived.keep,
  );
  const read =
    (
      chatId: ChatId,
      key: StoreId.Session,
      compute: () => Promise<Derived<Value>>,
    ) =>
    async (): Promise<Derived<Value>> => {
      const before = await stampOf(chatId);
      if (before === WRITING) {
        return compute();
      }
      // Checked again, since a write may have started while the files were read.
      if (before !== undefined && stampHeld(chatId) !== WRITING) {
        const row = guarded(() => indexTables()?.read.get(table)?.get(key));
        if (row?.stamp === before && typeof row.value === "string") {
          const value = row.value;
          const parsed = guarded(() => ({
            value: superjson.parse<Value>(value),
          }));
          if (parsed) {
            return kept(parsed.value);
          }
        }
      }
      const derived = await compute();
      const after = await stampOf(chatId);
      if (derived.keep && typeof after === "string" && after === before) {
        unsaved.set(derived, after);
      }
      return derived;
    };
  return async (
    chatId: ChatId,
    sessionId: StoreId.Session,
    compute: () => Promise<Derived<Value>>,
    { isSettled = () => true }: { isSettled?: () => boolean } = {},
  ): Promise<Value> => {
    const derived = await memory(
      chatId,
      sessionId,
      read(chatId, sessionId, compute),
    );
    const stamp = unsaved.get(derived);
    if (stamp !== undefined && isSettled()) {
      unsaved.delete(derived);
      guarded(() =>
        indexTables()
          ?.write.get(table)
          ?.run(sessionId, stamp, superjson.stringify(derived.value)),
      );
    }
    return derived.value;
  };
}

/** The version an index must carry to be read: the shape of what it holds. */
function expectedVersion(): string {
  return String(INDEX_VERSION);
}

/**
 * The index's tables in `workspace.db`, made on first use, and emptied when
 * they were made by another version. Where there is no database, or the
 * tables cannot be made, every read derives from the stores as it would
 * without an index.
 */
const indexTables = workspaceTables((database) => {
  database.exec("BEGIN");
  try {
    const isMade = versionMatches(
      database,
      "workspace-index",
      expectedVersion(),
    );
    if (!isMade) {
      for (const table of [...TABLES, ...RETIRED_TABLES]) {
        database.exec(`DROP TABLE IF EXISTS ${table}`);
      }
      database.exec(
        `DROP TABLE IF EXISTS ${MESSAGES_TABLE}_words; DROP TABLE IF EXISTS ${MESSAGES_TABLE};`,
      );
    }
    for (const table of TABLES) {
      database.exec(
        `CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, stamp TEXT NOT NULL, value TEXT NOT NULL) STRICT`,
      );
    }
    database.exec(MESSAGES_SETUP);
    if (!isMade) {
      database.exec(
        `INSERT INTO ${MESSAGES_TABLE}_words (${MESSAGES_TABLE}_words, rank) VALUES ('secure-delete', 1)`,
      );
    }
    database.exec("COMMIT");
  } catch (error) {
    if (database.isTransaction) {
      database.exec("ROLLBACK");
    }
    throw error;
  }
  return {
    database,
    /**
     * Each message's Markdown as its row was last written from, for the
     * chats indexed last, the least recent first. A chat not here has its
     * rows read back to compare.
     */
    indexedMarkdown: new Map<ChatId, ReadonlyMap<string, string>>(),
    forget: TABLES.map((table) =>
      database.prepare(`DELETE FROM ${table} WHERE id = ?`),
    ),
    read: new Map<string, StatementSync>(
      TABLES.map((table) => [
        table,
        database.prepare(`SELECT stamp, value FROM ${table} WHERE id = ?`),
      ]),
    ),
    write: new Map<string, StatementSync>(
      TABLES.map((table) => [
        table,
        database.prepare(
          `INSERT INTO ${table} (id, stamp, value) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET stamp = excluded.stamp, value = excluded.value`,
        ),
      ]),
    ),
  };
});

/**
 * Which chats are deleted as the index keeps it, in the workspace database
 * at `file`, for `loadChatIndex` as the app starts, before the workspace's
 * places are installed.
 */
export function keptDeletions(file: string): KeptDeletions {
  return {
    keep: (judged) => {
      guarded(() => {
        const tables = judged.length > 0 ? indexTables(file) : undefined;
        if (!tables) {
          return;
        }
        const { database, write } = tables;
        // One transaction, for a first launch that keeps every chat's.
        database.exec("BEGIN");
        try {
          for (const { deletedAt, session, stamp } of judged) {
            write
              .get(DELETIONS_TABLE)
              ?.run(session, stamp, JSON.stringify(deletedAt));
          }
          database.exec("COMMIT");
        } catch (error) {
          if (database.isTransaction) {
            database.exec("ROLLBACK");
          }
          throw error;
        }
      });
    },
    read: (session) => {
      const row = guarded(() =>
        indexTables(file)?.read.get(DELETIONS_TABLE)?.get(session),
      );
      if (typeof row?.stamp !== "string" || typeof row.value !== "string") {
        return undefined;
      }
      const at = Number(row.value);
      return row.value === "null"
        ? { deletedAt: null, stamp: row.stamp }
        : Number.isInteger(at)
          ? { deletedAt: at, stamp: row.stamp }
          : undefined;
    },
  };
}

/** A message the index searches, by its words without their Markdown marks. */
export type IndexedMessage = { at: number; id: string; markdown: string };

/**
 * How many chats `indexedMarkdown` has at most: the ones being written, each
 * of which is indexed again for every record.
 */
const INDEXED_MARKDOWN_CHATS = 16;

/**
 * Makes the messages the index searches for a chat the ones given, taking
 * the Markdown marks off and writing only those that are new, changed or
 * gone. A chat's digest calls this for every record written to the chat, so
 * what it costs must not grow with the messages that stand unchanged.
 */
export function indexMessages(
  chatId: ChatId,
  messages: readonly IndexedMessage[],
): void {
  guarded(() => {
    const tables = indexTables();
    if (!tables) {
      return;
    }
    const { database, indexedMarkdown } = tables;
    const given = new Map(messages.map(({ id, markdown }) => [id, markdown]));
    const indexed = indexedMarkdown.get(chatId);
    const held =
      indexed ??
      new Map(
        database
          .prepare(`SELECT message, text FROM ${MESSAGES_TABLE} WHERE chat = ?`)
          .all(chatId)
          .map((row) => [String(row.message), String(row.text)]),
      );
    const gone = [...held.keys()].filter((id) => !given.has(id));
    const moved = messages
      .filter(({ id, markdown }) => indexed?.get(id) !== markdown)
      .map(({ at, id, markdown }) => ({
        at,
        id,
        text: stripMarkdown(markdown).trim(),
      }))
      // A message with no words has no row.
      .filter(({ id, text }) => indexed || (held.get(id) ?? "") !== text);
    if (gone.length > 0 || moved.length > 0) {
      const remove = database.prepare(
        `DELETE FROM ${MESSAGES_TABLE} WHERE chat = ? AND message = ?`,
      );
      const add = database.prepare(
        `INSERT INTO ${MESSAGES_TABLE} (chat, message, at, text) VALUES (?, ?, ?, ?)`,
      );
      database.exec("BEGIN");
      try {
        for (const id of gone) {
          remove.run(chatId, id);
        }
        for (const { at, id, text } of moved) {
          remove.run(chatId, id);
          if (text !== "") {
            add.run(chatId, id, at, text);
          }
        }
        database.exec("COMMIT");
      } catch (error) {
        if (database.isTransaction) {
          database.exec("ROLLBACK");
        }
        throw error;
      }
    }
    indexedMarkdown.delete(chatId);
    indexedMarkdown.set(chatId, given);
    for (const oldest of indexedMarkdown.keys()) {
      if (indexedMarkdown.size <= INDEXED_MARKDOWN_CHATS) {
        break;
      }
      indexedMarkdown.delete(oldest);
    }
  });
}

/** How many messages are taken out at a time, which holds this process up for some tens of milliseconds. */
const FORGET_AT_ONCE = 10;

/**
 * Takes a chat's messages out of what the index searches, once the index of
 * chats has forgotten the chat. Wiping a long chat's words takes a second or
 * more, so it goes a few messages at a time with the rest of the app's work
 * between, and stops where the chat has come back meanwhile, whose next
 * digest puts back what is missing.
 */
export async function forgetMessages(chatId: ChatId): Promise<void> {
  const some = () =>
    guarded(() => {
      const tables = indexTables();
      tables?.indexedMarkdown.delete(chatId);
      return tables?.database
        .prepare(
          `DELETE FROM ${MESSAGES_TABLE} WHERE row IN (SELECT row FROM ${MESSAGES_TABLE} WHERE chat = ? LIMIT ${FORGET_AT_ONCE.toString()})`,
        )
        .run(chatId).changes;
    });
  while (sessionOfChat(chatId) === undefined && some()) {
    await setImmediate();
  }
}

/** A chat something was said in, with the newest message that says it. */
export type MessageMatch = {
  at: number;
  chatId: ChatId;
  /** The words around the match, in pieces, the ones that match marked. */
  excerpt: { isMatch: boolean; text: string }[];
};

/** Set around a match by SQLite's `snippet`; no message has them in it. */
const MATCH_MARKS = ["\u0002", "\u0003"] as const;
const EXCERPT_WORDS = 16;

/**
 * The chats among `chatIds` where the words were said, newest first, each
 * once by its newest message that says them. The words are looked for as a
 * phrase, run together too ("code king" finds "CodeKing"), and only when no
 * chat has the phrase, each anywhere in one message. The last word is found
 * by its start, as it may still be being typed; apart from the phrase, each
 * word is.
 */
export function findMessages(
  words: string,
  { chatIds, limit }: { chatIds: ReadonlySet<string>; limit: number },
): MessageMatch[] {
  const typed = words.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if (typed.length === 0) {
    return [];
  }
  const phrase = `"${typed.join(" ")}"* OR "${typed.join("")}"*`;
  const apart = typed.map((word) => `"${word}"*`).join(" AND ");
  return (
    guarded(() => {
      const database = indexTables()?.database;
      if (!database) {
        return [];
      }
      const rows = database.prepare(
        `SELECT row, chat, at FROM ${MESSAGES_TABLE} WHERE row IN (SELECT rowid FROM ${MESSAGES_TABLE}_words WHERE ${MESSAGES_TABLE}_words MATCH ?) ORDER BY at DESC`,
      );
      // One statement for every excerpt, since each runs the match again.
      // `+` keeps the rowids from FTS5, which would seek each of them and
      // cost what a statement for each does.
      const excerpts = database.prepare(
        `SELECT rowid AS row, snippet(${MESSAGES_TABLE}_words, 0, ?, ?, '…', ?) AS text FROM ${MESSAGES_TABLE}_words WHERE ${MESSAGES_TABLE}_words MATCH ? AND +rowid IN (SELECT value FROM json_each(?))`,
      );
      for (const query of typed.length > 1 ? [phrase, apart] : [phrase]) {
        const newest = new Map<string, { at: number; row: number }>();
        for (const { at, chat, row } of rows.all(query)) {
          if (chatIds.has(String(chat)) && !newest.has(String(chat))) {
            newest.set(String(chat), { at: Number(at), row: Number(row) });
          }
          if (newest.size === limit) {
            break;
          }
        }
        if (newest.size > 0) {
          const marked = new Map(
            excerpts
              .all(
                ...MATCH_MARKS,
                EXCERPT_WORDS,
                query,
                JSON.stringify([...newest.values()].map(({ row }) => row)),
              )
              .map(({ row, text }) => [Number(row), String(text)]),
          );
          return [...newest].map(([chat, { at, row }]) => ({
            at,
            chatId: ChatIdSchema.parse(chat),
            excerpt: excerptPieces(marked.get(row) ?? ""),
          }));
        }
      }
      return [];
    }) ?? []
  );
}

/** A marked excerpt in pieces, on one line. */
function excerptPieces(marked: string): MessageMatch["excerpt"] {
  const [open, close] = MATCH_MARKS;
  return marked
    .replaceAll(/\s+/g, " ")
    .split(open)
    .flatMap((piece, index) => {
      if (index === 0) {
        return [{ isMatch: false, text: piece }];
      }
      const [match = "", after = ""] = piece.split(close);
      return [
        { isMatch: true, text: match },
        { isMatch: false, text: after },
      ];
    })
    .filter(({ text }) => text !== "");
}

/** Forgets what the index kept of sessions whose chat is gone. */
export function forgetIndexed(sessions: readonly StoreId.Session[]): void {
  guarded(() => {
    for (const statement of indexTables()?.forget ?? []) {
      for (const session of sessions) {
        statement.run(session);
      }
    }
  });
}

/** Whether a failure to read or write the index has been reported this process. */
let reported = false;

/**
 * Runs an index read or write, answering undefined if it throws: another
 * process holding a lock, a full disk, a damaged page. The first such failure
 * is reported; the read derives as though the index had no row.
 */
function guarded<T>(operation: () => T): T | undefined {
  try {
    return operation();
  } catch (error) {
    if (!reported) {
      reported = true;
      captureOrWarn(error);
    }
    return undefined;
  }
}

/** A chat with writes not yet in its files, whose reads no row stands for. */
const WRITING = Symbol("writing");

/**
 * What a value read of the chat now is read from, as one string a row can
 * compare: every log and settings file and how much of it is read. Undefined
 * for a chat with no record file at all, or one a file of which could not be
 * looked at, since there is then nothing for a row to stand for.
 */
async function stampOf(
  chatId: ChatId,
): Promise<string | typeof WRITING | undefined> {
  return stampHeld(chatId) ?? (await filesStamp(recordsDir(chatId)));
}

/** The stamp of the chat as held in memory, or null for a chat not held. */
function stampHeld(chatId: ChatId): string | typeof WRITING | null {
  const records = writingChatRecords();
  if (records?.isWriting(chatId)) {
    return WRITING;
  }
  const readTo = records?.readTo(chatId);
  return readTo ? (stampFrom([...readTo]) ?? null) : null;
}

/** The stamp of a chat no one holds: each file read to its end. */
async function filesStamp(dir: string): Promise<string | undefined> {
  const names = await fs.promises.readdir(dir).catch(() => undefined);
  const records = names?.filter(
    (name) => parseRecordFileName(name) !== undefined,
  );
  if (!records) {
    return undefined;
  }
  const sizes = await Promise.all(
    records.map((name) =>
      fs.promises.stat(path.join(dir, name)).then(
        ({ size }): [string, number] => [name, size],
        () => undefined,
      ),
    ),
  );
  return sizes.every((size) => size !== undefined)
    ? stampFrom(sizes)
    : undefined;
}

function stampFrom(files: [string, number][]): string | undefined {
  return files.length === 0
    ? undefined
    : files
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, size]) => `${name}:${size}`)
        .join("|");
}
