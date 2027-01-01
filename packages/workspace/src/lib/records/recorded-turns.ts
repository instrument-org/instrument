import { type AskRecord } from "../../schemas/ask";
import { type DeviceAsk } from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { joinedMidTurn } from "../chat/mid-turn";
import { type DeviceId } from "./device-id";
import { type SessionStop } from "./standing-stop";

/**
 * How a turn ended, as this build writes it in a `turnEnded` record. Only
 * `finished` is a turn that did what it was asked; a reader takes every
 * other value, one it does not know included, as over without that.
 */
export type TurnOutcome =
  /** It put a card up (a question, a sign-in, files to choose, a permission), and the answer begins the next. */
  | "card"
  /** Its process went without ending it, which the device's next one wrote as it opened the chat. */
  | "cutOff"
  /** An error or a timeout ended it, or it could not start. */
  | "failed"
  | "finished"
  /** Its reply ran out of room to write, as often as it is given more. */
  | "limit"
  /** A stop ended it: the person's, the agent's, the app's as it quit, or a newer message's. */
  | "stopped";

/** A turn's begin or end, as the device that ran it wrote it. */
export type TurnRecord = {
  at: Date;
  /** The device whose log holds it. */
  device: DeviceId;
  /** The message that began the turn. */
  turn: StoreId.Message;
} & ({ ask?: string; t: "turnBegan" } | { how: string; t: "turnEnded" });

/** What of a session, and of its chat's own session, says what turns it had. */
export interface TurnSources {
  /** The cards of the chat, from its own session. */
  asks?: readonly AskRecord[] | undefined;
  /** What the chat's devices asked one another, from its own session. */
  deviceAsks?: readonly DeviceAsk[] | undefined;
  /** In the order the session reads them. */
  messages: readonly SessionMessage.WithParts[];
  /** Each device's newest stop. */
  stops?: readonly SessionStop[] | undefined;
  /** In log place order. */
  turnRecords?: readonly TurnRecord[] | undefined;
  writtenBy: ReadonlyMap<string, DeviceId>;
}

export interface TurnFound {
  /** The turn ask it ran for, when it was asked for. */
  ask?: string;
  /** When it began, by its device's clock. */
  at: Date;
  device: DeviceId;
  /** None while its device's records leave it open. */
  ended?: { at: Date; how: string };
  /**
   * The turn asks whose messages a stop of it held unread, which begin no
   * turn of their own: each is over with it.
   */
  held?: string[];
  /**
   * The turn asks whose messages it read, sent while it was under way or
   * waiting with the one that began it, which begin no turn of their own:
   * each stands as this turn does.
   */
  joined?: string[];
  /** The message that began it, which can be another device's. */
  message: StoreId.Message;
  /** What its device replied in it, oldest first. */
  replies: SessionMessage.AssistantWithParts[];
}

/** Where each message of a session is in it, by id. */
export type Places = ReadonlyMap<StoreId.Message, number>;

/**
 * The turns a session's records say it had, in the order they began. A
 * device runs one turn of a session at a time, so its next ends any its
 * records left open.
 */
