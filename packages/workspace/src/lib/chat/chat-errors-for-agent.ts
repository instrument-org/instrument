import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { isToolPart } from "../is-tool-part";
import { type ReplyError } from "../transcript/reply-errors";
import { chatForAgentText } from "./chat-for-agent";
import { chatPlaces } from "./chat-places";

/** The most of one input, output or error that is copied; the records have the rest. */
const COPIED_CHARS = 8000;

function copied(value: unknown): string {
  const text =
    typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return text.length > COPIED_CHARS
    ? `${text.slice(0, COPIED_CHARS)}\n[cut at ${COPIED_CHARS} characters]`
    : text;
}

/**
 * What the person pastes to another agent about the errors behind one reply:
 * each one whole, by its call or its request, and then where the chat is.
 */
export async function chatErrorsForAgentText({
  errors,
  id,
  sessionId,
}: {
  errors: readonly Pick<ReplyError, "messageId" | "partId" | "title">[];
  id: ChatId;
  sessionId: StoreId.Session;
}): Promise<string> {
  const read = await ChatReads.transcript({
    chatId: id,
    earlierVersions: true,
    only: new Set(errors.map((error) => error.messageId)),
    sessionId,
  });
  if (read.isErr()) {
    throw read.error;
  }
  const blocks = errors.map(({ messageId, partId, title }, index) => {
    const heading = `${index + 1}. ${title}`;
    const message = read.value.find((each) => each.id === messageId);
    if (partId === undefined) {
      return [
        heading,
        `Request: message ${messageId}`,
        ...(message?.role === "assistant" && message.metadata.error
          ? [`Error: ${copied(message.metadata.error)}`]
          : []),
      ].join("\n");
    }
    const part = message?.parts.find((each) => each.metadata.id === partId);
    return [
      heading,
      `Call: part ${partId} of message ${messageId}`,
      ...(part && isToolPart(part)
        ? [
            `Tool: ${part.type.replace("tool-", "")}`,
            `Input: ${copied(part.input)}`,
            ...(part.state === "output-error"
              ? [`Error: ${copied(part.errorText)}`]
              : []),
            ...(part.state === "output-available"
              ? [`Output: ${copied(part.output)}`]
              : []),
          ]
        : []),
    ].join("\n");
  });
  return [
    `${errors.length === 1 ? "This error" : `These ${errors.length} errors`} happened behind one reply in the chat described below. Find the cause of each.`,
    ...blocks,
    chatForAgentText(await chatPlaces(id)),
  ].join("\n\n");
}
