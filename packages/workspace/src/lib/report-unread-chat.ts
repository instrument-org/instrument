import { type ChatId } from "../schemas/chat-id";
import { chatTitle } from "./chat-info";
import { reportUnseenError } from "./reporter";

/** Reports that part of a chat's records could not be read, which leaves it out of the chat with no sign. */
export async function reportUnreadChat(error: Error, chatId: ChatId) {
  const title = await chatTitle(chatId).catch(() => undefined);
  reportUnseenError(error, {
    context: { area: "workspace" },
    shown: {
      body: "Some of it may be missing.",
      chatTitle: title,
      title: "Part of a chat couldn’t be read",
    },
  });
}
