import { isEqual } from "radashi";

import { type ChatAtWork, chatsAtWorkOf } from "./chats-at-work";
import { liveChatList } from "./live-chat-list";

/**
 * The chats at work (`chatsAtWorkOf`), whole at first and again only when
 * they change, until `signal` aborts.
 */
export async function* liveChatsAtWork(
  signal: AbortSignal | undefined,
): AsyncGenerator<ChatAtWork[]> {
  let sent: ChatAtWork[] | undefined;
  for await (const chats of liveChatList(signal)) {
    const atWork = chatsAtWorkOf(chats);
    if (sent === undefined || !isEqual(sent, atWork)) {
      sent = atWork;
      yield atWork;
    }
  }
}
