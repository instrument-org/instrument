import { lateRunNote } from "../../model-text/notes/scheduled-run-model-text";
import { type SessionMessage } from "../../schemas/session/message";
import { isTypedByUser } from "../typed-by-user";
import { LATE_RUN_MS } from "./run-times";

/**
 * The note a scheduled run's next request is due when the run waited after
 * its own note was written, for the internet or behind another computer's
 * turn, long enough that what that note says of the time is wrong
 * (`LATE_RUN_MS`); the `status` says which run it is for, whose session is
 * told once. Due only until the run's first finished reply, and to none the
 * person has written after, who is there to say what they want of it.
 */
export function lateRunNoteDue({
  now,
  own,
}: {
  now: Date;
  /** The session's own messages. */
  own: readonly SessionMessage.WithParts[];
}): undefined | { status: string; text: string } {
  for (const message of own.toReversed()) {
    if (message.role === "assistant" && message.metadata.error === undefined) {
      return undefined;
    }
    if (message.role !== "user") {
      continue;
    }
    if (isTypedByUser(message)) {
      return undefined;
    }
    const run = message.parts.find((part) => part.type === "data-scheduledRun");
    if (run === undefined || run.data.nudge !== undefined) {
      continue;
    }
    const { due, timeZone } = run.data;
    if (due === undefined) {
      return undefined;
    }
    // Its own note gave the time it was written at, where the run was late by then.
    const startedAt = message.metadata.createdAt.getTime();
    const told = startedAt - due > LATE_RUN_MS ? startedAt : due;
    return now.getTime() - told > LATE_RUN_MS
      ? {
          status: `due ${new Date(due).toISOString()}`,
          text: lateRunNote({ due, now, timeZone }),
        }
      : undefined;
  }
  return undefined;
}
