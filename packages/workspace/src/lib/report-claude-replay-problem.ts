import { type ClaudeReplayProblem } from "@instrument-org/ai-gateway";

import { type ChatId } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { chatTitle } from "./chat-info";
import { leftOutNotice } from "./left-out-notice";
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
  const chatId = chatOf(sessionId);
  getWorkspaceConfig().reportUnseenError?.(error, {
    context: { area: "ai-gateway", data },
    shown: leftOut
      ? leftOutNotice(
          chatId && {
            id: chatId,
            title: await chatTitle(chatId).catch(() => undefined),
          },
        )
      : undefined,
  });
}

function chatOf(sessionId: string | undefined): ChatId | undefined {
  const session = StoreId.SessionSchema.safeParse(sessionId);
  return session.success ? chatOfSession(session.data) : undefined;
}
