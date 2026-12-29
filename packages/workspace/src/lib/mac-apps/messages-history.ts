import { statSync } from "node:fs";
import os from "node:os";
import {
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
} from "node:sqlite";

import { attributedBodyText } from "./attributed-body";
import {
  HANDLE_TAG,
  handleKey,
  handleKeysFor,
  nameOf,
  type People,
  sameHandle,
} from "./messages-people";
import { ToolRefusal } from "./tool";

/**
 * Reading Messages' own history, `~/Library/Messages/chat.db`, read-only.
 * Messages' scripting can't read conversations, so the database is the one
 * way in, and macOS protects its folder: Instrument reads it only once the
 * person has let it in (`messagesAccessRefusal`).
 *
 * Columns newer macOS added (edits, unsends, inline replies, emoji
 * reactions) are read where the database has them and left empty where it
 * doesn't.
 */

/** Where Messages keeps its history on this Mac. */
export const MESSAGES_DATABASE = "~/Library/Messages/chat.db";

/** The first macOS that lets a person add the Messages folder alone to an app. */
const FOLDER_GRANT_MACOS = [27, 3] as const;

/**
 * SQLite's codes for a database it reached but couldn't read: busy, locked,
 * damaged, or not a database. Anything else opening it, `SQLITE_CANTOPEN`
 * above all, is macOS keeping Instrument out.
 */
const UNREADABLE_DATABASE: ReadonlySet<number> = new Set([5, 6, 11, 26]);

/** Seconds from 1970 to 2001-01-01, where Apple's dates start. */
const APPLE_EPOCH = 978_307_200;

/** A reaction or its removal, which is a row about another message rather than a message. */
const REACTION = "m.associated_message_type BETWEEN 2000 AND 3999";

/** What each reaction type is, by `associated_message_type`; its removal is 1000 more. */
const REACTIONS: Record<number, string> = {
  2000: "loved",
  2001: "liked",
  2002: "disliked",
  2003: "laughed",
  2004: "emphasized",
  2005: "questioned",
  2006: "emoji",
  2007: "sticker",
};

/**
 * An attachment row that is a file someone sent rather than the preview
 * Messages keeps for a link, which it stores as a `.pluginPayloadAttachment`.
 */
const NOT_LINK_PREVIEW =
  "(a.filename IS NULL OR a.filename NOT LIKE '%.pluginPayloadAttachment')";

const LINK = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;

/** The mark Messages puts in a message's text where an attachment sits. */
const ATTACHMENT_MARK = "\uFFFC";

type Row = Record<string, SQLOutputValue>;

/** "rp" as a binary plist writes a two-letter ASCII string. */
const RETRACTED_PARTS_KEY = Buffer.from([0x52, 0x72, 0x70]);

/**
 * Whether a message's `message_summary_info`, a binary plist, has the `rp`
 * key macOS 15 on records an unsend under, leaving `date_retracted` 0.
 */
function hasRetractedParts(summary: SQLOutputValue | undefined): boolean {
  if (!(summary instanceof Uint8Array)) {
    return false;
  }
  const bytes = Buffer.from(summary);
  return (
    bytes.subarray(0, 8).toString("latin1") === "bplist00" &&
    bytes.includes(RETRACTED_PARTS_KEY)
  );
}

/** The path with a leading `~` made the home folder. */
function expandHome(file: string): string {
  return file.startsWith("~/") ? `${os.homedir()}${file.slice(1)}` : file;
}

/**
 * What the person does to let Instrument read Messages' history, for the
 * macOS this Mac runs: the folder alone from 27.3, Full Disk Access before,
 * and both where the version is unknown.
 */