export function recordedTurns(
  { messages, stops = [], turnRecords = [], writtenBy }: TurnSources,
  places: Places,
): TurnFound[] {
  const turns: TurnFound[] = [];
  const newest = new Map<DeviceId, TurnFound>();
  for (const record of turnRecords) {
    const { at, device, turn: message } = record;
    const last = newest.get(device);
    if (record.t === "turnEnded" && last?.message === message) {
      last.ended ??= { at, how: record.how };
      continue;
    }
    if (last) {
      last.ended ??= { at, how: "cutOff" };
    }
    const turn: TurnFound = {
      ...(record.t === "turnBegan"
        ? { ...(record.ask === undefined ? {} : { ask: record.ask }), at }
        : {
            // Its begin is in a log that has not arrived, or did not read.
            at: messages[places.get(message) ?? -1]?.metadata.createdAt ?? at,
            ended: { at, how: record.how },
          }),
      device,
      message,
      replies: [],
    };
    turns.push(turn);
    newest.set(device, turn);
  }
  const turnDuring = turnFinder(turns);
  for (const message of messages) {
    if (message.role === "assistant") {
      turnDuring({
        at: message.metadata.createdAt,
        device: writtenBy.get(message.id),
      })?.replies.push(message);
    }
  }
  const began = new Set(turns.map(({ ask }) => ask));
  const turnThatRead = readerFinder(turns, places);
  for (const message of messages) {
    const ask = message.role === "user" ? message.metadata.turnAsk : undefined;
    if (ask === undefined || began.has(ask)) {
      continue;
    }
    const device = writtenBy.get(message.id);
    const sentAt = message.metadata.createdAt;
    const during = turnDuring({ at: sentAt, device });
    const reader =
      turnThatRead({ device, id: message.id }) ??
      (joinedMidTurn(message) ? during : undefined);
    if (reader) {
      (reader.joined ??= []).push(ask);
    } else if (
      during?.ended?.how === "stopped" &&
      // A newer message's stop and a quit's write no `stop`, and hold
      // nothing: what waited begins the next turn, or does at launch.
      stops.some(
        (stop) =>
          stop.device === device &&
          stop.turn === during.message &&
          stop.at >= sentAt,
      )
    ) {
      (during.held ??= []).push(ask);
    } else {
      // Messages waiting together are answered by one turn, begun from the
      // last of them.
      const at = places.get(message.id) ?? Infinity;
      const next = turns.find(
        (turn) =>
          turn.device === device &&
          turn.replies.length > 0 &&
          (places.get(turn.message) ?? -1) > at,
      );
      if (next) {
        (next.joined ??= []).push(ask);
      }
    }
  }
  return turns;
}

/** Whether a turn is the one a turn ask came to: begun for it, or its message read or held by it. */
export function ranForAsk(
  turn: Pick<TurnFound, "ask" | "held" | "joined">,
  ask: string,
): boolean {
  return (
    turn.ask === ask ||
    turn.joined?.includes(ask) === true ||
    turn.held?.includes(ask) === true
  );
}

/**
 * Finds the recorded turn that read a message its device wrote after the one
 * that began the turn: a request reads all that is stored, so a reply of the
 * turn that comes after the message was written with it read, whether or not
 * the message was marked as joining (`joinedMidTurn`). Read from the order of
 * the messages alone, since one can be made before the turn's begin is
 * written and stored after.
 */
export function readerFinder(
  recorded: readonly TurnFound[],
  places: Places,
): (message: {
  device: DeviceId | undefined;
  id: StoreId.Message;
}) => TurnFound | undefined {
  const spans = recorded.flatMap((turn) => {
    const from = places.get(turn.message);
    const last = turn.replies.at(-1);
    const to = last && places.get(last.id);
    return from === undefined || to === undefined ? [] : [{ from, to, turn }];
  });
  return ({ device, id }) => {
    const at = places.get(id);
    return at === undefined
      ? undefined
      : spans.findLast(
          ({ from, to, turn }) =>
            turn.device === device && from < at && at < to,
        )?.turn;
  };
}

/**
 * Finds the recorded turn a device was on as it wrote a message, by its own
 * clock: the last of its turns, as recorded, that began by then. A clock can
 * be set back, so a device's turns are in no order of time and each is looked
 * at from the last. Every message of a session is asked about, so the turns
 * are first put by device, with when each began as a number.
 */
export function turnFinder(
  recorded: readonly TurnFound[],
): (message: {
  at: Date;
  device: DeviceId | undefined;
}) => TurnFound | undefined {
  const byDevice = new Map<
    DeviceId | undefined,
    { began: number; turn: TurnFound }[]
  >();
  for (const turn of recorded) {
    const own = { began: turn.at.getTime(), turn };
    const turns = byDevice.get(turn.device);
    if (turns) {
      turns.push(own);
    } else {
      byDevice.set(turn.device, [own]);
    }
  }
  return (message) => {
    const wrote = message.at.getTime();
    const turn = byDevice
      .get(message.device)
      ?.findLast(({ began }) => began <= wrote)?.turn;
    return turn?.ended && turn.ended.at < message.at ? undefined : turn;
  };
}
