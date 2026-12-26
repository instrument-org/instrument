import { type StoreId } from "../../schemas/store-id";
import { type DeviceId } from "./device-id";
import { inferredTurns } from "./inferred-turns";
import {
  recordedTurns,
  type TurnFound,
  type TurnSources,
} from "./recorded-turns";

export interface SessionTurn extends TurnFound {
  /**
   * `atWork` while nothing says it ended, or its device's next launch
   * starts it again. `onCard` once it ended on a card, until its device
   * begins another turn or is stopped: nothing runs, and the card is that
   * device's to take down.
   */
  standing: "atWork" | "onCard" | "over";
}

/**
 * What turns a session has had, on which device, and how each stands, in
 * the order of the messages that began them: the one answer to it. A device
 * that runs a turn writes that it began and that it ended (`turnBegan`,
 * `turnEnded`), and a turn with either is read from those alone. One with
 * neither, an older build's, is worked out from the messages around it
 * (`inferred-turns.ts`).
 *
 * A turn whose app went without quitting stays open in its records until
 * that device opens the chat again, so whoever asks whether another
 * computer is still at work checks when its app last launched too
 * (`isCutOffByLaunch`).
 */
export function sessionTurns(
  chat: {
    sessions: readonly (TurnSources & {
      id: StoreId.Session;
      parent?: StoreId.Session | undefined;
    })[];
  },
  sessionId: StoreId.Session,
): SessionTurn[] {
  const session = chat.sessions.find(({ id }) => id === sessionId);
  if (!session) {
    return [];
  }
  const { messages, stops = [] } = session;
  // The cards and the asks of every session are in the chat's own log.
  const own = chat.sessions.find(({ parent }) => parent === undefined);
  const sources = {
    ...session,
    asks: own?.asks,
    deviceAsks: own?.deviceAsks,
  };
  const places = new Map(messages.map(({ id }, index) => [id, index]));
  const recorded = recordedTurns(sources, places);
  // One whose message is not in the session (it has not arrived, or was a
  // message of the chat's that a task which never started was for) comes
  // just before its device's next, and newer than every other without one.
  const nextOf = new Map<DeviceId, number>();
  const placed = recorded
    .toReversed()
    .map((turn) => {
      const place =
        places.get(turn.message) ?? nextOf.get(turn.device) ?? messages.length;
      nextOf.set(turn.device, place);
      return { place, turn };
    })
    .toReversed();
  const turns = [
    ...inferredTurns(sources, recorded, places).map((turn) => ({
      place: places.get(turn.message) ?? messages.length,
      turn,
    })),
    ...placed,
  ]
    .toSorted((a, b) => a.place - b.place)
    .map(({ turn }) => turn);
  return turns.map((turn): SessionTurn => {
    const { ended, ...begun } = turn;
    const isNewest =
      turns.findLast(({ device }) => device === turn.device) === turn;
    if (ended === undefined || (isNewest && startsAgain(turn))) {
      return { ...begun, standing: "atWork" };
    }
    if (ended.how !== "card" || !isNewest) {
      return { ...turn, standing: "over" };
    }
    const stop = stops.findLast(({ device }) => device === turn.device);
    return stop && stop.at >= turn.at
      ? {
          ...begun,
          ended: { at: stop.at, how: "stopped" },
          standing: "over",
        }
      : { ...turn, standing: "onCard" };
  });
}

/**
 * Whether a turn asked of a device is one its next launch starts again: cut
 * off before it replied, so nothing of it was seen or done.
 */
export function startsAgain({
  ask,
  ended,
  replies,
}: Pick<TurnFound, "ask" | "ended" | "replies">): boolean {
  return (
    ask !== undefined &&
    replies.length === 0 &&
    (ended === undefined || ended.how === "cutOff")
  );
}
