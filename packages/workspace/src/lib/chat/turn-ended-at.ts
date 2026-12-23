import { type SessionMessage } from "../../schemas/session/message";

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