export function messagesAccessRefusal(macos: string | undefined): string {
  const folder =
    "In System Settings › Privacy & Security › Files & Folders › Instrument, they press + and pick ~/Library/Messages (⇧⌘G, then ~/Library/Messages), and macOS asks for their password.";
  const fullDisk =
    "The only way is Full Disk Access for Instrument, in System Settings › Privacy & Security › Full Disk Access, which opens every file on the Mac to it. That is the person's choice; offer it once, and never reach for it on your own.";
  const intro =
    "macOS keeps Instrument out of the Messages folder, so it can't read past messages. Letting it in or trying another way, screenshots and files included, is the person's choice, so ask first.";
  const [major = 0, minor = 0] = (macos ?? "").split(".").map(Number);
  if (macos === undefined || Number.isNaN(major)) {
    return `${intro} On macOS 27.3 or later: ${folder} Before 27.3: ${fullDisk}`;
  }
  const [grantMajor, grantMinor] = FOLDER_GRANT_MACOS;
  const hasFolderGrant =
    major > grantMajor || (major === grantMajor && minor >= grantMinor);
  return `${intro} ${hasFolderGrant ? folder : `This Mac runs macOS ${macos}, before 27.3. ${fullDisk}`}`;
}

/**
 * Messages' database, open read-only, or a refusal saying what the person
 * does to let Instrument in. Read-only still reads what the write-ahead log
 * holds, so a message that just arrived is there.
 */
export function openMessages(
  file: string,
  macos: string | undefined,
): DatabaseSync {
  const path = expandHome(file);
  try {
    statSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new ToolRefusal(
        "Messages has no history on this Mac: it has never been signed in to iMessage here.",
      );
    }
    throw new ToolRefusal(messagesAccessRefusal(macos));
  }
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(path, { readOnly: true });
    // A read of the schema is what fails when macOS refuses the file.
    database.prepare("SELECT 1 FROM message LIMIT 1").get();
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
        `Messages' history could not be read just now (${why}), though Instrument is let in. Try again in a moment; if it keeps failing, quitting and reopening Messages usually clears it.`,
      );
    }
    throw new ToolRefusal(messagesAccessRefusal(macos));
  }
}

/** A stored date above this counts nanoseconds; one at or below it, from older macOS, seconds. */
const NANOS_FROM = 100_000_000_000;

/**
 * An Apple date in SQL, as milliseconds since 2001: modern rows count
 * nanoseconds, past what a JavaScript number holds, and old ones seconds.
 */
function millisOf(column: string): string {
  return `(CASE WHEN ${column} > ${NANOS_FROM} THEN ${column} / 1000000 ELSE ${column} * 1000 END)`;
}

/**
 * A stored date compared with one in nanoseconds, right for rows in either
 * unit, and still able to use an index on the column.
 */
function dateIs(
  column: string,
  op: "<" | ">=",
  nanos: bigint,
): { sql: string; values: SQLInputValue[] } {
  return {
    sql: `((${column} > ${NANOS_FROM} AND ${column} ${op} ?) OR (${column} <= ${NANOS_FROM} AND ${column} ${op} ?))`,
    values: [nanos, nanos / 1_000_000_000n],
  };
}

/** Milliseconds since 2001, as `millisOf` reads a date, as local ISO with its offset; null for none. */
export function appleDate(value: unknown): null | string {
  if (typeof value !== "number" || value <= 0) {
    return null;
  }
  return isoWithOffset(new Date(value + APPLE_EPOCH * 1000));
}

