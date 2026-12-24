import { APP_NAME } from "@instrument-org/shared";

import { type ChatId } from "../schemas/chat-id";
import { chatTitle } from "./chat-info";
import { getWorkspaceConfig } from "./workspace-config";

/** Reports that part of a chat's records could not be read, which leaves it out of the chat with no sign. */
export async function reportUnreadChat(error: Error, chatId: ChatId) {
  const title = await chatTitle(chatId).catch(() => undefined);
  await getWorkspaceConfig().reportUnseenError?.(error, {
    context: { area: "workspace" },
    shown: {
      body: `Some of ${title ? `“${title}”` : "its messages"} may be missing. A report helps the ${APP_NAME} team find out why.`,
      title: "Part of a chat couldn’t be read",
    },
  });
}
