import { stripMarkdown } from "@instrument-org/shared/strip-markdown";

import { type SessionMessage } from "../../schemas/session/message";
import { FILES_FENCE } from "../parse-files-block";
import { MESSAGE_FENCE, parseMessage } from "../parse-message";

/** How long a notification's body runs before it is cut. */
const MAX_NOTIFICATION_BODY_LENGTH = 200;

/** Text cut to the length a notification's body runs to, ending in an ellipsis when cut. */
function truncated(text: string): string {
  return text.length > MAX_NOTIFICATION_BODY_LENGTH
    ? `${text.slice(0, MAX_NOTIFICATION_BODY_LENGTH).trimEnd()}…`
    : text;
}

/**
 * A reply as a notification reads it: a files fence is a list of paths for
 * the app to draw as cards, so it goes; a message fence reads as the message
 * under its headers; and the rest loses its Markdown, since a notification
 * renders none, and its line breaks.
 */
export function notificationText(reply: string): string {
  const words = reply
    .replaceAll(FILES_FENCE, "")
    .replaceAll(MESSAGE_FENCE, (...match: unknown[]) => {
      const groups = match.at(-1) as { body?: string }; // named groups of MESSAGE_FENCE
      return parseMessage(groups.body ?? "").body;
    });
  return stripMarkdown(words).replaceAll(/\s+/g, " ").trim();
}

/** Text as one line of a notification: as it reads there, cut to a body's length. */
export function notificationLine(text: string): string {
  return truncated(notificationText(text));
}

/**
 * The last thing a turn said, from its text parts in order: the last that
 * still reads as something once its fences and Markdown go, so a preamble
 * before the work ("I'll compare the transcripts") gives way to the answer.
 */
export function finalReplyText(texts: string[]): string | undefined {
  const text = texts.map(notificationText).findLast((said) => said.length > 0);

  return text === undefined ? undefined : truncated(text);
}

/**
 * The text parts of the assistant messages since the last thing that woke
 * the chat, in order: what its last turn wrote, one message per step.
 */
export function latestTurnReplies(
  messages: readonly SessionMessage.WithParts[],
): string[] {
  const turnStart = messages.findLastIndex(
    (message) => message.role === "user",
  );
  return messages
    .slice(turnStart + 1)
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      ),
    );
}

/**
 * What a chat's turn ended on, as a notification reads it: the last words
 * of its replies (`latestTurnReplies`), since its last step may only act.
 * Nothing when the turn only acted.
 */
export function latestTurnText(
  messages: readonly SessionMessage.WithParts[],
): string | undefined {
  return finalReplyText(latestTurnReplies(messages));
}
