import { type Chat } from "./chats";

/** A chat at work, as main reads it to hold the computer awake and to say which turns a crash of the host cut off. */
export type ChatAtWork = Pick<Chat, "id" | "title"> & {
  /** All that works in it has long been waiting for the internet to come back (`waitsLongOffline`). */
  offline?: true;
};

/**
 * The chats at work (`Chat.working`), in the list's order, whatever their
 * status says: a chat waiting on a question is at work while a task of its
 * works.
 */
export function chatsAtWorkOf(chats: readonly Chat[]): ChatAtWork[] {
  return chats.flatMap(({ id, title, working }) =>
    working ? [{ id, title }] : [],
  );
}
