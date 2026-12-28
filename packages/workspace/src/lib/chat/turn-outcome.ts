import { type SessionMessage } from "../../schemas/session/message";
import { askedOnCard } from "../../tools/connect-app-output";
import { type TurnOutcome } from "../records/recorded-turns";

/**
 * How a turn that came to rest here ended, for the record of its end: from
 * whether a stop ended it, what it replied, oldest first, and the error that
 * kept it from going on, when one did.
 */
export function turnOutcome({
  error,
  replies,
  wasStopped,
}: {
  error: unknown;
  replies: readonly SessionMessage.WithParts[];
  wasStopped: boolean;
}): TurnOutcome {
  if (wasStopped) {
    return "stopped";
  }
  const last = replies.findLast(({ role }) => role === "assistant");
  if (
    last?.role !== "assistant" ||
    last.metadata.error !== undefined ||
    last.metadata.finishedAt === undefined ||
    last.metadata.finishReason === "error"
  ) {
    return "failed";
  }
  if (last.metadata.finishReason === "length") {
    return "limit";
  }
  if (putsUpCard(last)) {
    return "card";
  }
  // A last reply that asks for calls is a turn that handed its work to a
  // task, or one an error ended before its next request.
  return last.metadata.finishReason === "tool-calls" && error !== undefined
    ? "failed"
    : "finished";
}

/**
 * Whether a reply's calls put a card up for the person: a folder, app or tab
 * to allow, a question, an app to connect, files to choose. The turn ends on
 * it, and the answer begins the next.
 */
export function putsUpCard(reply: SessionMessage.WithParts): boolean {
  return reply.parts.some(
    (part) =>
      (part.type === "tool-ask_permission" &&
        part.state === "output-available" &&
        part.output.state === "asked") ||
      (part.type === "tool-choose" &&
        part.state === "output-available" &&
        "asked" in part.output) ||
      (part.type === "tool-pick_files" &&
        part.state === "output-available" &&
        part.output.state === "asked") ||
      (part.type === "tool-connect_app" &&
        part.state === "output-available" &&
        askedOnCard(part.output).length > 0) ||
      (part.type === "tool-bash" &&
        part.state === "output-available" &&
        (part.output.asks?.length ?? 0) > 0),
  );
}
