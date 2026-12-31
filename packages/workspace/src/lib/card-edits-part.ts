import { type ChatId } from "../schemas/chat-id";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type StoreId } from "../schemas/store-id";
import { ChatReads } from "./chat-reads";
import { sessionRole } from "./chat/children";
import { messageCardKey, messageCardStates } from "./message-card-states";
import { type SessionHistory } from "./records/fold";

type EditedMessage = SessionMessageDataPart.EditedMessage;

/**
 * The message cards the person edited or put back since the agent was last
 * told how each reads, for a message that starts a turn of the chat, whoever
 * wrote it. Leaves out those the message presses a button on, which carries
 * their words, and those the person took out of it.
 */
export async function untoldCardEdits({
  chatId,
  history,
  leftOut = [],
  pressing,
  sessionId,
}: {
  chatId: ChatId;
  history: Pick<SessionHistory, "messages" | "stops">;
  leftOut?: readonly EditedMessage["card"][] | undefined;
  pressing?: SessionMessageDataPart.MessageActionDataPart | undefined;
  sessionId: StoreId.Session;
}): Promise<EditedMessage[]> {
  if (sessionRole(chatId, sessionId) !== "chat") {
    return [];
  }
  const cardEdits = await ChatReads.cardEdits({ chatId, sessionId }).unwrapOr(
    [],
  );
  if (cardEdits.length === 0) {
    return [];
  }
  const without = new Set(
    [...leftOut, ...(pressing?.messages ?? []).map(({ card }) => card)].map(
      messageCardKey,
    ),
  );
  return messageCardStates(history)
    .untold(cardEdits)
    .filter(({ card }) => !without.has(messageCardKey(card)));
}

/** What was on screen with the edited cards on it, or nothing where there is neither. */
export function viewingWithEdits(
  viewing: SessionMessageDataPart.ViewContextDataPart | undefined,
  editedMessages: EditedMessage[],
): SessionMessageDataPart.ViewContextDataPart | undefined {
  return editedMessages.length === 0
    ? viewing
    : { ...(viewing ?? { screen: "conversation" }), editedMessages };
}
