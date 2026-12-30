import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { isToolPart } from "../is-tool-part";
import { isTypedByUser } from "../typed-by-user";
import { joinedMidTurn } from "./mid-turn";

/**
 * The messages a Stop pressed now would take back, oldest first, with what
 * goes with them: those the person typed since the model last answered.
 *
 * Answered is any words or any tool call in a reply; reasoning alone is not,
 * since nothing of it stays on screen. That is the message that started the
 * turn, when nothing answered it yet, and the ones queued behind it. A
 * message that joined a turn already at work stays, since the agent read it
 * and its Stop ends more than that message. A note the app wrote (a task
 * finishing, a sign-in) is no answer and stays where it is, and so does what
 * the app told the agent as the chat began.
 */
export function unansweredMessages(
  history: readonly SessionMessage.WithParts[],
  sessionId: StoreId.Session,
):
  | undefined
  | {
      messages: SessionMessage.UserWithParts[];
      takesOut: StoreId.Message[];
    } {
  const own = history.filter(
    (message) => message.metadata.sessionId === sessionId,
  );
  const answeredAt = own.findLastIndex(
    (message) =>
      message.role === "assistant" &&
      message.parts.some(
        (part) =>
          isToolPart(part) || (part.type === "text" && part.text.trim() !== ""),
      ),
  );
  const since = own.slice(answeredAt + 1);
  const typed = since.filter(
    (message): message is SessionMessage.UserWithParts =>
      message.role === "user" && isTypedByUser(message),
  );
  const messages = typed.filter((message) => !joinedMidTurn(message));
  const [first] = messages;
  if (first === undefined) {
    return undefined;
  }
  return {
    messages,
    takesOut: since
      .slice(since.indexOf(first))
      .filter(
        (each) =>
          each.role === "assistant" ||
          messages.some((message) => message === each),
      )
      .map(({ id }) => id),
  };
}