/** A date as `2026-10-29T14:00:00-05:00`, in this Mac's time zone. */
function isoWithOffset(date: Date): string {
  const two = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}${sign}${two(Math.trunc(offset / 60))}:${two(offset % 60)}`;
}

/** An agent's date, `2026-10-06` as local midnight or a full ISO time, as an Apple date in nanoseconds. */
function appleNanos(text: string, name: string): bigint {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  const date = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new ToolRefusal(
      `${name} is a date, as 2026-10-06 or 2026-10-06T14:30.`,
    );
  }
  return (
    BigInt(Math.round(date.getTime() / 1000 - APPLE_EPOCH)) * 1_000_000_000n
  );
}

/** The web addresses in a message's text, each once. */
export function linksIn(text: string): string[] {
  return [...new Set(text.match(LINK) ?? [])];
}

/** `?, ?, ?` for a list of values. */
const marks = (values: unknown[]) => values.map(() => "?").join(", ");

/** One history being read: the database, and the people Contacts names in it. */
export interface History {
  database: DatabaseSync;
  people: People;
}

/** The message columns this database has, so a column newer macOS added reads as empty here. */
function columnsOf(database: DatabaseSync): Set<string> {
  return new Set(
    database
      .prepare("SELECT name FROM pragma_table_info('message')")
      .all()
      .map((row) => String(row.name)),
  );
}

/**
 * SQL true of a message not in Recently Deleted, which Messages keeps in
 * `chat_recoverable_message_join` (macOS 13 on) until it is recovered or
 * gone; true of every message where the table isn't there.
 */
function notDeleted(database: DatabaseSync): string {
  const has = database
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_recoverable_message_join'",
    )
    .get();
  return has === undefined
    ? "1"
    : "NOT EXISTS (SELECT 1 FROM chat_recoverable_message_join r WHERE r.message_id = m.ROWID)";
}

/** The handle rows the agent's `with` names, a person by name or a handle in any spelling. */
function handleRowsFor({ database, people }: History, named: string): number[] {
  const keys = handleKeysFor(people, named);
  return database
    .prepare("SELECT ROWID AS id, id AS handle FROM handle")
    .all()
    .filter((row) => {
      const key = handleKey(String(row.handle));
      return keys.some((each) => sameHandle(each, key));
    })
    .map((row) => Number(row.id));
}

/**
 * The chats `with` names: every conversation that person is in, or with
 * `oneToOne` only those with them alone (Messages keeps an iMessage and an
 * SMS conversation with one person apart).
 */
function chatsWith(
  history: History,
  named: string,
  oneToOne: boolean,
): number[] {
  const handles = handleRowsFor(history, named);
  if (handles.length === 0) {
    return [];
  }
  return history.database
    .prepare(
      `SELECT DISTINCT chat_id AS id FROM chat_handle_join WHERE handle_id IN (${marks(handles)})${
        oneToOne
          ? " AND chat_id IN (SELECT chat_id FROM chat_handle_join GROUP BY chat_id HAVING count(*) = 1)"
          : ""
      }`,
    )
    .all(...handles)
    .map((row) => Number(row.id));
}

/** A row's words: the `text` column, or the `attributedBody` most messages on recent macOS keep them in. */
function textOf(row: Row): string {
  if (typeof row.text === "string" && row.text !== "") {
    return row.text.replaceAll(ATTACHMENT_MARK, "").trim();
  }
  return row.body instanceof Uint8Array
    ? (attributedBodyText(row.body) ?? "")
    : "";
}

/** Who sent a row: `me`, or their handle. */
const senderOf = (row: Row) =>
  row.mine === 1 ? "me" : String(row.sender ?? "unknown");

/** A person in a conversation: their handle, and their name where Contacts has them. */
interface Person {
  handle: string;
  name: null | string;
}

interface MessageSummary {
  date: null | string;
  from: string;
  fromName: null | string;
  text: string;
}

export interface Conversation {
  /** The last message is someone else's, so the person hasn't answered it. */
  awaitingReply: boolean;
  /** The chat's id in Messages, which the other tools take as `chat`. */
  id: number;
  lastMessage: MessageSummary | null;
  /** What opens the conversation in Messages: one person's, by their handle; none for a group. */
  link: null | string;
  messages: number;
  /** The group's name, where someone gave it one. */
  name: null | string;
  participants: Person[];
  service: null | string;
  /** Messages from others the person hasn't read. */
  unread: number;
}

/** Conversations, most recently active first. */
export function listConversations(
  history: History,
  options: {
    awaitingReply?: boolean;
    limit: number;
    name?: string;
    since?: string;
    with?: string;
  },
): Conversation[] {
  const { database, people } = history;
  const where: string[] = [];
  const values: SQLInputValue[] = [];
  if (options.with !== undefined) {
    const chats = chatsWith(history, options.with, false);
    if (chats.length === 0) {
      return [];
    }
    where.push(`c.ROWID IN (${marks(chats)})`);
    values.push(...chats);
  }
  if (options.name !== undefined) {
    where.push("c.display_name LIKE ? ESCAPE '\\'");
    values.push(`%${options.name.replaceAll(/[\\%_]/g, "\\$&")}%`);
  }
  if (options.since !== undefined) {
    const since = dateIs(
      "(SELECT max(message_date) FROM chat_message_join WHERE chat_id = c.ROWID)",
      ">=",
      appleNanos(options.since, "since"),
    );
    where.push(since.sql);
    values.push(...since.values);
  }
  const rows = database.prepare(
    `SELECT c.ROWID AS id, c.display_name AS name, c.service_name AS service
    FROM chat c
    ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY (SELECT max(message_date) FROM chat_message_join WHERE chat_id = c.ROWID) DESC`,
  );
  const live = notDeleted(database);
  const participants = database.prepare(
    "SELECT h.id AS handle FROM chat_handle_join j JOIN handle h ON h.ROWID = j.handle_id WHERE j.chat_id = ? ORDER BY h.ROWID",
  );
  const last = database.prepare(
    `SELECT m.text, m.attributedBody AS body, ${millisOf("m.date")} AS date, m.is_from_me AS mine, h.id AS sender
    FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id
    LEFT JOIN handle h ON h.ROWID = m.handle_id
    WHERE j.chat_id = ? AND NOT (${REACTION}) AND m.item_type = 0 AND ${live}
    ORDER BY j.message_date DESC LIMIT 1`,
  );
  const counts = database.prepare(
    `SELECT count(*) AS messages, sum(m.is_read = 0 AND m.is_from_me = 0) AS unread
    FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id
    WHERE j.chat_id = ? AND NOT (${REACTION}) AND m.item_type = 0 AND ${live}`,
  );
  const found: Conversation[] = [];
  for (const row of rows.iterate(...values)) {
    const id = Number(row.id);
    const latest = last.get(id);
    // Only reactions or system rows: nothing to show or answer.
    if (latest === undefined) {
      continue;
    }
    const from = senderOf(latest);
    const lastMessage = {
      date: appleDate(latest.date),
      from,
      fromName: from === "me" ? null : nameOf(people, from),
      text: textOf(latest),
    };
    const awaitingReply = lastMessage.from !== "me";
    if (options.awaitingReply === true && !awaitingReply) {
      continue;
    }
    const counted = counts.get(id);
    const inChat = participants.all(id).map((each) => {
      const handle = String(each.handle);
      return { handle, name: nameOf(people, handle) };
    });
    const [only] = inChat;
    found.push({
      awaitingReply,
      id,
      lastMessage,
      link:
        only !== undefined && inChat.length === 1
          ? `imessage://${only.handle}`
          : null,
      messages: Number(counted?.messages ?? 0),
      name: typeof row.name === "string" && row.name !== "" ? row.name : null,
      participants: inChat,
      service: typeof row.service === "string" ? row.service : null,
      unread: Number(counted?.unread ?? 0),
    });
    if (found.length >= options.limit) {
      break;
    }
  }
  return found;
}

