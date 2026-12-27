import { type SessionMessage } from "../../schemas/session/message";
import { ChatReads } from "../chat-reads";
import { type SessionTurn } from "../records/session-turns";
import { ownMessages, type SessionRef } from "./activity";
import { lastAssistantTextIn } from "./reply-excerpt";

/**
 * A session's messages, less the replies of the turns before its latest,
 * which may have ended before it said or did anything: what an earlier turn
 * said or did is not how that one went.
 */
export function withoutEarlierReplies(
  messages: SessionMessage.WithParts[],
  turns: readonly SessionTurn[],
): SessionMessage.WithParts[] {
  const earlier = new Set(
    turns.slice(0, -1).flatMap(({ replies }) => replies.map(({ id }) => id)),
  );
  return messages.filter(({ id }) => !earlier.has(id));
}

/**
 * What says how a session's latest turn went (`withoutEarlierReplies`), or
 * its messages whole while that turn is still at work, on another computer
 * or about to begin, which has no end to read.
 */
export function messagesOfEnd(
  messages: SessionMessage.WithParts[],
  turns: readonly SessionTurn[],
): SessionMessage.WithParts[] {
  return turns.at(-1)?.standing === "atWork"
    ? messages
    : withoutEarlierReplies(messages, turns);
}

/** A session's own messages (`ownMessages`), read for how its latest turn went (`messagesOfEnd`). */
export async function latestTurnMessages(
  ref: SessionRef,
): Promise<SessionMessage.WithParts[]> {
  const turns = await ChatReads.turns(ref);
  return messagesOfEnd(await ownMessages(ref), turns.unwrapOr([]));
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
