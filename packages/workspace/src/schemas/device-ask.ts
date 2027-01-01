import { ModelChoiceSchema } from "@instrument-org/ai-gateway/schemas";
import { z } from "zod";

import { DeviceIdSchema } from "./device-id";
import { StopperSchema } from "./stop-notice";
import { StoreId } from "./store-id";

/**
 * An action one of the person's devices asks another to carry out in a
 * chat, whole, as the asking device last wrote it, in the chat's own
 * session's log; the newest record of an ask's `id` stands. Only the
 * device it names answers it (`deviceAnswer`), taken or refused, before
 * acting, so every device folding the same files agrees whether it was
 * taken. It says when it is done with a turn it took too (`deviceDone`),
 * and how that came out. `kind` is a plain string, so a kind a build does not know still
 * reads, and that build refuses it rather than leaving it unanswered.
 */

/** A task of the chat for the named device to start and run. */
const DeviceAskTaskSchema = z.object({
  /** The task's session, minted by the asking device. */
  session: StoreId.SessionSchema,
  /** Its handle in the chat, `t2`, given when it was asked. */
  handle: z.string(),
  /** Its title, as the chat named it. */
  title: z.string(),
  /** What the chat asked it to do. */
  brief: z.string(),
  /** The chat's message it carries on from. */
  forkedAt: StoreId.MessageSchema,
  /** The chat's `instrument task new` call that asked for it. */
  call: StoreId.PartSchema.optional(),
});

/** The chat's turn for a message, for the named device to run. */
const DeviceAskTurnSchema = z.object({
  /** The person's message the turn answers, already in the asking device's log. */
  message: StoreId.MessageSchema,
  /**
   * The model the turn runs on, as the named computer lists it in its
   * `models.json`: by its kind of provider and canonical id, which that
   * computer matches to a connection of its own. `connection` names one of
   * them, by its id in that computer's `connections.json`, where the person
   * picked the account; without it the chat stays on the account it is on
   * there. Unknown fields are kept.
   */
  model: z
    .looseObject({
      connection: z.string().optional().catch(undefined),
      id: z.string(),
      name: z.string(),
      provider: z.string(),
    })
    .optional()
    .catch(undefined),
  /** Read as none when it is not one this build knows, so the ask still reads and is refused. */
  choice: ModelChoiceSchema.optional().catch(undefined),
  /**
   * The stop asked of the computer the message moved from, by its ask's id:
   * the named computer starts once that one has stopped, is asleep or
   * closed, or has said nothing for `MOVE_WAIT_MS`. None to start at once,
   * which the asking device writes the ask again with for Run now, and
   * which a build that does not know the field does.
   */
  after: z.string().optional(),
});

/** A turn or task the named device runs, for it to stop. */
const DeviceAskStopSchema = z.object({
  /** The session whose turn to stop: the chat's own, or a task's. */
  session: StoreId.SessionSchema,
  /**
   * The ask that started the run it stops (a task's, or a turn's), so a
   * stop that comes after that run ended stops nothing it did not mean to.
   */
  ask: z.string().optional(),
  /**
   * For the chat's own session, in place of `ask`: the newest message of the
   * person's the asking device had read, whose turn it stops, so a turn no
   * device asked for can be stopped too, and a stop that comes after that
   * turn ended stops no later one. Only a computer whose `status.json` says
   * `stopsTurns` reads it.
   */
  message: StoreId.MessageSchema.optional(),
  /**
   * Who stopped it, which the running device's `stop` record says; one
   * this build does not know reads as the person.
   */
  by: StopperSchema.catch("person"),
  /**
   * Whether the tasks the chat started on that computer stop too, as when
   * its message moved to another one. A build that does not know the field
   * stops the turn alone.
   */
  tasks: z.boolean().optional(),
});

type DeviceAskKind = "stop" | "task" | "turn";

export const DeviceAskSchema = z.object({
  /** The ask, a ULID minted by the asking device. */
  id: z.string(),
  /** `task`, `turn` or `stop`; any other is one a newer build asked. */
  kind: z.string(),
  /** The device that carries it out, and the only one whose answer counts. */
  device: DeviceIdSchema,
  /** The device that asked. */
  from: DeviceIdSchema,
  /** When it was asked, by the asking device's clock. */
  at: z.coerce.date(),
  /**
   * For a turn, how long the asking device waits for an answer when that is
   * longer than `GIVE_UP_MS`, so a computer that was asleep still answers
   * once it wakes. A phone writes it only for a computer whose `status.json`
   * says `holdsTurns`; a build that does not know it refuses the ask as too
   * old.
   */
  waitsUntil: z.coerce.date().optional().catch(undefined),
  /** Taken back before an answer came: Undo, Run here, or the give-up time passing. */
  withdrawn: z.boolean().optional(),
  task: DeviceAskTaskSchema.optional(),
  turn: DeviceAskTurnSchema.optional(),
  stop: DeviceAskStopSchema.optional(),
});

export type DeviceAsk = z.output<typeof DeviceAskSchema>;

