import { CLIENT_SESSION_ID_HEADER } from "@instrument-org/ai-gateway";

import { type ChatId } from "../schemas/chat-id";
import { wasPrivateChat } from "./record-folders";

/**
 * The session a request names outside this computer, to the model's
 * provider and to Instrument's API (the client session header, a search's
 * usage): the one given, or none for a private chat's, which nothing that
 * outlives the private session may be filed under.
 */
export function sessionNamedOutside<Session extends string>(
  chatId: ChatId,
  sessionId: Session,
): Session | undefined {
  return wasPrivateChat(chatId) ? undefined : sessionId;
}

/** The client session header a request goes out with, none for a private chat's. */
export function sessionIdHeader(
  chatId: ChatId,
  sessionId: string,
): Record<string, string> {
  const named = sessionNamedOutside(chatId, sessionId);
  return named === undefined ? {} : { [CLIENT_SESSION_ID_HEADER]: named };
}