interface Reaction {
  from: string;
  fromName: null | string;
  reaction: string;
}

export interface HistoryMessage {
  attachments: {
    file: null | string;
    mime: null | string;
    name: null | string;
  }[];
  /** A voice message, whose recording is its attachment. */
  audio: boolean;
  chat: null | number;
  date: null | string;
  /** For the person's own message, when it reached them. */
  delivered: null | string;
  edited: boolean;
  /** The handle that sent it, or `me`. */
  from: string;
  fromName: null | string;
  /** The message's id in Messages, which `read_conversation` takes as `around`. */
  id: number;
  links: string[];
  reactions: Reaction[];
  /** For the person's own message, when the other side read it; for someone else's, when the person did. */
  read: null | string;
  /** The message this one answers inline, by its id. */
  replyTo: null | number;
  text: string;
  /** Unsent by whoever sent it; its text is gone. */
  unsent: boolean;
}

/** What turns matching rows into messages: the columns this database has, read once per call. */
function messageReader(history: History) {
  const { database, people } = history;
  const columns = columnsOf(database);
  const column = (name: string, fallback = "NULL") =>
    columns.has(name) ? `m.${name}` : fallback;
  const dateColumn = (name: string) =>
    columns.has(name) ? millisOf(`m.${name}`) : "NULL";
  const select = `SELECT m.ROWID AS id, m.guid, m.text, m.attributedBody AS body,
      ${millisOf("m.date")} AS date, m.is_from_me AS mine, h.id AS sender, cmj.chat_id AS chat,
      ${dateColumn("date_read")} AS read, ${dateColumn("date_delivered")} AS delivered,
      ${dateColumn("date_edited")} AS edited, ${dateColumn("date_retracted")} AS unsent,
      ${column("is_audio_message", "0")} AS audio, ${column("thread_originator_guid")} AS origin,
      ${column("message_summary_info")} AS summary
    FROM message m
    LEFT JOIN handle h ON h.ROWID = m.handle_id
    LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID`;
  const attachments = database.prepare(
    `SELECT a.filename AS file, a.mime_type AS mime, a.transfer_name AS name
    FROM message_attachment_join j JOIN attachment a ON a.ROWID = j.attachment_id
    WHERE j.message_id = ? AND ${NOT_LINK_PREVIEW}`,
  );
  const byGuid = database.prepare(
    "SELECT ROWID AS id FROM message WHERE guid = ?",
  );

  /** The reactions standing on each message, by its guid: each added in order, a removal taking one back. */
  function reactionsOn(rows: Row[]): Map<string, Reaction[]> {
    if (rows.length === 0 || !columns.has("associated_message_guid")) {
      return new Map();
    }
    const chats = [
      ...new Set(
        rows.map((row) => row.chat).filter((chat) => typeof chat === "number"),
      ),
    ];
    const earliest = Math.min(...rows.map((row) => Number(row.date ?? 0)));
    const guids = new Set(rows.map((row) => String(row.guid)));
    const reactions = database
      .prepare(
        `SELECT m.associated_message_guid AS target, m.associated_message_type AS type,
          ${column("associated_message_emoji")} AS emoji, m.is_from_me AS mine, h.id AS sender
        FROM message m
        LEFT JOIN handle h ON h.ROWID = m.handle_id
        LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
        WHERE ${REACTION} AND ${millisOf("m.date")} >= ?${chats.length > 0 ? ` AND cmj.chat_id IN (${marks(chats)})` : ""}
        ORDER BY m.date`,
      )
      .all(earliest, ...chats);
    const standing = new Map<string, Map<string, Reaction>>();
    for (const reaction of reactions) {
      // `p:0/<guid>` for a part of a message, `bp:<guid>` for a whole one.
      const target = String(reaction.target ?? "").replace(/^[^/]*\/|^bp:/, "");
      if (!guids.has(target)) {
        continue;
      }
      const type = Number(reaction.type);
      const added = type < 3000;
      const kind = added ? type : type - 1000;
      const from = senderOf(reaction);
      const key = `${from}\u001f${kind}`;
      const on = standing.get(target) ?? new Map<string, Reaction>();
      standing.set(target, on);
      if (added) {
        on.set(key, {
          from,
          fromName: from === "me" ? null : nameOf(people, from),
          reaction:
            kind === 2006 && typeof reaction.emoji === "string"
              ? reaction.emoji
              : (REACTIONS[kind] ?? "reacted"),
        });
      } else {
        on.delete(key);
      }
    }
    return new Map([...standing].map(([guid, on]) => [guid, [...on.values()]]));
  }

  /** The rows as messages, reactions and inline replies resolved. */
  function messagesOf(rows: Row[]): HistoryMessage[] {
    const reactions = reactionsOn(rows);
    return rows.map((row) => {
      const text = textOf(row);
      const mine = row.mine === 1;
      const from = senderOf(row);
      const origin =
        typeof row.origin === "string" && row.origin !== ""
          ? byGuid.get(row.origin)
          : undefined;
      return {
        attachments: attachments.all(Number(row.id)).map((file) => ({
          file: typeof file.file === "string" ? expandHome(file.file) : null,
          mime: typeof file.mime === "string" ? file.mime : null,
          name: typeof file.name === "string" ? file.name : null,
        })),
        audio: row.audio === 1,
        chat: typeof row.chat === "number" ? row.chat : null,
        date: appleDate(row.date),
        delivered: mine ? appleDate(row.delivered) : null,
        edited: appleDate(row.edited) !== null,
        from,
        fromName: mine ? null : nameOf(people, from),
        id: Number(row.id),
        links: linksIn(text),
        reactions: reactions.get(String(row.guid)) ?? [],
        read: appleDate(row.read),
        replyTo: origin === undefined ? null : Number(origin.id),
        text,
        unsent:
          appleDate(row.unsent) !== null || hasRetractedParts(row.summary),
      };
    });
  }

  return { live: notDeleted(database), messagesOf, select };
}

