import { type ChatId } from "../../schemas/chat-id";
import { recordChanged } from "../record-changes";

/** How many checks each chat's last reply is under. */
const underCheck = new Map<ChatId, number>();

/**
 * Whether the chat's last reply is being checked for what it asks the person.
 * The chat list shows such a chat unread only once the check answers, so its
 * dot arrives in the color it stays.
 */
export function isReplyUnderCheck(chatId: ChatId): boolean {
  return underCheck.has(chatId);
}

/**
 * Runs a check of the chat's last reply (`isReplyUnderCheck`), and has the
 * chat's row read again once it ends. The chat is under check from the call
 * itself, before anything `check` waits on, so one started as the chat
 * settles is ahead of its unread mark.
 */
export async function whileReplyChecked<T>(
  chatId: ChatId,
  check: () => Promise<T>,
): Promise<T> {
  underCheck.set(chatId, (underCheck.get(chatId) ?? 0) + 1);
  try {
    return await check();
  } finally {
    const left = (underCheck.get(chatId) ?? 1) - 1;
    if (left > 0) {
      underCheck.set(chatId, left);
    } else {
      underCheck.delete(chatId);
      recordChanged(chatId, "agent");
    }
  }
}