type DeviceAskOf<K extends DeviceAskKind> = DeviceAsk & {
  kind: K;
} & Required<Pick<DeviceAsk, K>>;

/** The ask narrowed to a kind this build knows, with that kind's payload. */
export function askOfKind<K extends DeviceAskKind>(
  ask: DeviceAsk,
  kind: K,
): DeviceAskOf<K> | undefined {
  return ask.kind === kind && ask[kind] !== undefined
    ? (ask as DeviceAskOf<K>) // the checks above are what the type says
    : undefined;
}

/**
 * Why a device refused an ask. A plain string on disk, so a reason a newer
 * build gives still reads.
 */
export type DeviceRefusal =
  /** Asked longer ago than the device takes asks, by its clock. */
  | "expired"
  /** The chat had a reply since, by the time a computer that was asleep read the ask. */
  | "answered"
  /** Stamped further ahead of the device's clock than it takes asks. */
  | "future"
  /** A kind this build does not carry out. */
  | "unknown-kind"
  /** A stop for a turn or task that is not running there. */
  | "ended"
  /** Something the ask names never arrived within the time it takes asks. */
  | "missing-file"
  /** The device has no model to run a turn on; an older build says it where it lacks only the one asked for. */
  | "no-model"
  /** The computer a turn moved from finished its reply before it could stop. */
  | "finished";

export const DeviceAnswerSchema = z.object({
  /** The ask it answers, by id; the log's device is the one that answered. */
  ask: z.string(),
  /** `taken` or `refused`; any other is one a newer build gave. */
  result: z.string(),
  /**
   * Why it was refused. On a stop taken, `unstarted` when the task it
   * stops had not started there, which it then never does.
   */
  reason: z.string().optional(),
});

export type DeviceAnswer = z.output<typeof DeviceAnswerSchema>;

/** An answer as the fold has it: who gave it and when. */
export type DeviceAnswerGiven = DeviceAnswer & {
  at: Date;
  device: z.output<typeof DeviceIdSchema>;
};

/**
 * How a device came out of a turn ask it took, where no turn of its says so.
 * Where one does, `how` is that turn's own (`TurnOutcome`).
 */
export type AskOutcome =
  /** It set the message going and nothing of it is at work, with no turn to say how it ended. */
  | "dropped"
  /** The message moved to another computer before it began here. */
  | "moved"
  /** It was stopped before it began. */
  | "stopped";

export const DeviceDoneSchema = z.object({
  /** The ask it is done with, by id; the log's device is the one that took it. */
  ask: z.string(),
  /**
   * How it came out: a turn's `how` or an `AskOutcome`. A plain string, so
   * one a newer build gives still reads: whatever it says, the ask is over.
   */
  how: z.string(),
});

export type DeviceDone = z.output<typeof DeviceDoneSchema>;

/** That a device is done with an ask, as the fold has it. */
export type DeviceDoneGiven = DeviceDone & {
  at: Date;
  device: z.output<typeof DeviceIdSchema>;
};

/** Where an ask stands, as every device folding the same files reads it. */
export type DeviceAskState =
  | { ask: DeviceAsk; status: "pending" }
  | { ask: DeviceAsk; status: "withdrawn" }
  | {
      answer: DeviceAnswerGiven;
      ask: DeviceAsk;
      /** The device's newest word that it is done with a turn it took; none from an older build. */
      done?: DeviceDoneGiven;
      status: "taken";
    }
  | {
      answer: DeviceAnswerGiven;
      ask: DeviceAsk;
      reason?: string;
      status: "refused";
    };

/**
 * Each ask with where it stands: the first answer from the device it names
 * decides, taken over a withdrawal that came too late to stop it; answers
 * from any other device are ignored. Oldest asked first, however the logs
 * holding them were read: a device's asks can be spread over several logs.
 * `answers` and `dones` come in log place order.
 */
export function deviceAskStates(
  asks: readonly DeviceAsk[],
  answers: readonly DeviceAnswerGiven[],
  dones: readonly DeviceDoneGiven[] = [],
): DeviceAskState[] {
  return asks.toSorted(askedInOrder).map((ask): DeviceAskState => {
    const answer = answers.find(
      (each) =>
        each.ask === ask.id &&
        each.device === ask.device &&
        (each.result === "taken" || each.result === "refused"),
    );
    if (answer?.result === "taken") {
      const done = dones.findLast(
        (each) => each.ask === ask.id && each.device === ask.device,
      );
      return { answer, ask, ...(done && { done }), status: "taken" };
    }
    if (answer) {
      return {
        answer,
        ask,
        status: "refused",
        ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      };
    }
    return ask.withdrawn
      ? { ask, status: "withdrawn" }
      : { ask, status: "pending" };
  });
}

function askedInOrder(a: DeviceAsk, b: DeviceAsk): number {
  const later = a.at.getTime() - b.at.getTime();
  if (later !== 0) {
    return later;
  }
  return a.id < b.id ? -1 : 1;
}
