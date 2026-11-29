import { statSync } from "node:fs";
import os from "node:os";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { attributedBodyText } from "./attributed-body";
import { ToolRefusal } from "./tool";

/**
 * Reading Messages' own history, `~/Library/Messages/chat.db`, read-only.
 * Messages' scripting can't read conversations, so the database is the one
 * way in, and macOS protects its folder: Instrument reads it only once the
 * person has let it in (`messagesAccessRefusal`).
 */

/** Where Messages keeps its history on this Mac. */
export const MESSAGES_DATABASE = "~/Library/Messages/chat.db";

/** The first macOS that lets a person add the Messages folder alone to an app. */
const FOLDER_GRANT_MACOS = [27, 3] as const;

/** Seconds from 1970 to 2001-01-01, where Apple's dates start. */
const APPLE_EPOCH = 978_307_200;

/** Reactions and other messages about a message, which are not messages of their own. */
const ABOUT_ANOTHER = "m.associated_message_type BETWEEN 2000 AND 3999";

const LINK = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;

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
    "macOS keeps Instrument out of the Messages folder, so it can't read past messages. Tell the person before trying anything else, screenshots or files included.";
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
  try {
    const database = new DatabaseSync(path, { readOnly: true });
    // A read of the schema is what fails when macOS refuses the file.
    database.prepare("SELECT 1 FROM message LIMIT 1").get();
    return database;
  } catch {
    throw new ToolRefusal(messagesAccessRefusal(macos));
  }
}

/**
 * An Apple date in SQL, as milliseconds since 2001: modern rows count
 * nanoseconds, past what a JavaScript number holds, and old ones seconds.
 */
function millisOf(column: string): string {
  return `(CASE WHEN ${column} > 100000000000 THEN ${column} / 1000000 ELSE ${column} * 1000 END)`;
}

