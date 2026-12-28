import { AsyncLocalStorage } from "node:async_hooks";

import { type ChatMessageSent } from "../../schemas/chat-message-sent";

const storage = new AsyncLocalStorage<ChatMessageSent[]>();

/**
 * Runs a bash call with `sent` collecting the messages its commands send to
 * other chats, recorded where each is sent, so the transcript shows them
 * without reading them out of the command.
 */
export function withChatMessagesSent<T>(
  sent: ChatMessageSent[],
  run: () => T,
): T {
  return storage.run(sent, run);
}

export function recordChatMessageSent(message: ChatMessageSent): void {
  storage.getStore()?.push(message);
}
