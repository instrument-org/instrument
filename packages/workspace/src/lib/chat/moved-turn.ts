import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import {
  askOfKind,
  type DeviceAsk,
  type DeviceAskState,
} from "../../schemas/device-ask";
import { type DeviceId } from "../../schemas/device-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { listComputers } from "../computers";
import { getCurrentDate } from "../get-current-date";
import { runsOf } from "../records/run-order";
import { type SessionStop } from "../records/standing-stop";

/**
 * A message moved to another computer after the first was asked to answer
 * it, or began to by itself: the first is asked to stop, and the second's
 * turn ask names that stop (`after`). The second waits for word that the
 * first stopped, a short while and not at all when the first is asleep or
 * closed, all of it read from the records, since the device that asked may
 * be a locked phone by then. The first gives way to the newer ask however
 * late it reads it. Both can still answer, when the first is slow to hear.
 */

/** How long the computer a message moved to waits for word that the one before it stopped. */
export const MOVE_WAIT_MS = ms("30 seconds");

/** How often it looks at how the first stands meanwhile, which no arrival in the chat says. */
export const MOVE_LOOK_MS = ms("5 seconds");

type TurnAsk = NonNullable<ReturnType<typeof askOfKind<"turn">>>;

/**
 * How far a computer got with a message, as its records say: it never
 * began, it may still be on it, it stopped partway, or it finished.
 */
export type RunStanding = "atWork" | "finished" | "stopped" | "unstarted";

export interface EarlierRun {
  device: DeviceId;
  standing: RunStanding;
}

/** What a chat's records say of its own session's runs. */
interface RunRecords {
  messages: readonly SessionMessage.WithParts[];
  states: readonly DeviceAskState[];
  stops: readonly SessionStop[];
  writtenBy: ReadonlyMap<string, DeviceId>;
}

