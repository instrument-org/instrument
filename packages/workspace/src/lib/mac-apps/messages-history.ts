import fs from "node:fs/promises";
import path from "node:path";
import {
  type DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
} from "node:sqlite";

import { foldText } from "@instrument-org/shared/name-match";
import { MESSAGES_FOLDER } from "../permissions/ask-target";
import {
  APPLE_EPOCH,
  appleSeconds,
  isoWithOffset,
  refuseEmptyRange,
} from "./apple-dates";
import { attributedBodyText } from "./attributed-body";
import {
  checkCopiesFolder,
  codeOf,
  copyNamed,
  keepQuarantine,
} from "./copy-out";
import {
  HANDLE_TAG,
  handleKey,
  handleKeysFor,
  nameOf,
  type People,
  sameHandle,
} from "./messages-people";
import { expandHome, openProtectedDatabase } from "./protected-database";
import { FolderRefused, ToolRefusal } from "./tool";

/**
 * Reading Messages' own history, `~/Library/Messages/chat.db`, read-only.
 * Messages' scripting can't read conversations, so the database is the one
 * way in, and macOS protects its folder: Instrument reads it only once the
 * person has chosen that folder in Instrument's folder panel, which a refused
 * read puts up a card for (`FolderRefused`).
 *
 * Columns newer macOS added (edits, unsends, inline replies, emoji
 * reactions) are read where the database has them and left empty where it
 * doesn't.
 */

/** Where Messages keeps its history on this Mac. */
export const MESSAGES_DATABASE = `~/${MESSAGES_FOLDER}/chat.db`;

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

/**
 * Messages' database, open read-only, or `FolderRefused` where macOS keeps
 * Instrument out of its folder. Read-only still reads what the write-ahead
 * log holds, so a message that just arrived is there.
 */
