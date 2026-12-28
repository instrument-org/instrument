import { alphabetical } from "radashi";

import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { applyContextRollover } from "./apply-context-rollover";
import { type SessionHistory } from "./records/fold";
import { baselineInForce } from "./session-baseline";

/**
 * What a session's model was last told of something that changes under the
 * chat is read from the session's history, never kept beside it: the
 * baseline records the picture it began with, and each note since carries
 * what it brought the model up to. A note is written with the message it
 * rides on or not at all, so the telling and the record of it cannot part.
 * A task reads its chat's history up to where it forked, so it starts from
 * what the chat had been told by then; what was said to the session itself
 * is read from its own messages (`SessionHistory`).
 */

type DataPartNamed<T extends SessionMessagePart.DataPart["type"]> = Extract<
  SessionMessagePart.DataPart,
  { type: T }
>;

/**
 * One value the baseline in force recorded on its metadata, with the id of
 * its last message, which every note that changed it since comes after.
 * Undefined where there is no baseline or it recorded none.
 */
export function baselineRecorded<
  K extends "apps" | "environment" | "folders" | "skills",
>(
  history: SessionHistory,
  key: K,
):
  | {
      value: NonNullable<SessionMessage.ContextWithParts["metadata"][K]>;
      writtenAt: StoreId.Message;
    }
  | undefined {
  const baseline = baselineInForce(history);
  const value = baseline.find((message) => message.metadata[key] !== undefined)
    ?.metadata[key];
  const writtenAt = baseline.at(-1)?.id;
  return value === undefined || writtenAt === undefined
    ? undefined
    : { value, writtenAt };
}

/**
 * The history's parts of the given types, oldest first, from messages after
 * `after` when it is given. A note from before a baseline told what the
 * baseline already holds, so a reader measuring from one starts after it.
 */
export function partsAfter<T extends SessionMessagePart.DataPart["type"]>(
  messages: readonly SessionMessage.WithParts[],
  types: readonly T[],
  after?: StoreId.Message,
): DataPartNamed<T>[] {
  const wanted = new Set<string>(types);
  return alphabetical(
    messages
      .filter((message) => after === undefined || message.id > after)
      .flatMap((message) => message.parts)
      .filter((part): part is DataPartNamed<T> => wanted.has(part.type)),
    (part) => part.metadata.id,
  );
}

/**
 * The parts of the given types the session's model still has in front of it,
 * oldest first: those of the window a rollover left it (the one its requests
 * are narrowed to, `applyContextRollover`), for a note measured from no
 * baseline. A rollover carries the newest message from before its boundary
 * with its notes and cuts those of the older ones, so whether a note is still
 * there is never a matter of which side of the boundary its message is on.
 */
export function partsInWindow<T extends SessionMessagePart.DataPart["type"]>(
  history: SessionHistory,
  types: readonly T[],
): DataPartNamed<T>[] {
  return partsAfter(
    applyContextRollover({
      messages: history.messages,
      rolledOverAfterMessageId: history.rollover?.after,
    }),
    types,
  );
}