export interface MessageSearch {
  chat?: number;
  /** Only the person's own messages (true), or only others' (false). */
  fromMe?: boolean;
  /** Only messages with a link, or with an attachment. */
  has?: "attachment" | "link";
  limit: number;
  since?: string;
  text?: string;
  until?: string;
  with?: string;
}

/** Messages newest first, their text read from `attributedBody` where the `text` column is empty. */
export function searchMessages(
  history: History,
  search: MessageSearch,
): HistoryMessage[] {
  const { database } = history;
  const reader = messageReader(history);
  const where = [`NOT (${REACTION})`, "m.item_type = 0", reader.live];
  const values: SQLInputValue[] = [];
  if (search.with !== undefined) {
    const handles = handleRowsFor(history, search.with);
    if (handles.length === 0) {
      return [];
    }
    const oneToOne = chatsWith(history, search.with, true);
    // Their messages anywhere, and the person's own in a conversation with
    // them alone, which answer them.
    where.push(
      `(m.handle_id IN (${marks(handles)})${oneToOne.length > 0 ? ` OR cmj.chat_id IN (${marks(oneToOne)})` : ""})`,
    );
    values.push(...handles, ...oneToOne);
  }
  if (search.chat !== undefined) {
    where.push("cmj.chat_id = ?");
    values.push(search.chat);
  }
  if (search.fromMe !== undefined) {
    where.push("m.is_from_me = ?");
    values.push(search.fromMe ? 1 : 0);
  }
  if (search.has === "attachment") {
    where.push(
      `EXISTS (SELECT 1 FROM message_attachment_join j JOIN attachment a ON a.ROWID = j.attachment_id WHERE j.message_id = m.ROWID AND ${NOT_LINK_PREVIEW})`,
    );
  }
  for (const [bound, op] of [
    ["since", ">="],
    ["until", "<"],
  ] as const) {
    const text = search[bound];
    if (text !== undefined) {
      const compared = dateIs("m.date", op, appleNanos(text, bound));
      where.push(compared.sql);
      values.push(...compared.values);
    }
  }
  const statement = database.prepare(
    `${reader.select} WHERE ${where.join(" AND ")} ORDER BY m.date DESC`,
  );
  const wanted = search.text?.toLowerCase();
  const rows: Row[] = [];
  for (const row of statement.iterate(...values)) {
    const text = textOf(row);
    if (wanted !== undefined && !text.toLowerCase().includes(wanted)) {
      continue;
    }
    if (search.has === "link" && linksIn(text).length === 0) {
      continue;
    }
    rows.push(row);
    if (rows.length >= search.limit) {
      break;
    }
  }
  return reader.messagesOf(rows);
}

