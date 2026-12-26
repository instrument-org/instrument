import { type ChatId } from "../schemas/chat-id";
import { versionMatches, workspaceTables } from "./workspace-db";

/**
 * When this computer first saw each chat another one deleted, by its own
 * clock, in `workspace.db`: what it counts a day from before it removes the
 * chat in that one's place (`remove-deleted-chats.ts`). A row lost only makes
 * it wait longer.
 */
const VERSION = 1;

const tables = workspaceTables((database) => {
  if (!versionMatches(database, "chats-seen-deleted", VERSION)) {
    database.exec("DROP TABLE IF EXISTS chats_seen_deleted");
  }
  database.exec(
    "CREATE TABLE IF NOT EXISTS chats_seen_deleted (chat TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT",
  );
  return {
    forget: database.prepare("DELETE FROM chats_seen_deleted WHERE chat = ?"),
    keep: database.prepare(
      "INSERT INTO chats_seen_deleted (chat, at) VALUES (?, ?) ON CONFLICT(chat) DO NOTHING",
    ),
    read: database.prepare("SELECT at FROM chats_seen_deleted WHERE chat = ?"),
  };
});

/** When this computer first saw a chat deleted, in ms: now, for one it had not. */
export function chatSeenDeleted(chat: ChatId): number {
  const now = Date.now();
  try {
    const row = tables()?.read.get(chat);
    if (typeof row?.at === "number") {
      return row.at;
    }
    tables()?.keep.run(chat, now);
    // A row that cannot be read only makes the wait longer.
  } catch {
    return now;
  }
  return now;
}

/** Forgets when a chat was seen deleted: it is listed again, or gone. */
export function forgetSeenDeleted(chat: ChatId): void {
  try {
    tables()?.forget.run(chat);
  } catch {
    // One left behind is read only if the chat is deleted again, and then a day early.
  }
}