/** Milliseconds since 2001, as `millisOf` reads a date, as local ISO with its offset. */
export function appleDate(value: unknown): null | string {
  if (typeof value !== "number" || value === 0) {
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
export function appleNanos(text: string, name: string): bigint {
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

/**
 * Whether a handle, as Messages stores it (`+16155550100`, an email), is
 * the one the agent named: an email by its lowercase spelling, a phone
 * number by its last ten digits, so `(615) 555-0100` finds `+16155550100`.
 */
export function isHandle(stored: string, named: string): boolean {
  if (named.includes("@") || stored.includes("@")) {
    return stored.trim().toLowerCase() === named.trim().toLowerCase();
  }
  const digits = (text: string) => text.replace(/\D/g, "").slice(-10);
  const wanted = digits(named);
  return wanted.length >= 7 && digits(stored) === wanted;
}

/** The web addresses in a message's text, each once. */
export function linksIn(text: string): string[] {
  return [...new Set(text.match(LINK) ?? [])];
}

/** The handles Messages has, by row, for matching the agent's spelling in code. */
function handlesNamed(database: DatabaseSync, named: string): number[] {
  return database
    .prepare("SELECT ROWID AS id, id AS handle FROM handle")
    .all()
    .filter((row) => isHandle(String(row.handle), named))
    .map((row) => Number(row.id));
}

export interface Conversation {
  /** The chat's id in Messages, which `search_messages` takes as `chat`. */
  id: number;
  lastMessage: null | string;
  messages: number;
  /** The group's name, where the person or a member gave it one. */
  name: null | string;
  participants: string[];
  service: null | string;
}

/** Conversations, most recently active first. */
export function listConversations(
  database: DatabaseSync,
  options: { handle?: string; limit: number; name?: string },
): Conversation[] {
  const where: string[] = [];
  const values: SQLInputValue[] = [];
  if (options.handle !== undefined) {
    const handles = handlesNamed(database, options.handle);
    if (handles.length === 0) {
      return [];
    }
    where.push(
      `c.ROWID IN (SELECT chat_id FROM chat_handle_join WHERE handle_id IN (${handles.map(() => "?").join(",")}))`,
    );
    values.push(...handles);
  }
  if (options.name !== undefined) {
    where.push("c.display_name LIKE ?");
    values.push(`%${options.name}%`);
  }
  values.push(options.limit);
  const rows = database
    .prepare(
      `SELECT c.ROWID AS id, c.display_name AS name, c.service_name AS service,
        (SELECT group_concat(h.id, char(31)) FROM chat_handle_join j JOIN handle h ON h.ROWID = j.handle_id WHERE j.chat_id = c.ROWID) AS participants,
        (SELECT ${millisOf("max(message_date)")} FROM chat_message_join WHERE chat_id = c.ROWID) AS last,
        (SELECT count(*) FROM chat_message_join WHERE chat_id = c.ROWID) AS messages
      FROM chat c
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY last IS NULL, last DESC
      LIMIT ?`,
    )
    .all(...values);
  return rows.map((row) => ({
    id: Number(row.id),
    lastMessage: appleDate(row.last),
    messages: Number(row.messages),
    name: typeof row.name === "string" && row.name !== "" ? row.name : null,
    participants:
      typeof row.participants === "string"
        ? row.participants.split("\u001f")
        : [],
    service: typeof row.service === "string" ? row.service : null,
  }));
}

export interface HistoryMessage {
  attachments: {
    file: null | string;
    mime: null | string;
    name: null | string;
  }[];
  chat: number | null;
  date: null | string;
  /** The handle that sent it, or `me`. */
  from: string;
  links: string[];
  text: string;
}

export interface MessageSearch {
  chat?: number;
  /** Only the person's own messages (true), or only others' (false). */
  fromMe?: boolean;
  handle?: string;
  limit: number;
  since?: string;
  text?: string;
  until?: string;
}

/** Messages newest first, their text read from `attributedBody` where the `text` column is empty. */
export function searchMessages(
  database: DatabaseSync,
  search: MessageSearch,
): HistoryMessage[] {
  const where = [`NOT (${ABOUT_ANOTHER})`, "m.item_type = 0"];
  const values: SQLInputValue[] = [];
  if (search.handle !== undefined) {
    const handles = handlesNamed(database, search.handle);
    if (handles.length === 0) {
      return [];
    }
    const marks = handles.map(() => "?").join(",");
    // A one-to-one chat with them holds the person's replies too, whose
    // handle is not theirs.
    where.push(
      `(m.handle_id IN (${marks}) OR cmj.chat_id IN (SELECT chat_id FROM chat_handle_join WHERE handle_id IN (${marks}) AND chat_id IN (SELECT chat_id FROM chat_handle_join GROUP BY chat_id HAVING count(*) = 1)))`,
    );
    values.push(...handles, ...handles);
  }
  if (search.chat !== undefined) {
    where.push("cmj.chat_id = ?");
    values.push(search.chat);
  }
  if (search.fromMe !== undefined) {
    where.push("m.is_from_me = ?");
    values.push(search.fromMe ? 1 : 0);
  }
  if (search.since !== undefined) {
    where.push("m.date >= ?");
    values.push(appleNanos(search.since, "since"));
  }
  if (search.until !== undefined) {
    where.push("m.date < ?");
    values.push(appleNanos(search.until, "until"));
  }
  const statement = database.prepare(
    `SELECT m.ROWID AS id, m.text, m.attributedBody AS body, ${millisOf("m.date")} AS date, m.is_from_me AS mine,
      h.id AS sender, cmj.chat_id AS chat
    FROM message m
    LEFT JOIN handle h ON h.ROWID = m.handle_id
    LEFT JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
    WHERE ${where.join(" AND ")}
    ORDER BY m.date DESC`,
  );
  const attachments = database.prepare(
    `SELECT a.filename AS file, a.mime_type AS mime, a.transfer_name AS name
    FROM message_attachment_join j JOIN attachment a ON a.ROWID = j.attachment_id
    WHERE j.message_id = ?`,
  );
  const wanted = search.text?.toLowerCase();
  const found: HistoryMessage[] = [];
  for (const row of statement.iterate(...values)) {
    const text =
      typeof row.text === "string" && row.text !== ""
        ? row.text.replaceAll("\uFFFC", "").trim()
        : row.body instanceof Uint8Array
          ? (attributedBodyText(row.body) ?? "")
          : "";
    if (wanted !== undefined && !text.toLowerCase().includes(wanted)) {
      continue;
    }
    found.push({
      attachments: attachments.all(Number(row.id)).map((file) => ({
        file: typeof file.file === "string" ? expandHome(file.file) : null,
        mime: typeof file.mime === "string" ? file.mime : null,
        name: typeof file.name === "string" ? file.name : null,
      })),
      chat: typeof row.chat === "number" ? row.chat : null,
      date: appleDate(row.date),
      from: row.mine === 1 ? "me" : String(row.sender ?? "unknown"),
      links: linksIn(text),
      text,
    });
    if (found.length >= search.limit) {
      break;
    }
  }
  return found;
}
