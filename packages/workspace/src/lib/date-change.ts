import { alphabetical } from "radashi";

import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { contextDateKey } from "./context-date";
import { getCurrentDate } from "./get-current-date";
import { baselineInForce } from "./session-baseline";

/**
 * Reports the local date on the first message of a day the session has not seen
 * yet, so a conversation that runs past midnight is not left reading the date
 * its context was written on.
 *
 * One clock read at send time, compared against the session's own record: the
 * baseline in force (a task's own once it wrote one), or the latest correction
 * since it was written. No timer, and nothing is rewritten -- the correction is
 * a new part on the message being sent, which is what keeps the request prefix
 * in front of it byte-stable.
 *
 * Returns undefined while the session has no context message yet (the first
 * message of a task, whose baseline is written moments later with today's date)
 * and on every message sent on a day already recorded.
 */
export function detectDateChange({
  history,
  messageId,
  sessionId,
}: {
  /** The session's messages the note is worked out from; see `newMessage`. */
  history: SessionMessage.WithParts[];
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): SessionMessagePart.Type | undefined {
  const baseline = baselineInForce(
    history.filter(
      (message): message is SessionMessage.ContextWithParts =>
        message.role === "session-context",
    ),
    sessionId,
  ).at(0);
  if (!baseline) {
    return undefined;
  }

  // A correction from before the baseline was written told what the
  // baseline already says: a rollover writes it again with the date then.
  const corrections = alphabetical(
    history
      .filter((message) => message.id > baseline.id)
      .flatMap((message) => message.parts)
      .filter(
        (
          part,
        ): part is SessionMessagePart.DataPart & {
          type: "data-dateChange";
        } => part.type === "data-dateChange",
      ),
    (part) => part.metadata.id,
  );
  const recorded =
    corrections.at(-1)?.data.date ??
    contextDateKey(baseline.metadata.createdAt);

  const today = contextDateKey(getCurrentDate());
  if (today === recorded) {
    return undefined;
  }

  return {
    data: { date: today },
    metadata: {
      createdAt: getCurrentDate(),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    type: "data-dateChange",
  };
}
