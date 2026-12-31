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

/**
 * A `message_summary_info` as macOS 15 writes one for an unsent message: a
 * binary plist of `{ rp: [0] }`, the parts taken back.
 */
const RETRACTED_SUMMARY = Buffer.concat([
  Buffer.from("bplist00"),
  // The dict, the key "rp", the array of part 0, and 0.
  Buffer.from([0xd1, 0x01, 0x02, 0x52, 0x72, 0x70, 0xa1, 0x03, 0x10, 0x00]),
  // Where each object starts.
  Buffer.from([0x08, 0x0b, 0x0e, 0x10]),
  // The trailer: offset and reference sizes, 4 objects, the top one 0, the table at 18.
  Buffer.from([0, 0, 0, 0, 0, 0, 1, 1]),
  Buffer.from([0, 0, 0, 0, 0, 0, 0, 4]),
  Buffer.from([0, 0, 0, 0, 0, 0, 0, 0]),
  Buffer.from([0, 0, 0, 0, 0, 0, 0, 18]),
]);

/** An ISO time as Messages stores a date: nanoseconds since 2001. */
function appleNanosOf(iso: string): bigint {
  return (
    BigInt(Math.round(Date.parse(iso) / 1000 - APPLE_EPOCH)) * 1_000_000_000n
  );
}

/** The columns of `message` that macOS added in later releases, left out of an older database. */
const NEWER_COLUMNS = [
  "date_edited INTEGER DEFAULT 0",
  "date_retracted INTEGER DEFAULT 0",
  "thread_originator_guid TEXT",
  "associated_message_emoji TEXT",
  "message_summary_info BLOB",
];

/** The tables and columns of Messages' `chat.db` that its reader reads. */
function schema(older: boolean): string {
  const message = [
    "ROWID INTEGER PRIMARY KEY AUTOINCREMENT",
    "guid TEXT UNIQUE NOT NULL",
    "text TEXT",
    "attributedBody BLOB",
    "handle_id INTEGER DEFAULT 0",
    "date INTEGER",
    "date_read INTEGER DEFAULT 0",
    "date_delivered INTEGER DEFAULT 0",
    "is_from_me INTEGER DEFAULT 0",
    "is_sent INTEGER DEFAULT 0",
    "is_delivered INTEGER DEFAULT 0",
    "error INTEGER DEFAULT 0",
    "is_read INTEGER DEFAULT 0",
    "is_audio_message INTEGER DEFAULT 0",
    "service TEXT",
    "item_type INTEGER DEFAULT 0",
    "associated_message_guid TEXT",
    "associated_message_type INTEGER DEFAULT 0",
    "cache_has_attachments INTEGER DEFAULT 0",
    ...(older ? [] : NEWER_COLUMNS),
  ];
  return `
CREATE TABLE handle (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, service TEXT NOT NULL);
CREATE TABLE chat (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, style INTEGER, chat_identifier TEXT, service_name TEXT, display_name TEXT);
CREATE TABLE message (${message.join(", ")});
CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER DEFAULT 0, PRIMARY KEY (chat_id, message_id));
CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER, UNIQUE (chat_id, handle_id));
CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, filename TEXT, mime_type TEXT, transfer_name TEXT, total_bytes INTEGER DEFAULT 0);
CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER, UNIQUE (message_id, attachment_id));
${older ? "" : "CREATE TABLE chat_recoverable_message_join (chat_id INTEGER, message_id INTEGER, delete_date INTEGER, ck_sync_state INTEGER DEFAULT 0, PRIMARY KEY (chat_id, message_id));"}
`;
}