export async function runRecords(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<RunRecords | undefined> {
  const ref = { chatId, sessionId };
  const history = await ChatReads.history(ref);
  const stops = await ChatReads.stops(ref);
  const states = await ChatReads.deviceAsks(ref);
  const writtenBy = await ChatReads.writers({ chatId });
  return history.isOk() && stops.isOk() && states.isOk() && writtenBy.isOk()
    ? {
        messages: history.value.messages,
        states: states.value,
        stops: stops.value,
        writtenBy: writtenBy.value,
      }
    : undefined;
}

/** The newest ask of a turn's message made after it that names another computer. */
export function movedOnTo(
  ask: TurnAsk,
  states: readonly DeviceAskState[],
): TurnAsk | undefined {
  return turnAsksOf(ask.turn.message, states).findLast(
    (each) => each.at > ask.at && each.device !== ask.device,
  );
}

function turnAsksOf(
  message: StoreId.Message,
  states: readonly DeviceAskState[],
): TurnAsk[] {
  return states.flatMap(({ ask }) => {
    const turn = askOfKind(ask, "turn");
    return turn?.turn.message === message ? [turn] : [];
  });
}

/** How the run a stop names stands: of a turn ask, or of a message its computer answered unasked. */
function runStopped(
  stop: DeviceAsk & { stop: NonNullable<DeviceAsk["stop"]> },
  records: RunRecords,
): EarlierRun {
  const { ask, message } = stop.stop;
  const answer = records.states.find((each) => each.ask.id === stop.id);
  const standing = standingOf(
    ask === undefined
      ? { device: stop.device, message }
      : { ask, device: stop.device },
    records,
  );
  // It has answered that nothing of the run is left there to stop.
  const over =
    answer?.status === "refused" && answer.reason === "ended"
      ? "stopped"
      : answer?.status === "taken" && answer.answer.reason === "unstarted"
        ? "unstarted"
        : undefined;
  return {
    device: stop.device,
    standing: standing === "atWork" && over ? over : standing,
  };
}

function standingOf(
  run: {
    ask?: string;
    device: DeviceId;
    message?: StoreId.Message | undefined;
  },
  { messages, states, stops, writtenBy }: RunRecords,
): RunStanding {
  const runs = runsOf(messages, writtenBy);
  const written = messages.filter((message) => {
    const of = runs.get(message.id);
    return (
      writtenBy.get(message.id) === run.device &&
      of !== undefined &&
      (run.ask === undefined ? of.message === run.message : of.ask === run.ask)
    );
  });
  const reply = written.findLast((message) => message.role === "assistant");
  const ended =
    reply?.metadata.finishedAt !== undefined &&
    (reply.metadata.finishReason !== "tool-calls" ||
      reply.metadata.error !== undefined);
  if (ended && reply.metadata.error === undefined) {
    return "finished";
  }
  const opener = run.ask === undefined ? run.message : written[0]?.id;
  const began = messages.find(({ id }) => id === opener)?.metadata.createdAt;
  const stopped = stops.some(
    ({ at, device, turn }) =>
      device === run.device &&
      (turn === undefined
        ? began !== undefined && at >= began
        : turn === opener),
  );
  if (ended || stopped) {
    return "stopped";
  }
  const taken =
    run.ask === undefined ||
    states.some(({ ask, status }) => ask.id === run.ask && status === "taken");
  return written.length === 0 && !taken ? "unstarted" : "atWork";
}

/** What the computer a message moved to does about it now. */
export type MoveStep =
  | { kind: "start" }
  /** The first finished before it could stop, so its reply is the answer. */
  | { kind: "finished" }
  | { kind: "wait"; lookInMs: number };

/** Whether a turn asked of this computer starts, or waits on the computer it moved from. */
export async function moveStep(
  ask: TurnAsk,
  records: RunRecords,
  /** How long this computer has had the ask, which no other clock is part of. */
  heldMs: number,
  now = getCurrentDate(),
): Promise<MoveStep> {
  const waitsOn = ask.turn.after;
  if (waitsOn === undefined) {
    return { kind: "start" };
  }
  const found = records.states.find((each) => each.ask.id === waitsOn);
  const stop = found && askOfKind(found.ask, "stop");
  const run = stop && runStopped(stop, records);
  if (run?.standing === "finished") {
    return { kind: "finished" };
  }
  if (run && run.standing !== "atWork") {
    return { kind: "start" };
  }
  const waitedMs = Math.max(heldMs, now.getTime() - ask.at.getTime());
  if (waitedMs >= MOVE_WAIT_MS || (run && (await isAway(run.device, now)))) {
    return { kind: "start" };
  }
  return {
    kind: "wait",
    lookInMs: Math.min(MOVE_LOOK_MS, MOVE_WAIT_MS - waitedMs),
  };
}

/** Whether a computer says it is asleep or closed, or has gone quiet as one that sleeps does. */
async function isAway(device: DeviceId, now: Date): Promise<boolean> {
  const computer = (await listComputers({ now })).find(
    (each) => each.device === device,
  );
  return computer?.state.kind === "asleep" || computer?.state.kind === "closed";
}

/**
 * The computer that was on a turn's message before the ask, and how far it
 * got, when it got anywhere: what the one running it now is told of.
 */
export function earlierRun(
  askId: string,
  records: RunRecords,
): EarlierRun | undefined {
  const own = records.states.find(({ ask }) => ask.id === askId);
  const ask = own && askOfKind(own.ask, "turn");
  if (!ask) {
    return undefined;
  }
  const { message } = ask.turn;
  const before = turnAsksOf(message, records.states)
    .filter((each) => each.at < ask.at && each.device !== ask.device)
    .toReversed()
    .map((each): EarlierRun => {
      const stop = records.states
        .flatMap((state) => askOfKind(state.ask, "stop") ?? [])
        .findLast((asked) => asked.stop.ask === each.id);
      return stop
        ? runStopped(stop, records)
        : {
            device: each.device,
            standing: standingOf(
              { ask: each.id, device: each.device },
              records,
            ),
          };
    });
  const author = records.writtenBy.get(message);
  // The computer the person wrote it on may have started on it unasked.
  const wrote =
    author !== undefined &&
    author !== ask.device &&
    records.messages.some(
      (each) =>
        runsOf(records.messages, records.writtenBy).get(each.id)?.message ===
          message && records.writtenBy.get(each.id) === author,
    )
      ? [
          {
            device: author,
            standing: standingOf({ device: author, message }, records),
          },
        ]
      : [];
  return [...before, ...wrote].find(({ standing }) => standing !== "unstarted");
}
