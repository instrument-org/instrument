import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { lastAssistantTextIn } from "./reply-excerpt";

/**
 * What an agent last wrote in a session, whole: in a task's, only what the
 * task wrote, never the chat's words it carries on from.
 */
export async function lastAssistantText({
  sessionId,
  chatId,
}: {
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<string | undefined> {
  const messages = await ChatReads.transcript({
    chatId,
    inherited: false,
    sessionId,
  });
  if (messages.isErr()) {
    return undefined;
  }
  return lastAssistantTextIn(messages.value);
}