export function openMessages(file: string): DatabaseSync {
  return openProtectedDatabase(file, {
    app: "Messages",
    missing:
      "Messages has no history on this Mac: it has never been signed in to iMessage here.",
    name: "Messages' history",
    refused: () =>
      new FolderRefused(
        path.dirname(expandHome(file)),
        "macOS keeps Instrument out of the Messages folder.",
      ),
    table: "message",
  });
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

/** An agent's date as an Apple date in nanoseconds. */
function appleNanos(text: string, name: string): bigint {
  return BigInt(appleSeconds(text, name)) * 1_000_000_000n;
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

/** Refuses a conversation's id Messages has none by, whose empty answer would read as an empty conversation. */
function refuseUnknownChat(database: DatabaseSync, chat: number) {
  if (!database.prepare("SELECT 1 FROM chat WHERE ROWID = ?").get(chat)) {
    throw new ToolRefusal(
      `no conversation has the id ${chat}. list_conversations gives each one's.`,
    );
  }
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
  /** `iMessage`, `SMS` or `RCS`, as `serviceIn` tells it. */
  service: null | string;
  /** Messages from others the person hasn't read. */
  unread: number;
}

/**
 * The service conversations go by, `iMessage`, `SMS` or `RCS`: the newest
 * message from someone else tells it, or the person's own where nobody has
 * written back. A chat's own `service_name` is what it began as, and stays
 * `SMS` through years of iMessages. Null where nothing tells: no message, or
 * one of the person's failed since the other side last wrote.
 */
function serviceIn(database: DatabaseSync, chats: number[]): null | string {
  const row = database
    .prepare(
      `SELECT m.service, m.is_from_me = 1 AND m.error <> 0 AS failed
      FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id
      WHERE j.chat_id IN (${marks(chats)}) AND NOT (${REACTION}) AND m.item_type = 0 AND ${notDeleted(database)}
      ORDER BY m.is_from_me = 1 AND m.error = 0, m.date DESC LIMIT 1`,
    )
    .get(...chats);
  return row === undefined ||
    row.failed === 1 ||
    typeof row.service !== "string"
    ? null
    : row.service;
}

/** The service the person's conversation with `to` alone goes by, as `serviceIn` tells it. */
export function serviceWith(database: DatabaseSync, to: string): null | string {
  return serviceIn(
    database,
    chatsWith({ database, people: { available: false, why: "" } }, to, true),
  );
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
    `SELECT c.ROWID AS id, c.display_name AS name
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
      service: serviceIn(database, [id]),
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
    /** The attachment's id in Messages, which `export_attachments` takes. */
    id: number;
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
    `SELECT a.ROWID AS id, a.mime_type AS mime, a.transfer_name AS name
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
          id: Number(file.id),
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
  if (search.since !== undefined && search.until !== undefined) {
    refuseEmptyRange(
      {
        from: appleSeconds(search.since, "since"),
        to: appleSeconds(search.until, "until"),
      },
      { from: "since", to: "until" },
    );
  }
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
    refuseUnknownChat(database, search.chat);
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
  const wanted = search.text && foldText(search.text);
  const rows: Row[] = [];
  for (const row of statement.iterate(...values)) {
    const text = textOf(row);
    if (wanted !== undefined && !foldText(text).includes(wanted)) {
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
    refuseUnknownChat(database, options.chat);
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

/** An attachment as the history lists it: where its file is, and what it is called. */
interface ListedAttachment {
  file: null | string;
  id: number;
  name: string;
}

/** The attachments with these ids that a message the read tools show has. */
function attachmentsWithIds(file: string, ids: number[]): ListedAttachment[] {
  const database = openMessages(file);
  try {
    const byId = database.prepare(
      `SELECT a.filename AS file, a.transfer_name AS name FROM attachment a
      WHERE a.ROWID = ? AND ${NOT_LINK_PREVIEW} AND EXISTS (
        SELECT 1 FROM message_attachment_join j JOIN message m ON m.ROWID = j.message_id
        WHERE j.attachment_id = a.ROWID AND NOT (${REACTION}) AND m.item_type = 0 AND ${notDeleted(database)})`,
    );
    return [...new Set(ids)].map((id) => {
      const row = byId.get(id);
      if (row === undefined) {
        throw new ToolRefusal(
          `no attachment has the id ${id}. Each message search_messages and read_conversation give lists its attachments' ids; has: "attachment" finds the messages with one.`,
        );
      }
      const stored = typeof row.file === "string" ? expandHome(row.file) : null;
      return {
        file: stored,
        id,
        name:
          typeof row.name === "string" && row.name !== ""
            ? row.name
            : stored === null
              ? `Attachment ${id}`
              : path.basename(stored),
      };
    });
  } finally {
    database.close();
  }
}

const isWithin = (folder: string, file: string) =>
  file.startsWith(`${folder}${path.sep}`);

/** Where an attachment's file is, as `attachmentFile` found it. */
type AttachmentFile =
  | { path: string; state: "here" }
  | { state: "not-here" }
  | { state: "outside" };

/**
 * An attachment's real file, links resolved, where it is on this Mac. A path
 * that leaves the attachments folder, as written or by a link, is `outside`
 * and never read.
 */
async function attachmentFile(
  folder: string,
  file: null | string,
): Promise<AttachmentFile> {
  if (file === null) {
    return { state: "not-here" };
  }
  if (!isWithin(path.resolve(folder), path.resolve(file))) {
    return { state: "outside" };
  }
  try {
    const real = await fs.realpath(file);
    return isWithin(await fs.realpath(folder), real) &&
      (await fs.stat(real)).isFile()
      ? { path: real, state: "here" }
      : { state: "outside" };
  } catch (error) {
    if (codeOf(error) === "ENOENT") {
      return { state: "not-here" };
    }
    throw error;
  }
}

/**
 * Copies attachments into `to`, a folder already there, each under the name
 * it was sent with, and says which weren't copied and why. macOS may refuse
 * the folder they are in though it opened the one around it, and then
 * nothing is copied (`FolderRefused`).
 */
export async function exportAttachments(
  history: string,
  ids: number[],
  to: string,
): Promise<{
  copied: { id: number; path: string }[];
  notCopied: { id: number; why: string }[];
}> {
  const listed = attachmentsWithIds(history, ids);
  await checkCopiesFolder(to);
  const folder = path.join(path.dirname(expandHome(history)), "Attachments");
  try {
    await (await fs.opendir(folder)).close();
  } catch (error) {
    const code = codeOf(error);
    if (code === "EPERM" || code === "EACCES") {
      throw new FolderRefused(
        folder,
        "macOS keeps Instrument out of Messages' attachments.",
      );
    }
    // Messages makes the folder with its first attachment.
    if (code !== "ENOENT") {
      throw error;
    }
  }
  const copied: { id: number; path: string }[] = [];
  const notCopied: { id: number; why: string }[] = [];
  for (const { file, id, name } of listed) {
    const found = await attachmentFile(folder, file);
    if (found.state === "not-here") {
      notCopied.push({
        id,
        why: `"${name}" isn't on this Mac: it is only in iCloud, or was never downloaded. Opening the conversation in Messages and clicking it downloads it; ask the person to, then try again.`,
      });
    } else if (found.state === "outside") {
      notCopied.push({
        id,
        why: `"${name}" isn't a file in Messages' Attachments folder, the one place this copies from. Ask the person to attach it.`,
      });
    } else {
      const sentAs = path.basename(found.path, path.extname(found.path));
      const copy = await copyNamed(found.path, sentAs, to);
      await keepQuarantine(found.path, copy);
      copied.push({ id, path: copy });
    }
  }
  if (copied.length === 0) {
    throw new ToolRefusal(notCopied.map(({ why }) => why).join("\n"));
  }
  return { copied, notCopied };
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
  /** What it went by, `iMessage`, `SMS` or `RCS`, whichever was asked for. */
  service: null | string;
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
      `SELECT m.text, m.attributedBody AS body, m.error, m.service, m.is_sent AS sent, m.is_delivered AS delivered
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
        service: typeof found.service === "string" ? found.service : null,
      };
}