export interface FixtureMessage {
  at: string;
  /** Attachments by file path, mime type and name. */
  attachments?: { file: string; mime: string; name: string }[];
  audio?: boolean;
  /** The text kept only in `attributedBody`, as most messages on recent macOS are. */
  body?: string;
  chat: number;
  /** In Recently Deleted: out of its chat, kept for recovery. */
  deleted?: boolean;
  edited?: boolean;
  /** Messages' error for a send that failed. */
  error?: number;
  /** The sender's handle row, or undefined for the person's own message. */
  from?: number;
  /** A reaction to the message at this row: its type (2000 loved, 3000 a love taken back), and an emoji for 2006. */
  reaction?: { emoji?: string; to: number; type: number };
  /** When it was read: the person reading someone's, or someone reading the person's. */
  read?: string;
  /** The row of the message this one answers inline. */
  replyTo?: number;
  /** What it went by, `iMessage` where none is given. */
  service?: "RCS" | "SMS";
  text?: string;
  /** Unsent, as `date_retracted` records it, or as macOS 15 does, by `rp` in `message_summary_info` alone. */
  unsent?: "summary" | boolean;
}

/**
 * A `chat.db` at `file`, in Messages' own WAL mode, with the handles, chats
 * (each its handle rows and display name) and messages given. Rows are
 * numbered from 1 in the order given; `older` leaves out the columns later
 * macOS added.
 */
export function writeMessagesDatabase(
  file: string,
  fixture: {
    /** `service` is what a chat began as, which Messages never changes. */
    chats: { handles: number[]; name?: string; service?: "SMS" }[];
    handles: string[];
    messages: FixtureMessage[];
    older?: boolean;
  },
): void {
  const older = fixture.older === true;
  const database = new DatabaseSync(file);
  database.exec("PRAGMA journal_mode = WAL");
  database.exec(schema(older));
  for (const handle of fixture.handles) {
    database
      .prepare("INSERT INTO handle (id, service) VALUES (?, 'iMessage')")
      .run(handle);
  }
  fixture.chats.forEach((chat, index) => {
    database
      .prepare(
        "INSERT INTO chat (guid, style, service_name, display_name) VALUES (?, ?, ?, ?)",
      )
      .run(
        `chat${index + 1}`,
        chat.handles.length > 1 ? 43 : 45,
        chat.service ?? "iMessage",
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
    const values: Record<string, null | number | bigint | string | Uint8Array> =
      {
        associated_message_guid:
          message.reaction === undefined ? null : `p:0/m${message.reaction.to}`,
        associated_message_type: message.reaction?.type ?? 0,
        attributedBody:
          message.body === undefined ? null : attributedBody(message.body),
        cache_has_attachments: message.attachments ? 1 : 0,
        date,
        date_read: message.read === undefined ? 0 : appleNanosOf(message.read),
        error: message.error ?? 0,
        guid: `m${id}`,
        handle_id: message.from ?? 0,
        is_audio_message: message.audio ? 1 : 0,
        is_from_me: message.from === undefined ? 1 : 0,
        is_read: message.read === undefined ? 0 : 1,
        service: message.service ?? "iMessage",
        text: message.text ?? null,
        ...(!older && {
          associated_message_emoji: message.reaction?.emoji ?? null,
          date_edited: message.edited ? date + 60_000_000_000n : 0,
          date_retracted: message.unsent === true ? date + 60_000_000_000n : 0,
          message_summary_info:
            message.unsent === "summary" ? RETRACTED_SUMMARY : null,
          thread_originator_guid:
            message.replyTo === undefined ? null : `m${message.replyTo}`,
        }),
      };
    const names = Object.keys(values);
    database
      .prepare(
        `INSERT INTO message (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      )
      .run(...Object.values(values));
    // An older database has no Recently Deleted: a deleted message is gone.
    if (!(message.deleted && older)) {
      database
        .prepare(
          message.deleted
            ? "INSERT INTO chat_recoverable_message_join (chat_id, message_id, delete_date) VALUES (?, ?, ?)"
            : "INSERT INTO chat_message_join VALUES (?, ?, ?)",
        )
        .run(message.chat, id, date);
    }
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
