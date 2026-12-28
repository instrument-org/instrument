import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";

/**
 * Whether the person saw only a summary of what the agent wrote before the
 * question card this reply is putting up. False once the turn has sent them
 * something with `send_to_user`, and once a card in it was turned back for
 * this, so a turn is held up over it at most once.
 */
export async function hasUnreadLeadIn({
  chatId,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<boolean> {
  const history = await ChatReads.history({ chatId, sessionId });
  return history.isOk() && leadInUnread(history.value.messages, messageId);
}

export function leadInUnread(
  messages: readonly SessionMessage.WithParts[],
  messageId: StoreId.Message,
): boolean {
  const turn = messages.slice(
    messages.findLastIndex((message) => message.role === "user") + 1,
  );
  const parts = turn.flatMap((message) => message.parts);
  return (
    turn.some(
      (message) =>
        message.id === messageId && message.parts.some(isSummarizedText),
    ) &&
    !parts.some(
      (part) =>
        (part.type === "text" && part.metadata.sentBy !== undefined) ||
        (part.type === "tool-choose" && part.state === "output-error"),
    )
  );
}

/**
 * Whether words of the agent's are Anthropic's summary of what it wrote. The
 * Claude account's provider signs a text part only when Claude returned it as
 * a thinking block, whose readable text is always a summary.
 */
function isSummarizedText(part: SessionMessagePart.Type): boolean {
  return (
    part.type === "text" &&
    part.providerMetadata?.[CLAUDE_ACCOUNT_PROVIDER_CONFIG.type]?.signature !==
      undefined
  );
}
