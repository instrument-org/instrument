import { type SessionMessage } from "../schemas/session/message";
import { SessionMessageDataPart } from "../schemas/session/message-data-part";

/**
 * Whether a message is the user's own words rather than a note the harness
 * wrote for the agent (a task finishing, an app changing, a background
 * process ending, a sign-in it waited on, the chat a branch came from) or
 * words the chat wrote to one of its tasks, as each part's kind says
 * (`SessionMessageDataPart.KINDS`). An app change carried on what the user
 * wrote leaves it theirs.
 */
export function isTypedByUser(message: SessionMessage.WithParts): boolean {
  return !message.parts.some((part) => {
    if (part.type === "data-appEvent" && part.data.carried) {
      return false;
    }
    const author = SessionMessageDataPart.kindOf(part.type)?.author;
    return author === "app" || author === "chat";
  });
}
