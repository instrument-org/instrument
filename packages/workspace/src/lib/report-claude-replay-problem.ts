import { type ClaudeReplayProblem } from "@instrument-org/ai-gateway";
import { APP_NAME } from "@instrument-org/shared";

import { StoreId } from "../schemas/store-id";
import { chatTitle } from "./chat-info";
import { chatOfSession } from "./record-folders";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * Reports a Claude Code that does not read the history written for it. The
 * person hears of it only where Claude answered without some of the chat.
 */
export async function reportClaudeReplayProblem({
  data,
  error,
  leftOut,
  sessionId,
}: ClaudeReplayProblem) {
  await getWorkspaceConfig().reportUnseenError?.(error, {
    context: { area: "ai-gateway", data },
    shown: leftOut ? leftOutNotice(await titleOf(sessionId)) : undefined,
  });
}

/** What Help says of a reply Claude wrote without some of the chat. */
export function leftOutNotice(chat: string | undefined) {
  return {
    body: `One of its replies${chat ? ` in “${chat}”` : ""} was written without the whole chat, so check that reply before relying on it. A report helps the ${APP_NAME} team find out why.`,
    title: "Claude missed part of a chat",
  };
}

async function titleOf(sessionId: string | undefined) {
  const session = StoreId.SessionSchema.safeParse(sessionId);
  const chatId = session.success ? chatOfSession(session.data) : undefined;
  return chatId && (await chatTitle(chatId).catch(() => undefined));
}
