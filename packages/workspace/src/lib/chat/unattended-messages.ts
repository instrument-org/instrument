import ms from "ms";

import { type SessionMessage } from "../../schemas/session/message";
import { type ChatId } from "../../schemas/chat-id";
import { ChatReads } from "../chat-reads";
import { sessionOfChat } from "../record-folders";
import { isTypedByUser } from "../typed-by-user";

/**
 * How many messages from other chats a chat takes, with the person writing
 * nothing, before it sends none itself. Chats that answer one another, two or
 * several in a ring, each take one a round, so every such loop ends here
 * however slow its turns are. A chat that only sends is never held by it.
 */
export const UNATTENDED_MESSAGE_CAP = 20;

/** How far back they are counted, so a daily exchange of a few never adds up to the cap. */
const COUNTED_FOR_MS = ms("1 day");

/**
 * Whether `sender` has taken {@link UNATTENDED_MESSAGE_CAP} messages from
 * other chats since the person last wrote in it or in `to`, the chat it is
 * sending to. Read from the records, so a restart forgets none.
 */
export async function isSendingUnattended(
  sender: ChatId,
  to: ChatId,
): Promise<boolean> {
  const [own, theirs] = await Promise.all([userTurns(sender), userTurns(to)]);
  const personWroteAt = Math.max(
    0,
    ...[...own, ...theirs].filter(isTypedByUser).map(sentAt),
  );
  const since = Math.max(personWroteAt, Date.now() - COUNTED_FOR_MS);
  return (
    own.filter(
      (message) => sentAt(message) > since && isFromAnotherChat(message),
    ).length >= UNATTENDED_MESSAGE_CAP
  );
}

async function userTurns(chatId: ChatId): Promise<SessionMessage.WithParts[]> {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    return [];
  }
  const read = await ChatReads.history({ chatId, sessionId });
  if (read.isErr()) {
    throw read.error;
  }
  return read.value.messages.filter(({ role }) => role === "user");
}

const sentAt = (message: SessionMessage.WithParts) =>
  message.metadata.createdAt.getTime();

const isFromAnotherChat = (message: SessionMessage.WithParts) =>
  message.parts.some(
    (part) => part.type === "data-fromChat" && part.data.from !== undefined,
  );
