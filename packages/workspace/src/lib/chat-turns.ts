import { type ChatId } from "../schemas/chat-id";
import { createWriteQueue } from "./create-write-queue";

/**
 * One at a time for each chat: deleting it, putting it back, judging it
 * again, and removing it for good (`delete-chat.ts`,
 * `remove-deleted-chats.ts`), so none acts on an answer another has just
 * changed.
 */
export const onChatInTurn: <T>(
  id: ChatId,
  act: () => Promise<T>,
) => Promise<T> = createWriteQueue();
