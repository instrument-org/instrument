import { AsyncLocalStorage } from "node:async_hooks";

import { type ChatMessageSent } from "../../schemas/chat-message-sent";

const storage = new AsyncLocalStorage<(message: ChatMessageSent) => void>();

/**
 * Runs a bash call with `onSent` told of each message its commands send to
 * other chats, as it is sent, so the transcript shows them without reading
 * them out of the command.
 */
export function withChatMessagesSent<T>(
  onSent: (message: ChatMessageSent) => void,
  run: () => T,
): T {
  return storage.run(onSent, run);
}

export function recordChatMessageSent(message: ChatMessageSent): void {
  storage.getStore()?.(message);
}
