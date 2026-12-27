import { type SessionMessage } from "../../schemas/session/message";
import { ChatReads } from "../chat-reads";
import { type SessionTurn } from "../records/session-turns";
import { ownMessages, type SessionRef } from "./activity";
import { lastAssistantTextIn } from "./reply-excerpt";

/**
 * A session's messages, less its replies where its latest turn is over and
 * left none, as one stopped before it wrote anything does: what an earlier
 * turn said is not how that one went.
 */
export function withoutEarlierReplies(
  messages: SessionMessage.WithParts[],
  turns: readonly SessionTurn[],
): SessionMessage.WithParts[] {
  const latest = turns.at(-1);
  return latest?.standing === "over" && latest.replies.length === 0
    ? messages.filter(({ role }) => role !== "assistant")
    : messages;
}

/** A session's own messages (`ownMessages`), read for how its latest turn went (`withoutEarlierReplies`). */
export async function latestTurnMessages(
  ref: SessionRef,
): Promise<SessionMessage.WithParts[]> {
  const turns = await ChatReads.turns(ref);
  return withoutEarlierReplies(await ownMessages(ref), turns.unwrapOr([]));
}

/**
 * What an agent last wrote in a session's latest turn, whole: in a task's,
 * only what the task wrote, never the chat's words it carries on from.
 */
export async function lastAssistantText(
  ref: SessionRef,
): Promise<string | undefined> {
  return lastAssistantTextIn(await latestTurnMessages(ref));
}
