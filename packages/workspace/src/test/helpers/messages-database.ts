import { DatabaseSync } from "node:sqlite";

/** Seconds from 1970 to 2001-01-01, where Apple's dates start. */
const APPLE_EPOCH = 978_307_200;

/** The length as a typedstream integer writes it. */
function lengthBytes(length: number): number[] {
  if (length < 0x80) {
    return [length];
  }
  if (length <= 0xffff) {
    return [0x81, length & 0xff, length >> 8];
  }
  return [
    0x82,
    length & 0xff,
    (length >> 8) & 0xff,
    (length >> 16) & 0xff,
    length >>> 24,
  ];
}

/** An `attributedBody` shaped as Messages writes one, around `text`. */
export function attributedBody(text: string): Uint8Array {
  const utf8 = Buffer.from(text, "utf8");
  return Buffer.concat([
    Buffer.from([0x04, 0x0b]),
    Buffer.from("streamtyped"),
    Buffer.from([0x81, 0xe8, 0x03, 0x84, 0x01, 0x40, 0x84, 0x84, 0x84]),
    Buffer.from("NSMutableAttributedString"),
    Buffer.from([0x00, 0x84, 0x84]),
    Buffer.from("NSAttributedString"),
    Buffer.from([0x00, 0x84, 0x84]),
    Buffer.from("NSObject"),
    Buffer.from([0x00, 0x85, 0x92, 0x84, 0x84, 0x84]),
    Buffer.from("NSString"),
    Buffer.from([0x01, 0x94, 0x84, 0x01, 0x2b]),
    Buffer.from(lengthBytes(utf8.length)),
    utf8,
    Buffer.from([0x86, 0x84, 0x02, 0x69, 0x49, 0x01]),
  ]);
}

/** An ISO time as Messages stores a date: nanoseconds since 2001. */
export function appleNanosOf(iso: string): bigint {
  return (
    BigInt(Math.round(Date.parse(iso) / 1000 - APPLE_EPOCH)) * 1_000_000_000n
  );
}

/** The tables and columns of Messages' `chat.db` that its reader reads. */
const SCHEMA = `
CREATE TABLE handle (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, service TEXT NOT NULL);
CREATE TABLE chat (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, style INTEGER, chat_identifier TEXT, service_name TEXT, display_name TEXT);
CREATE TABLE message (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, text TEXT, attributedBody BLOB, handle_id INTEGER DEFAULT 0, date INTEGER, is_from_me INTEGER DEFAULT 0, item_type INTEGER DEFAULT 0, associated_message_type INTEGER DEFAULT 0, cache_has_attachments INTEGER DEFAULT 0);
CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER DEFAULT 0, PRIMARY KEY (chat_id, message_id));
CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER, UNIQUE (chat_id, handle_id));
CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, filename TEXT, mime_type TEXT, transfer_name TEXT, total_bytes INTEGER DEFAULT 0);
CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER, UNIQUE (message_id, attachment_id));
`;

export interface FixtureMessage {
  /** Attachments by file path, mime type and name. */
  attachments?: { file: string; mime: string; name: string }[];
  /** The text kept only in `attributedBody`, as most messages on recent macOS are. */
  body?: string;
  chat: number;
  /** A reaction to another message. */
  reaction?: boolean;
  at: string;
  /** The sender's handle row, or undefined for the person's own message. */
  from?: number;
  text?: string;
}

/**
 * A `chat.db` at `file`, in Messages' own WAL mode, with the handles, chats
 * (each its handle rows and display name) and messages given. Rows are
 * numbered from 1 in the order given.
 */
export function writeMessagesDatabase(
  file: string,
  fixture: {
    chats: { handles: number[]; name?: string }[];
    handles: string[];
    messages: FixtureMessage[];
  },
): void {
  const database = new DatabaseSync(file);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec(SCHEMA);
  for (const handle of fixture.handles) {
    database
      .prepare("INSERT INTO handle (id, service) VALUES (?, 'iMessage')")
      .run(handle);
  }
  fixture.chats.forEach((chat, index) => {
    database
      .prepare(
        "INSERT INTO chat (guid, style, service_name, display_name) VALUES (?, ?, 'iMessage', ?)",
      )
      .run(
        `chat${index + 1}`,
        chat.handles.length > 1 ? 43 : 45,
        chat.name ?? "",
      );
    for (const handle of chat.handles) {
      database
        .prepare("INSERT INTO chat_handle_join VALUES (?, ?)")
        .run(index + 1, handle);
    }
  });
  fixture.messages.forEach((message, index) => {
    const id = index + 1;
    const date = appleNanosOf(message.at);
    database
      .prepare(
        "INSERT INTO message (guid, text, attributedBody, handle_id, date, is_from_me, associated_message_type, cache_has_attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        `m${id}`,
        message.text ?? null,
        message.body === undefined ? null : attributedBody(message.body),
        message.from ?? 0,
        date,
        message.from === undefined ? 1 : 0,
        message.reaction ? 2000 : 0,
        message.attachments ? 1 : 0,
      );
    database
      .prepare("INSERT INTO chat_message_join VALUES (?, ?, ?)")
      .run(message.chat, id, date);
    for (const attachment of message.attachments ?? []) {
      const { lastInsertRowid } = database
        .prepare(
          "INSERT INTO attachment (guid, filename, mime_type, transfer_name) VALUES (?, ?, ?, ?)",
        )
        .run(`a${id}`, attachment.file, attachment.mime, attachment.name);
      database
        .prepare("INSERT INTO message_attachment_join VALUES (?, ?)")
        .run(id, lastInsertRowid);
    }
  });
  database.close();
}