/**
 * A stretch of one conversation, oldest first: around one message, around
 * a date, or its latest messages. `with` names the person's one-to-one
 * conversations, merged where Messages keeps an iMessage and an SMS one
 * apart.
 */
export function readConversation(
  history: History,
  options: {
    after: number;
    around?: number;
    at?: string;
    before: number;
    chat?: number;
    with?: string;
  },
): HistoryMessage[] {
  const { database } = history;
  let chats: number[];
  if (options.chat !== undefined) {
    chats = [options.chat];
  } else if (options.with !== undefined) {
    chats = chatsWith(history, options.with, true);
    if (chats.length === 0) {
      return [];
    }
  } else if (options.around !== undefined) {
    const owner = database
      .prepare(
        "SELECT chat_id AS id FROM chat_message_join WHERE message_id = ?",
      )
      .get(options.around);
    if (owner === undefined) {
      throw new ToolRefusal(`no message has the id ${options.around}.`);
    }
    chats = [Number(owner.id)];
  } else {
    throw new ToolRefusal(
      "read_conversation takes chat, with, or around: which conversation to read.",
    );
  }
  const reader = messageReader(history);
  const inChats = `NOT (${REACTION}) AND m.item_type = 0 AND ${reader.live} AND cmj.chat_id IN (${marks(chats)})`;
  let pivot: bigint | undefined;
  if (options.around !== undefined) {
    const row = database
      .prepare("SELECT CAST(date AS TEXT) AS date FROM message WHERE ROWID = ?")
      .get(options.around);
    if (row === undefined) {
      throw new ToolRefusal(`no message has the id ${options.around}.`);
    }
    const stored = BigInt(String(row.date));
    pivot = stored > NANOS_FROM ? stored : stored * 1_000_000_000n;
  } else if (options.at !== undefined) {
    pivot = appleNanos(options.at, "at");
  }
  if (pivot === undefined) {
    const latest = database
      .prepare(`${reader.select} WHERE ${inChats} ORDER BY m.date DESC LIMIT ?`)
      .all(...chats, options.before);
    return reader.messagesOf(latest.toReversed());
  }
  const before = dateIs("m.date", "<", pivot);
  const earlier = database
    .prepare(
      `${reader.select} WHERE ${inChats} AND ${before.sql} ORDER BY m.date DESC LIMIT ?`,
    )
    .all(...chats, ...before.values, options.before);
  // Around a message, the message itself comes first of what follows.
  const from = dateIs("m.date", ">=", pivot);
  const later = database
    .prepare(
      `${reader.select} WHERE ${inChats} AND ${from.sql} ORDER BY m.date LIMIT ?`,
    )
    .all(
      ...chats,
      ...from.values,
      options.after + (options.around === undefined ? 0 : 1),
    );
  return reader.messagesOf([...earlier.toReversed(), ...later]);
}

