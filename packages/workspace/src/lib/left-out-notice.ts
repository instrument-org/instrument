import { type ChatId } from "../schemas/chat-id";

/** What Help says of a reply Claude wrote without some of the chat. */
export function leftOutNotice(
  chat: { id: ChatId; title: string | undefined } | undefined,
) {
  return {
    body: `One of its replies${chat?.title ? ` in “${chat.title}”` : ""} was written without the whole chat, so check that reply before relying on it.`,
    chatId: chat?.id,
    evenIfSent: true,
    title: "Claude missed part of a chat",
  };
}
