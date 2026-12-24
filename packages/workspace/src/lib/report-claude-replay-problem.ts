import { type ClaudeReplayProblem } from "@instrument-org/ai-gateway";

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
  getWorkspaceConfig().reportUnseenError?.(error, {
    context: { area: "ai-gateway", data },
    shown: leftOut ? leftOutNotice(await titleOf(sessionId)) : undefined,
  });
}

async function titleOf(sessionId: string | undefined) {
  const session = StoreId.SessionSchema.safeParse(sessionId);
  const chatId = session.success ? chatOfSession(session.data) : undefined;
  return chatId && (await chatTitle(chatId).catch(() => undefined));
}
