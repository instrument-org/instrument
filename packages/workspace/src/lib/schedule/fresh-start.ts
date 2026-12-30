import { type SessionMessage } from "../../schemas/session/message";
import { isCacheCold } from "../session-baseline";
import { runStartedBy } from "./late-run";

/**
 * How many times over the window's first request it has to have grown for a run
 * to start fresh: at two, what built up since is as large as the prompt, tools
 * and carried messages every request opens with, so the run would read its own
 * past for half of what it reads.
 */
const GROWN_LONG_RATIO = 2;

/**
 * Whether the turn about to be sent is a run of the chat's schedule that
 * starts in a fresh window: the run itself, never a nudge of one or a message
 * the person wrote; long enough after the last reply that the provider's cache
 * is gone; and in a window grown to `GROWN_LONG_RATIO` times its first
 * request. Both sizes are counts the provider reported, so a chat whose
 * provider reports none never starts one.
 */
export function runStartsFresh({
  messages,
  tokens,
}: {
  /** The session's messages since the last boundary, oldest first. */
  messages: readonly SessionMessage.WithParts[];
  /** What the newest request in the window held, as reported. */
  tokens: number | undefined;
}): boolean {
  const newest = messages.at(-1);
  if (
    newest === undefined ||
    runStartedBy(newest) === undefined ||
    !isCacheCold(messages)
  ) {
    return false;
  }
  const first = messages.flatMap((message) =>
    message.role === "assistant"
      ? (message.metadata.usage?.inputTokens ?? [])
      : [],
  )[0];
  return (
    first !== undefined &&
    tokens !== undefined &&
    tokens >= first * GROWN_LONG_RATIO
  );
}
