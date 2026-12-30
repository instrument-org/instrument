import ms from "ms";

import { askOfKind } from "../../schemas/device-ask";
import { type StoreId } from "../../schemas/store-id";
import { joinedMidTurn } from "../chat/mid-turn";
import { startsTurn } from "../chat/starts-turn";
import { isTaskNote } from "../chat/wake-event";
import { isTypedByUser } from "../typed-by-user";
import { type DeviceId } from "./device-id";
import { type FoldedChat, type FoldedSession } from "./fold";
import { sessionTurns, startsAgain } from "./session-turns";

/**
 * How long after a message whose turn never began the turn is still taken as
 * cut off. A chat from before the logs said that turns began can end on a
 * message nothing answered, for reasons nothing in it says.
 */
const NEVER_BEGAN_MS = ms("1 day");

/**
 * The turn of `device`'s that a process of its that is gone left in a
 * session with nothing in its messages to say so: cut off before its first
 * reply was written, between two steps, before it answered a message that
 * had joined it, or, in the chat's own session, before its begin was
 * (`hasBegun`). None for one its next launch starts
 * again (`startsAgain`), one at rest on a card, or one the session went on
 * from on another device, where a reply written last would end it. What
 * another device replied before this one tried the message again is not that.
 */
export function unmarkedCutOff(
  chat: FoldedChat,
  session: FoldedSession,
  { device, now }: { device: DeviceId; now: Date },
): { at: Date; hasBegun: boolean; message: StoreId.Message } | undefined {
  const last = session.turnRecords?.findLast((each) => each.device === device);
  if (last?.t === "turnBegan") {
    const turns = sessionTurns(chat, session.id);
    const newest = turns.findLastIndex((each) => each.device === device);
    const turn = turns[newest];
    const repliedBefore = new Set(
      turns
        .slice(0, newest)
        .flatMap(({ replies }) => replies.map(({ id }) => id)),
    );
    const reply = turn?.replies.at(-1);
    const place = session.messages.findIndex(
      ({ id }) => id === (reply?.id ?? turn?.message),
    );
    const since = session.messages.slice(place + 1);
    return turn &&
      !startsAgain(turn) &&
      since.every(
        ({ id }) =>
          session.writtenBy.get(id) === device || repliedBefore.has(id),
      ) &&
      (reply === undefined ||
        ((reply.metadata.finishReason === "tool-calls" ||
          since.some(joinedMidTurn)) &&
          !hasOpenCard(chat, session.id)))
      ? { at: turn.at, hasBegun: true, message: turn.message }
      : undefined;
  }
  return session.parent === undefined
    ? neverBegan(session, { device, now })
    : undefined;
}

/** The turn a session's newest message was to start on `device`, which nothing says began. */
function neverBegan(
  session: FoldedSession,
  { device, now }: { device: DeviceId; now: Date },
): ReturnType<typeof unmarkedCutOff> {
  const { deviceAsks = [], messages, stops = [], turnRecords = [] } = session;
  const place = messages.findLastIndex(startsTurn);
  const opener = messages[place];
  if (
    opener?.role !== "user" ||
    session.writtenBy.get(opener.id) !== device ||
    // Some notes the app writes start a turn only at times.
    !(
      isTypedByUser(opener) ||
      isTaskNote(opener) ||
      opener.parts.some((part) => part.type === "data-scheduledRun")
    ) ||
    opener.metadata.turnAsk !== undefined ||
    deviceAsks.some(
      (ask) => askOfKind(ask, "turn")?.turn.message === opener.id,
    ) ||
    turnRecords.some(({ turn }) => turn === opener.id) ||
    messages.slice(place + 1).some(({ role }) => role === "assistant")
  ) {
    return undefined;
  }
  const at = opener.metadata.createdAt;
  return stops.some((stop) => stop.at >= at) ||
    now.getTime() - at.getTime() > NEVER_BEGAN_MS
    ? undefined
    : { at, hasBegun: false, message: opener.id };
}

/** Whether a card the session waits on is up. The cards of every session are in the chat's own log. */
function hasOpenCard(chat: FoldedChat, session: StoreId.Session): boolean {
  return chat.sessions.some(({ asks = [] }) =>
    asks.some(
      ({ askers, stage }) =>
        stage.is === "open" &&
        askers.some(({ sessionId }) => sessionId === session),
    ),
  );
}