/**
 * How Messages' history spells the handle `to` is: the handles that are
 * the same one, by an exact key where any is, else by a phone number one
 * ends the other, one spelling for each, without the tag Messages puts after some.
 */
export function historySpellings(database: DatabaseSync, to: string): string[] {
  const key = handleKey(to);
  const handles = database
    .prepare("SELECT id AS handle FROM handle")
    .all()
    .map((row) => String(row.handle).trim().replace(HANDLE_TAG, ""));
  const exact = handles.filter((handle) => handleKey(handle) === key);
  const same =
    exact.length > 0
      ? exact
      : handles.filter((handle) => sameHandle(key, handleKey(handle)));
  return [
    ...new Map(same.map((handle) => [handleKey(handle), handle])).values(),
  ];
}

/** Where a message just sent stands, as Messages' history records it. */
export interface SentStatus {
  delivered: boolean;
  /** Messages' error for it, 0 where it has none; any other is a send that failed. */
  error: number;
  sent: boolean;
}

/**
 * The newest message the person sent since `since` with this text in a
 * conversation with `to`, and where it stands, or null where there is none:
 * what shows that a send Messages' scripting said it made went into the
 * conversation, since on macOS 26 a send can report success while Messages
 * writes only an empty row in no conversation, and that it went out, since
 * a failed send still writes the row, with its `error` set.
 */
export function sentMessageStatus(
  database: DatabaseSync,
  sent: { since: Date; text: string; to: string },
): null | SentStatus {
  const key = handleKey(sent.to);
  const handles = database
    .prepare("SELECT ROWID AS id, id AS handle FROM handle")
    .all()
    .filter((row) => sameHandle(key, handleKey(String(row.handle))))
    .map((row) => Number(row.id));
  if (handles.length === 0) {
    return null;
  }
  const since = dateIs(
    "m.date",
    ">=",
    BigInt(Math.floor(sent.since.getTime() / 1000 - APPLE_EPOCH)) *
      1_000_000_000n,
  );
  const wanted = sent.text.normalize("NFC").trim();
  const found = database
    .prepare(
      `SELECT m.text, m.attributedBody AS body, m.error, m.is_sent AS sent, m.is_delivered AS delivered
      FROM message m
      JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
      JOIN chat_handle_join chj ON chj.chat_id = cmj.chat_id
      WHERE m.is_from_me = 1 AND chj.handle_id IN (${marks(handles)}) AND ${since.sql}
      ORDER BY m.date DESC`,
    )
    .all(...handles, ...since.values)
    .find((row) => textOf(row).normalize("NFC") === wanted);
  return found === undefined
    ? null
    : {
        delivered: found.delivered === 1,
        error: Number(found.error ?? 0),
        sent: found.sent === 1,
      };
}
