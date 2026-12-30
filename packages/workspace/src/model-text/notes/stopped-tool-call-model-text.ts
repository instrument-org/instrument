import {
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  RESTARTED_TOOL_CALL_ERROR_TEXT,
  STOPPED_TOOL_CALL_ERROR_TEXT,
  SUPERSEDED_TOOL_CALL_ERROR_TEXT,
  TIMED_OUT_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { isToolPart } from "../../lib/is-tool-part";

const CUT_OFF = new Set([
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  RESTARTED_TOOL_CALL_ERROR_TEXT,
  STOPPED_TOOL_CALL_ERROR_TEXT,
  SUPERSEDED_TOOL_CALL_ERROR_TEXT,
  // The same sentence as older builds stored it.
  "This action was interrupted by a newer message from the user, and may not have finished.",
  TIMED_OUT_TOOL_CALL_ERROR_TEXT,
]);

/** A request for a video is seen through whatever becomes of the call that made it. */
const VIDEO_SEEN_THROUGH =
  "The provider may be making the video all the same, and charging for it: if it took the request, you are woken with the file. Do not ask for it again unless the user says to, knowing they may pay twice.";

/**
 * A call that was cut off, as the model reads it: where a stop did it, who
 * stopped it, and that a stop is a decision rather than a failure to retry.
 * The stored words are the person's ("stopped by you"), which a model reading
 * "you" as itself, or as nobody in particular, took as leave to run the call
 * again on the user's next message, however unrelated. Any other part passes
 * through.
 */
export function withStoppedToolCallModelText(
  part: SessionMessagePart.Type,
): SessionMessagePart.Type {
  if (
    !isToolPart(part) ||
    part.state !== "output-error" ||
    !CUT_OFF.has(part.errorText)
  ) {
    return part;
  }
  const stopped =
    part.errorText !== STOPPED_TOOL_CALL_ERROR_TEXT
      ? part.errorText
      : part.metadata.stoppedBy === "agent"
        ? "The conversation that started this task stopped this. Do not run it again unless it asks."
        : "The user stopped this. Do not run it again unless they ask.";
  return {
    ...part,
    errorText:
      part.type === "tool-generate_video"
        ? `${stopped} ${VIDEO_SEEN_THROUGH}`
        : stopped,
  };
}

/**
 * A call of ours the record left without a result, answered as the model
 * reads it: a request needs every call answered, and leaving the call out
 * would lose the model's record of having made it. Only a turn that ended
 * without settling its calls leaves one (stopped outright, or a process
 * that is gone), and the answer says so; or one still under way on another
 * computer, `computer` by its name, whose result has not arrived. A call the
 * output limit cut off is never one of these: the request answers it as it
 * ends. A call the provider ran is the provider's to answer, so it passes
 * through, as does every other part.
 */
export function withUnansweredToolCallResult(
  part: SessionMessagePart.Type,
  computer?: string,
): SessionMessagePart.Type {
  if (
    !isToolPart(part) ||
    part.providerExecuted === true ||
    (part.state !== "input-available" && part.state !== "input-streaming")
  ) {
    return part;
  }
  return SessionMessagePart.coerce({
    ...part,
    errorText:
      computer === undefined
        ? "This call was stopped before it returned: it never ran, or was interrupted while it ran."
        : `This call was made on ${computer}, another of the user's computers, and its result has not reached this one. It may have finished there, or still be running. Do not make it again without checking whether it took effect.`,
    state: "output-error",
  });
}
