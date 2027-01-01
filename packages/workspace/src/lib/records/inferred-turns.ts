import { askOfKind } from "../../schemas/device-ask";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { joinedMidTurn } from "../chat/mid-turn";
import { startsTurn } from "../chat/starts-turn";
import { isToolPart } from "../is-tool-part";
import { type DeviceId } from "./device-id";
import {
  type Places,
  readerFinder,
  turnFinder,
  type TurnFound,
  type TurnSources,
} from "./recorded-turns";

/**
 * The turns of a session that nothing in its logs says began or ended: those
 * of a build from before the logs did, and a message still waiting for its
 * turn to begin. Worked out for each device from what it alone wrote. Once
 * no chat worth reading holds such a turn, this file goes whole, and with it
 * the one call to it in `session-turns.ts`.
 */
export function inferredTurns(
  { asks = [], deviceAsks = [], messages, stops = [], writtenBy }: TurnSources,
  recorded: readonly TurnFound[],
  places: Places,
): TurnFound[] {
  const turnAsks = deviceAsks.flatMap((ask) => askOfKind(ask, "turn") ?? []);
  const notesOf = new Set(
    messages.flatMap(({ metadata, role }) =>
      role === "user" && metadata.turnAsk !== undefined
        ? [metadata.turnAsk]
        : [],
    ),
  );
  const found: {
    ask?: string;
    device: DeviceId;
    /** The message that began it, or its first reply where nothing did. */
    opener: SessionMessage.WithParts;
    /** Its replies, and what joined it. */
    wrote: SessionMessage.WithParts[];
  }[] = [];
  const place = (message: StoreId.Message) =>
    places.get(message) ?? messages.length;
  const newestOf = (device: DeviceId) =>
    found.findLast((turn) => turn.device === device);
  const openers = new Set(
    recorded.map(({ device, message }) =>
      sentKey(device, messages[places.get(message) ?? -1]),
    ),
  );
  const turnDuring = turnFinder(recorded);
  const turnThatRead = readerFinder(recorded, places);
  // The devices whose newest turn so far is a recorded one.
  const onRecorded = new Set<DeviceId>();
  for (const [index, message] of messages.entries()) {
    const device = writtenBy.get(message.id);
    if (device === undefined) {
      continue;
    }
    if (
      openers.has(sentKey(device, message)) ||
      turnDuring({ at: message.metadata.createdAt, device }) ||
      (message.role === "user" && turnThatRead({ device, id: message.id }))
    ) {
      onRecorded.add(device);
      continue;
    }
    if (message.role === "user") {
      if (startsTurn(message)) {
        onRecorded.delete(device);
        found.push({
          ...(message.metadata.turnAsk && { ask: message.metadata.turnAsk }),
          device,
          opener: message,
          wrote: [],
        });
      } else if (joinedMidTurn(message) && !onRecorded.has(device)) {
        newestOf(device)?.wrote.push(message);
      }
    } else if (message.role === "assistant") {
      // A turn asked for that can't run there gets an error reply and no notes.
      const from = newestOf(device)?.opener.id;
      const failed =
        message.metadata.synthetic === true &&
        message.metadata.error !== undefined
          ? turnAsks.findLast(
              ({ device: named, id, turn }) =>
                named === device &&
                !notesOf.has(id) &&
                place(turn.message) < index &&
                (from === undefined || place(turn.message) > place(from)),
            )
          : undefined;
      const asked = failed && messages[place(failed.turn.message)];
      if (failed && asked?.role === "user") {
        found.push({ ask: failed.id, device, opener: asked, wrote: [message] });
      } else if (!onRecorded.has(device)) {
        const turn = newestOf(device);
        if (turn) {
          turn.wrote.push(message);
        } else {
          // A task that could not start: a failed reply to nothing.
          found.push({ device, opener: message, wrote: [message] });
        }
      }
    }
  }
  const turns: TurnFound[] = [];
  /** When each device began the turn after the one looked at, newest first. */
  const nextAt = new Map<DeviceId, Date>();
  for (const { ask, device, opener, wrote } of found.toReversed()) {
    const replies = wrote.filter((message) => message.role === "assistant");
    const stop = stops.findLast((each) => each.device === device);
    // Written there for a computer it was asked of, which may be another.
    if (
      replies.length === 0 &&
      stop?.turn !== opener.id &&
      turnAsks.some(({ turn }) => turn.message === opener.id)
    ) {
      continue;
    }
    const next =
      nextAt.get(device) ??
      recorded.find(
        (turn) =>
          turn.device === device && place(turn.message) > place(opener.id),
      )?.at;
    nextAt.set(device, opener.metadata.createdAt);
    const isItsStop =
      next === undefined ||
      stop?.turn === opener.id ||
      (stop !== undefined && stop.at < next);
    const ended =
      endOf([opener, ...wrote], isItsStop ? stop : undefined, asks) ??
      (next && { at: next, how: "cutOff" });
    turns.push({
      ...(ask === undefined ? {} : { ask }),
      at: opener.metadata.createdAt,
      device,
      ...(ended && { ended }),
      message: opener.id,
      replies,
    });
  }
  return turns.toReversed();
}

/** One key for a device's messages that went to its agent together (`sentWith`). */
function sentKey(
  device: DeviceId,
  message: SessionMessage.WithParts | undefined,
): string {
  const first =
    message?.role === "user" ? message.metadata.sentWith : undefined;
  return `${device} ${first ?? message?.id ?? ""}`;
}

/**
 * When and how a turn ended, from its opening message and what its device
 * wrote after it: a stop came after its newest message, its last reply is
 * finished on anything but a tool call, or it rests on a card it put up.
 */
function endOf(
  turn: readonly SessionMessage.WithParts[],
  stop: { at: Date } | undefined,
  asks: NonNullable<TurnSources["asks"]>,
): TurnFound["ended"] {
  const asked = turn.findLast(({ role }) => role === "user") ?? turn[0];
  if (stop && asked && stop.at >= asked.metadata.createdAt) {
    return { at: stop.at, how: "stopped" };
  }
  const last = turn.at(-1);
  if (last?.role !== "assistant" || last.metadata.finishedAt === undefined) {
    return undefined;
  }
  const { error, finishedAt: at, finishReason } = last.metadata;
  if (error !== undefined) {
    const isCutShort = error.kind === "aborted" && error.reason !== "timeout";
    return { at, how: isCutShort ? "stopped" : "failed" };
  }
  if (finishReason !== "tool-calls") {
    return { at, how: finishReason === "error" ? "failed" : "finished" };
  }
  return isOnCard(last, asks) ? { at, how: "card" } : undefined;
}

/**
 * Whether a turn's last step put up a card (a question, a sign-in or files
 * to choose) that its computer still has open, every call of it answered. A
 * permission card is not one: the call it is about is still under way.
 */
function isOnCard(
  last: SessionMessage.AssistantWithParts,
  asks: NonNullable<TurnSources["asks"]>,
): boolean {
  return (
    last.parts
      .filter(isToolPart)
      .every(
        ({ state }) => state === "output-available" || state === "output-error",
      ) &&
    asks.some(
      (ask) =>
        (ask.kind === "pick" ||
          ask.kind === "sign-in" ||
          (ask.kind === "question" && ask.held !== true)) &&
        ask.stage.is === "open" &&
        ask.messageId === last.id,
    )
  );
}
