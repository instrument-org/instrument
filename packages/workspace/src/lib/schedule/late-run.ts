import ms from "ms";

import { lateRunNote } from "../../model-text/notes/scheduled-run-model-text";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { type SessionMessage } from "../../schemas/session/message";
import { thisDevice } from "../chat/asks";
import { ChatReads } from "../chat-reads";
import { isTypedByUser } from "../typed-by-user";
import { LATE_RUN_MS } from "./run-times";

/**
 * The note a scheduled run's next request is due when the run waited after
 * its own note was written, for the internet or behind another computer's
 * turn, long enough that what that note says of the time is wrong
 * (`LATE_RUN_MS`). The `status` says which run it is for and how late, in
 * steps that double, so a session told the note of one step, in a reply that
 * then failed, is told again at the next.
 *
 * Due only to a run started here, until this computer's first finished reply
 * to it: another computer's is of the turn the run waited behind. Due to none
 * the person has written after, who is there to say what they want of it, or
 * that they started.
 */
export async function lateRunNoteDue({
  chatId,
  now,
  own,
}: {
  chatId: ChatId;
  now: Date;
  /** The session's own messages. */
  own: readonly SessionMessage.WithParts[];
}): Promise<undefined | { status: string; text: string }> {
  const index = own.findLastIndex(
    (message) =>
      message.role === "user" &&
      (isTypedByUser(message) || runStartedBy(message) !== undefined),
  );
  const message = own[index];
  if (message === undefined || isTypedByUser(message)) {
    return undefined;
  }
  const { by, due, timeZone } = runStartedBy(message) ?? {};
  if (by === "person" || due === undefined || timeZone === undefined) {
    return undefined;
  }
  // Its own note gave the time it was written at, where the run was late by then.
  const startedAt = message.metadata.createdAt.getTime();
  const told = startedAt - due > LATE_RUN_MS ? startedAt : due;
  if (now.getTime() - told <= LATE_RUN_MS) {
    return undefined;
  }
  const writers = await ChatReads.writers({ chatId }).unwrapOr(
    new Map<string, DeviceId>(),
  );
  const here = thisDevice();
  const isWrittenHere = ({ id }: SessionMessage.WithParts) =>
    (writers.get(id) ?? here) === here;
  const hasReplied = own
    .slice(index + 1)
    .some(
      (each) =>
        each.role === "assistant" &&
        each.metadata.error === undefined &&
        isWrittenHere(each),
    );
  const lateMs = now.getTime() - due;
  const step = LATE_RUN_MS * 2 ** Math.floor(Math.log2(lateMs / LATE_RUN_MS));
  return isWrittenHere(message) && !hasReplied
    ? {
        status: `${ms(step)} past ${new Date(due).toISOString()}`,
        text: lateRunNote({ due, now, timeZone }),
      }
    : undefined;
}

/** What a scheduled run a message started was started with; none for a nudge of one. */
export function runStartedBy(message: SessionMessage.WithParts) {
  const run = message.parts.find((part) => part.type === "data-scheduledRun");
  return run?.data.nudge === undefined ? run?.data : undefined;
}
