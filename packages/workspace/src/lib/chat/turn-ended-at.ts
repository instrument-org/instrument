import { type AskRecord } from "../../schemas/ask";
import { type SessionMessage } from "../../schemas/session/message";
import { isToolPart } from "../is-tool-part";

/**
 * When a session's latest turn ended, as its records say: its last message
 * is the agent's, finished on anything but a tool call, or a stop came after
 * the turn's message. None while the turn runs or before one started. The
 * session's baseline (`session-context`) is neither: a chat's first turn
 * writes it after its reply's id was taken, so it sorts after the reply.
 */
export function turnEndedAt(
  messages: readonly SessionMessage.WithParts[],
  stopped: { at: Date } | undefined,
): Date | undefined {
  const last = messages.findLast(({ role }) => role !== "session-context");
  if (!last) {
    return undefined;
  }
  const turnStart = messages.findLast((message) => message.role === "user");
  if (
    stopped &&
    (turnStart === undefined || stopped.at >= turnStart.metadata.createdAt)
  ) {
    return stopped.at;
  }
  if (
    last.role === "assistant" &&
    last.metadata.finishedAt !== undefined &&
    (last.metadata.finishReason !== "tool-calls" ||
      last.metadata.error !== undefined)
  ) {
    return last.metadata.finishedAt;
  }
  return undefined;
}

/**
 * Whether a session's latest turn is at rest on a card it put up (a question,
 * a sign-in or files to choose): its last step is finished, every call of it answered, and
 * the card's computer still has it open. Nothing runs until that computer
 * hears the answer, though the records have no end of the turn. A permission
 * card is not one: the call it is about is still under way.
 */
export function restsOnCard(
  messages: readonly SessionMessage.WithParts[],
  asks: readonly AskRecord[],
): boolean {
  const last = messages.findLast(({ role }) => role !== "session-context");
  if (last?.role !== "assistant" || last.metadata.finishedAt === undefined) {
    return false;
  }
  return (
    last.parts
      .filter(isToolPart)
      .every(
        ({ state }) => state === "output-available" || state === "output-error",
      ) &&
    asks.some(
      (ask) =>
        (ask.kind === "pick" ||
          ask.kind === "sign-in" ||
          (ask.kind === "question" && ask.held !== true)) &&
        ask.stage.is === "open" &&
        ask.messageId === last.id,
    )
  );
}
