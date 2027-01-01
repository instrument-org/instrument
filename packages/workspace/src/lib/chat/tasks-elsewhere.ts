import {
  type AIGatewayModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway";
import ms from "ms";
import path from "node:path";
import { ulid } from "ulid";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { type DeviceId } from "../../schemas/device-id";
import { type Stopper } from "../../schemas/stop-notice";
import {
  askOfKind,
  type DeviceAsk,
  type DeviceAskState,
  type DeviceDoneGiven,
  type DeviceRefusal,
} from "../../schemas/device-ask";
import {
  deviceAskOfTaskAsk,
  type TaskAsk,
  taskAskOf,
} from "../../schemas/task-ask";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { listComputers } from "../computers";
import { TypedError } from "../errors";
import { getCurrentDate } from "../get-current-date";
import {
  chatDir,
  chatIds,
  chatLoggedSince,
  resolveChat,
  sessionOfChat,
} from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { ranForAsk, type TurnOutcome } from "../records/recorded-turns";
import { type SessionTurn, startsAgain } from "../records/session-turns";
import { workspacePlaces } from "../workspace-places";
import { report } from "../reporter";
import { isWorking, ownMessages } from "./activity";
import { writeAskDone, writeAsksDone } from "./asks-done";
import { addChildTask, type ChatTask } from "./children";
import { openOwnFileToRead, ownFolder } from "../own-file";
import { openAsksOf } from "./open-asks";
import {
  heardOf,
  mayBeAt,
  mayStillRun,
  type OpenTurn,
  openTurnsElsewhere,
} from "./open-elsewhere";
import { movedOnTo, moveStep, runRecords } from "./moved-turn";
import { WAKE_HOLD_MS } from "./wake-hold";
import { saveFailedTurn } from "./wake-queue";
import { type Workspace } from "../workspace";

/**
 * What a chat's devices ask one another to do (`deviceAsk` records in the
 * chat's own session), answered only by the device each names
 * (`deviceAnswer`), before it acts. Tasks: the computer named answers,
 * then starts the task once the chat's records reach it, and runs it
 * alone; the computer that asked reads how it goes from the task's log as
 * it arrives, and wakes the chat when its turn ends, when it has not
 * started a few minutes on, and when it was refused or not answered by
 * the give-up time, which takes the ask back. Stops: the computer running
 * the session ends its turn and writes the stop itself.
 */

/** How long an ask waits to start before the chat hears it has not. */
export const UNSTARTED_WAKE_MS = ms("2 minutes");

/**
 * How long after an ask, by its own clock, the named device still takes
 * it; older, it refuses it. Shorter than `GIVE_UP_MS` by more than the
 * clocks of two computers drift apart, so by the clocks it never takes an
 * ask the asking device has given up on. A take that syncs to the asking
 * device only after it gave up is told to the chat as taken after all.
 */
export const TAKE_MS = ms("8 minutes");

/** How long an ask goes unanswered before the asking device takes it back. */
export const GIVE_UP_MS = ms("10 minutes");

/** The longest an ask waits for an answer, whatever its `waitsUntil` says. */
export const HOLD_MS = ms("1 day");

/** When the asking device gives up on an ask, in ms: at its `waitsUntil`, where it has one. */
export function givesUpAt(ask: Pick<DeviceAsk, "at" | "waitsUntil">): number {
  const at = ask.at.getTime();
  const waitsUntil = ask.waitsUntil?.getTime() ?? 0;
  return Math.min(Math.max(waitsUntil, at + GIVE_UP_MS), at + HOLD_MS);
}

/** What the chat's devices asked one another, each with where it stands. */
export async function deviceAskStates(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
): Promise<DeviceAskState[]> {
  const asks = await ChatReads.deviceAsks({ chatId, sessionId: chatSessionId });
  return asks.isOk() ? asks.value : [];
}

/** The tasks a chat asked other computers to run, each as last written. */
export async function taskAsks(chatId: ChatId): Promise<TaskAsk[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  return (await deviceAskStates(chatId, chatSessionId)).flatMap((state) => {
    const task = taskAskOf(state);
    return task ? [task] : [];
  });
}

/** The ask a task of a chat was started from, when another computer was asked to run it. */
async function askForTask(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<TaskAsk | undefined> {
  return (await taskAsks(chatId)).find(({ id }) => id === sessionId);
}

/** The ask, when a task of the chat runs on a computer other than this one. */
export async function runsElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<TaskAsk | undefined> {
  const ask = await askForTask(chatId, sessionId);
  return ask && ask.device !== workspacePlaces().deviceId ? ask : undefined;
}

/**
 * The turn of a task of the chat that another computer started by itself,
 * as its own chat's agent does, and has under way. None once it ended: the
 * task is then any computer's to go on with.
 */
export async function begunElsewhere(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<OpenTurn | undefined> {
  const [turn] = await openTurnsElsewhere(chatId, sessionId);
  return turn && !isWorking(workspace, chatId, sessionId) ? turn : undefined;
}

/**
 * The computer a task of the chat runs on when it is not this one: the one
 * asked to run it, or one that has a turn of it under way.
 */
export async function taskComputerElsewhere(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<DeviceId | undefined> {
  return (
    (await runsElsewhere(chatId, sessionId))?.device ??
    (await begunElsewhere(workspace, chatId, sessionId))?.computer.device
  );
}

/** The device that ran a task's newest turn, still at work or done. */
export async function taskRanOn(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<DeviceId | undefined> {
  const turns = await ChatReads.turns({ chatId, sessionId });
  return turns.isOk() ? turns.value.at(-1)?.device : undefined;
}

/**
 * The ask, when a task of the chat runs here because another computer
 * asked: that computer reports it to the chat, so this one does not.
 */
export async function askedFromElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<TaskAsk | undefined> {
  const ask = await askForTask(chatId, sessionId);
  return ask && ask.from !== workspacePlaces().deviceId ? ask : undefined;
}

/**
 * Whether the turn of this computer that read a message is over, so one
 * running now is a later one: the turn it began, or for one that joined a
 * turn or waits behind it, that turn. A message the chat does not have
 * reads as over.
 */
async function turnOfMessageEnded(
  chatId: ChatId,
  sessionId: StoreId.Session,
  messageId: StoreId.Message,
): Promise<boolean> {
  const ref = { chatId, sessionId };
  const ids: StoreId.Message[] = (await ChatReads.messageIds(ref)).unwrapOr([]);
  const upTo = ids.slice(0, ids.indexOf(messageId) + 1);
  const turn = (await turnsHere(ref))?.findLast(({ message }) =>
    upTo.includes(message),
  );
  return turn === undefined || turn.standing === "over";
}

/** The turns this computer has run in a session, oldest first; none given where its records don't read. */
async function turnsHere(ref: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}): Promise<SessionTurn[] | undefined> {
  const here = chatRecords().device;
  const turns = await ChatReads.turns(ref);
  return turns.isOk()
    ? turns.value.filter(({ device }) => device === here)
    : undefined;
}

/**
 * What the chat has been told of a task through its notes: when it was last
 * told of a turn's end, whether it was told the task had not started, and
 * whether it was told the other computer took it.
 */
export interface Told {
  lastAt?: Date;
  taken: boolean;
  unstarted: boolean;
}

/** What the chat's own messages have told it of one task. */
export function toldOf(
  chatMessages: readonly SessionMessage.WithParts[],
  sessionId: StoreId.Session,
): Told {
  const told: Told = { taken: false, unstarted: false };
  for (const message of chatMessages) {
    for (const part of message.parts) {
      if (part.type !== "data-taskEvent") {
        continue;
      }
      for (const event of part.data.events) {
        if (event.sessionId !== sessionId) {
          continue;
        }
        if (event.status === "unstarted") {
          told.unstarted = true;
          told.taken ||= event.taken === true;
        } else {
          told.lastAt = message.metadata.createdAt;
        }
      }
    }
  }
  return told;
}

/** What the asking computer does about one of its asks now. */
export type AskStep =
  | { kind: "none" }
  | { kind: "unstarted" }
  | { kind: "taken" }
  | { kind: "takenAfterAll" }
  | { kind: "expired" }
  | { kind: "refused"; reason?: string }
  | { kind: "ended"; at: Date };

/**
 * What the asking computer does about an ask: tell the chat the task ended
 * a turn it has not heard of, that it has not started a few minutes on
 * (taken there or not), that it was taken after all once the ask had been
 * taken back here, or take it back once the computer refused it or it went
 * unanswered past the give-up time. A task stopped from here before it
 * started (`stopped`) is the stop's news, not this.
 */
export function askStep({
  ask,
  endedAt,
  now,
  started,
  stopped = false,
  told,
}: {
  ask: TaskAsk;
  endedAt: Date | undefined;
  now: Date;
  started: boolean;
  stopped?: boolean;
  told: Told;
}): AskStep {
  if (
    ask.withdrawn &&
    !stopped &&
    !told.taken &&
    (ask.status === "taken" || started)
  ) {
    return { kind: "takenAfterAll" };
  }
  if (started) {
    return endedAt !== undefined &&
      (told.lastAt === undefined || told.lastAt < endedAt)
      ? { at: endedAt, kind: "ended" }
      : { kind: "none" };
  }
  if (ask.withdrawn) {
    return { kind: "none" };
  }
  if (ask.status === "refused") {
    return {
      kind: "refused",
      ...(ask.reason === undefined ? {} : { reason: ask.reason }),
    };
  }
  const waited = now.getTime() - ask.at.getTime();
  // Taken, the task is the other computer's to start, however long that takes.
  if (ask.status !== "taken" && waited >= GIVE_UP_MS) {
    return { kind: "expired" };
  }
  if (waited < UNSTARTED_WAKE_MS || told.unstarted) {
    return { kind: "none" };
  }
  return ask.status === "taken" ? { kind: "taken" } : { kind: "unstarted" };
}

/**
 * A task of the chat asked of a computer, whose log is not in the chat's
 * records: where it stands from its ask, its answer and a stop asked of it,
 * as the chat's list of tasks shows it.
 */
interface UnstartedTask {
  status: { kind: "done" | "failed" | "running"; line: string };
  stoppable: boolean;
  task: ChatTask;
  working: boolean;
}

/** The tasks of the chat asked of a computer that have no log here yet. */
export async function unstartedTasks(chatId: ChatId): Promise<UnstartedTask[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  const states = await deviceAskStates(chatId, chatSessionId);
  // Who asked each stop, by the session it stops.
  const stopsAsked = new Map(
    states.flatMap((state) => {
      const stop = askOfKind(state.ask, "stop");
      return stop ? [[stop.stop.session, stop.stop.by] as const] : [];
    }),
  );
  const unstarted: UnstartedTask[] = [];
  for (const state of states) {
    const ask = taskAskOf(state);
    if (!ask || (await hasStarted(chatId, ask.id))) {
      continue;
    }
    const stoppedBy = stopsAsked.get(ask.id);
    unstarted.push({
      task: {
        chatId,
        createdAt: ask.at,
        handle: ask.handle,
        id: ask.id,
        ...(stoppedBy && { stoppedBy }),
        title: ask.title,
        updatedAt: ask.at,
      },
      ...unstartedStanding(
        ask,
        stoppedBy !== undefined,
        await computerName(ask.device),
      ),
    });
  }
  return unstarted;
}

/**
 * Where a task with no log here stands: stopped before it started, not
 * taken, given up on with no answer (it may still start there), or waiting
 * to be taken or, taken, to start.
 */
function unstartedStanding(
  ask: TaskAsk,
  stopped: boolean,
  name: string,
): Omit<UnstartedTask, "task"> {
  const ended = (kind: "done" | "failed", line: string) => ({
    status: { kind, line },
    stoppable: false,
    working: false,
  });
  const waiting = (line: string) => ({
    status: { kind: "running" as const, line },
    stoppable: true,
    working: true,
  });
  if (stopped) {
    return ended("done", `Stopped before it started on ${name}`);
  }
  if (ask.status === "refused") {
    return ended("failed", `Not started on ${name}`);
  }
  if (ask.status === "taken") {
    return waiting(`Starting on ${name}`);
  }
  return ask.withdrawn
    ? ended("failed", `No answer from ${name}`)
    : waiting(`Waiting for ${name}`);
}

/** A task this computer asked another to run, which its records leave to be done. */
export interface TaskOut {
  device: DeviceId;
  /**
   * When its turn was last written to, in ms, once it began there: a launch
   * of that computer's app since then cut the turn off. Absent before it
   * begins, and for one a launch starts again.
   */
  heardAt?: number;
}

/**
 * The tasks of the chat this computer asked others to run and is still to
 * hear the end of, as the records say: asked or taken and not started, or
 * with a turn at work. One at rest on a card is not, as one here is not.
 */
export async function tasksOutOf(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
): Promise<TaskOut[]> {
  const here = workspacePlaces().deviceId;
  const states = await deviceAskStates(chatId, chatSessionId);
  const stopped = new Set(
    states.flatMap(({ ask }) => askOfKind(ask, "stop")?.stop.session ?? []),
  );
  const out: TaskOut[] = [];
  for (const state of states) {
    const task = taskAskOf(state);
    if (!task || task.from !== here || task.device === here) {
      continue;
    }
    if (!(await hasStarted(chatId, task.id))) {
      if (
        task.status !== "refused" &&
        !stopped.has(task.id) &&
        (task.status === "taken" || !task.withdrawn)
      ) {
        out.push({ device: task.device });
      }
      continue;
    }
    const turns = await ChatReads.turns({ chatId, sessionId: task.id });
    const turn = turns.unwrapOr([]).at(-1);
    if (turn && turn.standing !== "atWork") {
      continue;
    }
    const heardAt = turn && heardOf(turn);
    out.push({
      device: task.device,
      ...(heardAt && { heardAt: heardAt.getTime() }),
    });
  }
  return out;
}

/**
 * Whether any of these tasks is still due from its computer: one that is
 * awake and can still be at it (`mayBeAt`).
 * One asleep or closed says nothing for as long as it is, so its task holds
 * nobody back.
 */
export async function isAnyStillDue(out: readonly TaskOut[]): Promise<boolean> {
  if (out.length === 0) {
    return false;
  }
  const now = new Date();
  const computers = await listComputers({ now });
  return out.some(({ device, heardAt }) => {
    const computer = computers.find((each) => each.device === device);
    return (
      computer?.state.kind === "awake" &&
      mayBeAt(
        computer,
        heardAt === undefined ? undefined : new Date(heardAt),
        now,
      )
    );
  });
}

/** Whether a task's own log is in the chat's records yet. */
async function hasStarted(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  return (await ChatReads.session({ chatId, sessionId })).isOk();
}

/** Takes an ask back: the computer it named no longer starts it. */
async function withdrawAsk(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  ask: TaskAsk,
): Promise<void> {
  const written = await ChatWrites.deviceAsk(
    chatId,
    chatSessionId,
    deviceAskOfTaskAsk({ ...ask, withdrawn: true }),
  );
  if (written.isErr()) {
    throw written.error;
  }
}

/** The chats this process has seen asks in, which the clock checks. */
const chatsWithAsks = new Set<ChatId>();

/** Has the clock check a chat's asks from now on. */
export function watchAsks(chatId: ChatId): void {
  chatsWithAsks.add(chatId);
}

/**
 * The chats whose asks the clock checks, each dropped once none of its asks
 * is open and none of its tasks is still to be done.
 */
export function watchedAsks(): ChatId[] {
  return [...chatsWithAsks];
}

export function unwatchAsks(chatId: ChatId): void {
  chatsWithAsks.delete(chatId);
}

type TaskEvent = SessionMessageDataPart.TaskEventDataPart["events"][number];

/**
 * What a chat is to be told of a task this computer asked another to run:
 * a turn of it ended, or a note on the ask or on a stop of it, which wakes
 * the chat unless `quiet`, when it is read with the chat's next turn.
 */
export type AskNews =
  | { kind: "ended"; sessionId: StoreId.Session; stoppedBy?: Stopper }
  | { event: TaskEvent; kind: "note"; quiet?: true };

/**
 * The end of each asked task's latest turn this process has told its chat
 * of, so a runner whose clock is ahead of this one's is not reported again
 * until this clock passes its own.
 */
const reportedEnds = new Map<StoreId.Session, number>();

/**
 * The stop asks whose answer this process has told the chat of, so one
 * whose note is still waiting to be written is not told again.
 */
const reportedStops = new Set<string>();

/**
 * What a chat is to be told of the tasks this computer asked others to run,
 * from their logs and answers as they have arrived: a turn ended that the
 * chat has not heard of, an ask not started a few minutes on, one taken
 * after it was taken back, one refused or not answered by the give-up time,
 * which this takes back, and what came of a stop asked of one. Has the
 * clock check the chat while any of its asks waits on time or any of its
 * tasks is still to be done (`tasksOutOf`), and stops once none is.
 */
export async function newsOfAsks(
  id: ChatId,
  now = getCurrentDate(),
): Promise<AskNews[]> {
  const chatId = resolveChat(id);
  const chatSessionId = chatId ? sessionOfChat(chatId) : undefined;
  if (!chatId || chatSessionId === undefined) {
    return [];
  }
  const here = workspacePlaces().deviceId;
  const states = (await deviceAskStates(chatId, chatSessionId)).filter(
    ({ ask }) => ask.from === here,
  );
  const ours = states.flatMap((state) => {
    const task = taskAskOf(state);
    return task ? [task] : [];
  });
  if (ours.length === 0) {
    unwatchAsks(chatId);
    return [];
  }
  watchAsks(chatId);
  const stops = states.flatMap((state) => {
    const stop = askOfKind(state.ask, "stop");
    return stop ? [{ state, stop: stop.stop }] : [];
  });
  const chatMessages = await ownMessages({ chatId, sessionId: chatSessionId });
  const news: AskNews[] = [];
  let open = false;
  for (const ask of ours) {
    const started = await hasStarted(chatId, ask.id);
    const ended = started ? await taskTurnEnd(chatId, ask.id) : undefined;
    const endedAt = ended?.at;
    const told = toldOf(chatMessages, ask.id);
    const facts = {
      ask,
      endedAt,
      now,
      started,
      stopped: stops.some(({ stop }) => stop.session === ask.id),
    };
    let step = askStep({ ...facts, told });
    if (step.kind === "takenAfterAll") {
      news.push({ event: await unstartedEvent(ask, step), kind: "note" });
      step = askStep({ ...facts, told: { ...told, taken: true } });
    }
    open ||=
      !ask.withdrawn &&
      step.kind !== "refused" &&
      step.kind !== "expired" &&
      (!started || endedAt === undefined);
    if (step.kind === "ended") {
      if (reportedEnds.get(ask.id) !== step.at.getTime()) {
        reportedEnds.set(ask.id, step.at.getTime());
        news.push({
          kind: "ended",
          sessionId: ask.id,
          ...(ended?.stoppedBy && { stoppedBy: ended.stoppedBy }),
        });
      }
    } else if (step.kind !== "none" && step.kind !== "takenAfterAll") {
      if (step.kind === "refused" || step.kind === "expired") {
        await withdrawAsk(chatId, chatSessionId, ask);
      }
      news.push({ event: await unstartedEvent(ask, step), kind: "note" });
    }
  }
  for (const { state, stop } of stops) {
    const task = ours.find(({ id: taskId }) => taskId === stop.session);
    if (state.status === "pending" || state.status === "withdrawn" || !task) {
      continue;
    }
    if (reportedStops.has(state.ask.id)) {
      continue;
    }
    const told = toldOf(chatMessages, task.id);
    if (told.lastAt !== undefined && told.lastAt >= state.ask.at) {
      continue;
    }
    const event = await stopEvent(chatId, task, state, stop.by);
    if (event) {
      reportedStops.add(state.ask.id);
      news.push({
        event,
        kind: "note",
        ...(stop.by === "person" ? { quiet: true } : {}),
      });
    }
  }
  // An ask taken back is not open, but one taken all the same still holds the
  // chat at work, until the clock sees its computer go to sleep.
  if (!open && (await tasksOutOf(chatId, chatSessionId)).length === 0) {
    unwatchAsks(chatId);
  }
  return news;
}

/**
 * What the chat is told of a stop asked of another computer once it is
 * answered, when the task's own log does not tell it: the task was stopped
 * before it started there, it had already ended, or the stop was refused.
 * None for a stop that ended a turn (that turn's end says so), or for a
 * task this computer took back before it was answered, which `task stop`
 * already said.
 */
async function stopEvent(
  chatId: ChatId,
  task: TaskAsk,
  state: Extract<DeviceAskState, { status: "refused" | "taken" }>,
  by: Stopper,
): Promise<TaskEvent | undefined> {
  const name = await computerName(task.device);
  const fields = {
    handle: task.handle,
    sessionId: task.id,
    status: "done" as const,
    title: task.title,
  };
  const outcome = (kind: "finished" | "notStopped" | "stopped") => ({
    elsewhere: { computer: name, outcome: kind },
  });
  if (state.status === "taken") {
    if (state.answer.reason !== "unstarted") {
      return undefined;
    }
    return by === "person"
      ? {
          ...fields,
          ended: `Stopped by the user before it started on ${name}`,
          stoppedBy: "person",
        }
      : {
          ...fields,
          ended: `Stopped by you before it started on ${name}`,
          ...outcome("stopped"),
        };
  }
  if (
    task.withdrawn &&
    task.status !== "taken" &&
    !(await hasStarted(chatId, task.id))
  ) {
    return undefined;
  }
  if (state.reason === "ended") {
    return {
      ...fields,
      ended: `Already finished on ${name} when the stop reached it`,
      ...outcome("finished"),
    };
  }
  const because = refusedBecause(state.reason);
  return {
    ...fields,
    ended: `Not stopped on ${name}${because ? `, since ${because}` : ""}`,
    ...outcome("notStopped"),
  };
}

/**
 * When a task's latest turn ended, as its log says, and who stopped it when
 * a stop ended it. None while it runs or is at rest on a card.
 */
async function taskTurnEnd(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<{ at: Date; stoppedBy?: Stopper } | undefined> {
  const ref = { chatId, sessionId };
  const turn = (await ChatReads.turns(ref)).unwrapOr([]).at(-1);
  if (turn?.standing !== "over" || turn.ended === undefined) {
    return undefined;
  }
  const { at, how } = turn.ended;
  const session = await ChatReads.session(ref);
  const stoppedBy = session.isOk() ? session.value.stoppedBy : undefined;
  const stopped = (await ChatReads.stopped(ref)).unwrapOr(undefined);
  if (how === "finished" || !stoppedBy || !stopped) {
    return { at };
  }
  // Who stopped it is written once the turn is over, so it can arrive after
  // the end does.
  return { at: stopped.at > at ? stopped.at : at, stoppedBy };
}

/** What each refusal reason says in a note on an ask refused. */
const REFUSED_BECAUSE: Record<DeviceRefusal, string> = {
  answered: "another computer had already replied",
  ended: "it had already ended there",
  expired: "the ask reached it too late",
  future: "the clocks of the two computers disagree",
  "missing-file": "what the task carries on from never reached it",
  "no-model": "it cannot run the model asked for",
  finished: "another computer had already finished it",
  "unknown-kind": "its Instrument is older than this one",
};

function refusedBecause(reason: string | undefined): string | undefined {
  return reason !== undefined && reason in REFUSED_BECAUSE
    ? REFUSED_BECAUSE[reason as DeviceRefusal] // checked just above
    : undefined;
}

async function computerName(device: string): Promise<string> {
  return (
    (await listComputers()).find((computer) => computer.device === device)
      ?.name ?? "the other computer"
  );
}

/** The note on an asked task that has not started here, or was taken after all. */
async function unstartedEvent(
  ask: TaskAsk,
  step: Exclude<AskStep, { kind: "ended" } | { kind: "none" }>,
): Promise<TaskEvent> {
  const taken = step.kind === "taken" || step.kind === "takenAfterAll";
  return {
    ...(step.kind === "takenAfterAll" && {
      elsewhere: {
        computer: await computerName(ask.device),
        outcome: "running",
      },
    }),
    ended: await unstartedLine(ask, step),
    handle: ask.handle,
    sessionId: ask.id,
    status: "unstarted",
    ...(taken ? { taken: true } : {}),
    title: ask.title,
  };
}

/** Why an asked task has not started, in the line its note gives. */
async function unstartedLine(
  ask: { at: Date; device: string },
  step: Exclude<AskStep, { kind: "ended" } | { kind: "none" }>,
): Promise<string> {
  const computer = (await listComputers()).find(
    ({ device }) => device === ask.device,
  );
  const name = computer?.name ?? "The other computer";
  if (step.kind === "expired") {
    return `${name} has not answered in ${ms(GIVE_UP_MS, { long: true })}, so the ask was taken back, though it may still start there`;
  }
  if (step.kind === "refused") {
    const because = refusedBecause(step.reason);
    return `${name} did not take it${because ? ` (${because})` : ""}, so the ask was taken back`;
  }
  if (step.kind === "takenAfterAll") {
    return `${name} took it after the ask was taken back, so it runs there after all`;
  }
  const state =
    computer?.state.kind === "asleep" || computer?.state.kind === "closed"
      ? `, and has been ${computer.state.kind === "asleep" ? "asleep" : "closed"} since ${computer.state.since.toISOString()}`
      : "";
  return step.kind === "taken"
    ? `${name} took it and has not started it yet${state}`
    : `${name} has not started it yet${state}`;
}

/**
 * How far back a chat this computer wrote to is looked through at launch:
 * for its own asks left open, since an ask taken back or refused, or whose
 * task ended, while the app was closed is still news for a day; and for
 * tasks it took and has not started, since it starts one it took however
 * long ago.
 */
const OPEN_ASKS_LOOK_BACK_MS = ms("1 day");

/**
 * Has the clock check again the chats with asks this computer made that
 * were open, or whose tasks were still to be done, when the app last closed,
 * found among the chats this computer wrote to within
 * `OPEN_ASKS_LOOK_BACK_MS`.
 */
export async function watchAsksLeftOpen(now = getCurrentDate()): Promise<void> {
  // The device the records name this computer's files by.
  const writer = chatRecords().device;
  for (const chatId of chatIds()) {
    const chatSessionId = sessionOfChat(chatId);
    if (
      chatSessionId === undefined ||
      !(await chatLoggedSince(
        chatId,
        writer,
        now.getTime() - OPEN_ASKS_LOOK_BACK_MS,
      ))
    ) {
      continue;
    }
    const open = (await asksMadeHere(chatId)).some((ask) => !ask.withdrawn);
    if (open || (await tasksOutOf(chatId, chatSessionId)).length > 0) {
      watchAsks(chatId);
    }
  }
}

/** The asks of a chat this computer made. */
async function asksMadeHere(chatId: ChatId): Promise<TaskAsk[]> {
  const here = workspacePlaces().deviceId;
  return (await taskAsks(chatId)).filter(({ from }) => from === here);
}

/** What this computer does for an ask it takes. */
export interface AskActions {
  /** Starts a task another computer asked this one to run. */
  startTask: (
    chatId: ChatId,
    chatSessionId: StoreId.Session,
    ask: TaskAsk,
  ) => Promise<unknown>;
  /**
   * Whether a session of the chat has something here a stop ends: a turn
   * at work, or one that ended on a card still waiting for the person.
   */
  stoppable: (chatId: ChatId, sessionId: StoreId.Session) => Promise<boolean>;
  /**
   * Ends a session's turn here, or takes it off its cards, writing the stop
   * as `by`; with `tasks`, the tasks the chat started on this computer too.
   */
  stop: (
    chatId: ChatId,
    sessionId: StoreId.Session,
    by: Stopper,
    also?: { tasks: boolean },
  ) => Promise<unknown>;
  /**
   * The model a turn of the chat asks for, on this computer, as another
   * computer listed it from this one's `models.json`, or this computer's
   * default model where the ask names none; none where this computer cannot
   * run it.
   */
  turnModel: (
    chatId: ChatId,
    listed: ListedModelRef | undefined,
  ) => Promise<AIGatewayModel.Type | undefined>;
  /**
   * Runs the chat's turn for a message another computer wrote to its
   * records, for the turn ask `ask`; with `notes`, the notes already written
   * for it, which start the turn again.
   */
  runTurn: (
    chatId: ChatId,
    message: SessionMessage.UserWithParts,
    model: AIGatewayModel.Type,
    run: {
      ask: string;
      choice?: ModelChoice | undefined;
      notes?: SessionMessage.UserWithParts | undefined;
    },
  ) => Promise<unknown>;
  /** Has the chat's asks looked at again in a while: a turn waits on another computer. */
  lookAgain?: (chatId: ChatId, inMs: number) => void;
  /**
   * Ends a turn taken here that cannot run, for the turn ask `ask` of a
   * message, with an error reply the asker reads: `error`, or without one
   * that the model it asked for is not here.
   */
  failTurn: (
    chatId: ChatId,
    sessionId: StoreId.Session,
    turn: { ask: string; error?: unknown; message: StoreId.Message },
  ) => Promise<unknown>;
}

/**
 * A model as a computer lists it in its `models.json`, with the connection
 * the person picked for it there, where they picked one (`connections.json`).
 */
export type ListedModelRef = {
  connection?: string | undefined;
  id: string;
  name: string;
  provider: string;
};

/**
 * Answers the asks of this computer in the chats any computer wrote to
 * within `HOLD_MS`, and starts the tasks it took and has not started there:
 * what reached it or was left while the app was closed, which no arrival
 * brings again.
 */
export async function answerAsksLeftHere(
  workspace: Workspace,
  actions: AskActions,
  now = getCurrentDate(),
): Promise<void> {
  for (const chatId of chatIds()) {
    if (await chatLoggedSince(chatId, undefined, now.getTime() - HOLD_MS)) {
      await answerAsksHere(workspace, chatId, actions, now);
    }
  }
}

/**
 * The chats whose asks of this computer wait on something no arrival of
 * the log brings: a task it took that failed to start, a turn whose files
 * have not arrived. The clock looks at them again.
 */
const chatsToLookAgain = new Set<ChatId>();

/** Answers again, once, the asks of each chat waiting on the clock. */
export async function answerAsksAgain(
  workspace: Workspace,
  actions: AskActions,
  now = getCurrentDate(),
): Promise<void> {
  const chats = [...chatsToLookAgain];
  chatsToLookAgain.clear();
  for (const chatId of chats) {
    await answerAsksHere(workspace, chatId, actions, now);
  }
}

/**
 * How long a task or turn taken here is tried again while its start fails on what
 * waiting can bring (`waitingCanFix`), from its first failure, before it
 * ends failed as any other failed start does.
 */
export const START_RETRY_MS = ms("5 minutes");

/**
 * When each task (by its session) and turn (by its ask) taken here first
 * failed to start, in this process.
 */
const startFailedAt = new Map<string, number>();

/** The errors of a file the copier has not brought, or brought half of. */
const WAITING_CODES = new Set([
  "EAGAIN",
  "EBUSY",
  "EDEADLK",
  "EMFILE",
  "ENFILE",
  "ENOENT",
  "ETIMEDOUT",
]);

/**
 * Whether an error starting a task can clear by waiting: a record or file
 * not read, missing or half there, which the copier may yet bring, anywhere
 * in its causes. Anything else, a model this computer cannot reach among
 * them, fails the same way on every try.
 */
function waitingCanFix(error: unknown): boolean {
  for (let at = error; at instanceof Error; at = at.cause) {
    if (
      at instanceof TypedError.FileSystem ||
      at instanceof TypedError.NotFound ||
      at instanceof TypedError.Parse ||
      at instanceof TypedError.Storage
    ) {
      return true;
    }
    if (
      "code" in at &&
      typeof at.code === "string" &&
      WAITING_CODES.has(at.code)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Ends a task taken here that could not start as a turn that fails ends,
 * in its own log, writing that log first when the start wrote none: the
 * computer that asked reads its turn as ended, failed, with `error`.
 */
async function endUnstarted(
  workspace: Workspace,
  chatId: ChatId,
  task: TaskAsk,
  error: unknown,
): Promise<void> {
  if (!(await hasStarted(chatId, task.id))) {
    const now = getCurrentDate();
    await addChildTask(chatId, {
      createdAt: now,
      forkedAtMessageId: task.forkedAt,
      handle: task.handle,
      id: task.id,
      title: task.title,
      updatedAt: now,
    });
  }
  const own = await ChatReads.messageIds({ chatId, sessionId: task.id });
  await saveFailedTurn(workspace, chatId, task.id, error, {
    after: own.unwrapOr([]).at(-1) ?? task.forkedAt,
  });
}

/** The turn asks this process has run, each once. */
const turnsRunHere = new Set<string>();

/** Whether this process has set a turn ask going, or found it was. */
export function hasRunHere(ask: string): boolean {
  return turnsRunHere.has(ask);
}

/** When this process first read each turn ask that waits on another computer, in ms. */
const heldSince = new Map<string, number>();

/** When this process first read each turn ask it has not answered, in ms. */
const turnAsksReadAt = new Map<string, number>();

/**
 * Answers each ask of a chat that names this computer and that it has not
 * answered: refused with the first reason that holds, otherwise taken, then
 * carried out. An ask taken back, or older than the asking computer waits
 * for an answer, gets none: that computer has stopped listening, and an
 * answer would only wake an old chat. A task waits for what it carries on
 * from to arrive, until the ask is too old to take. A task taken here is
 * this computer's to start, however long ago it was taken, unless a stop
 * was asked for it first. One whose start failed on what waiting can bring
 * is tried again on the next look, for `START_RETRY_MS`; any other failed
 * start ends the task failed in its log, once. A turn whose message has
 * since been asked of another computer is never begun here, and is stopped
 * when it has. One moved here from another computer waits on that one
 * (`moveStep`), and is looked at again. Callers run it one call at a time,
 * so one ask is answered once.
 */
export async function answerAsksHere(
  workspace: Workspace,
  chatId: ChatId,
  actions: AskActions,
  now = getCurrentDate(),
): Promise<void> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return;
  }
  // The device this computer's answers are written as, the only one an
  // ask naming it counts an answer from.
  const here = chatRecords().device;
  const states = await deviceAskStates(chatId, chatSessionId);
  const stopsHere = states.flatMap((state) => {
    const stop = askOfKind(state.ask, "stop");
    return stop && stop.device === here && state.status !== "refused"
      ? [stop.stop]
      : [];
  });
  // The tasks a stop was asked of this computer for, which it never starts.
  const stopsAsked = new Set(stopsHere.map(({ session }) => session));
  // The turns, by their asks.
  const turnStopsAsked = new Set(stopsHere.map(({ ask }) => ask));
  const start = async (task: TaskAsk) => {
    if (
      stopsAsked.has(task.id) ||
      (await hasStarted(chatId, task.id)) ||
      !(await holdsMessage(chatId, chatSessionId, task.forkedAt))
    ) {
      return;
    }
    try {
      await actions.startTask(chatId, chatSessionId, task);
      startFailedAt.delete(task.id);
    } catch (error) {
      report(error);
      const firstAt = startFailedAt.get(task.id) ?? now.getTime();
      // A start that wrote the task's log is never tried again, so it ends
      // here whatever failed.
      if (
        waitingCanFix(error) &&
        now.getTime() - firstAt < START_RETRY_MS &&
        !(await hasStarted(chatId, task.id))
      ) {
        startFailedAt.set(task.id, firstAt);
        chatsToLookAgain.add(chatId);
        return;
      }
      startFailedAt.delete(task.id);
      await endUnstarted(workspace, chatId, task, error);
    }
  };
  // A turn taken here runs once. One cut off before it replied (the app went
  // without quitting) starts again, from the notes it wrote. One whose start
  // failed on what waiting can bring is tried again, as a task is, and no
  // later message runs before it.
  const startsAwaited = new Set<string>();
  // The turns found over, or never to be begun, as this process first looked.
  const foundOver = new Set<string>();
  const leaveOver = (ask: string) => {
    turnsRunHere.add(ask);
    foundOver.add(ask);
  };
  const runTurn = async (
    ask: string,
    turn: {
      choice?: ModelChoice | undefined;
      message: StoreId.Message;
      model?: ListedModelRef | undefined;
    },
    done?: DeviceDoneGiven,
  ) => {
    if (
      startsAwaited.size > 0 ||
      turnsRunHere.has(ask) ||
      turnStopsAsked.has(ask)
    ) {
      return;
    }
    const history = await ChatReads.history({
      chatId,
      sessionId: chatSessionId,
    });
    const turns = await turnsHere({ chatId, sessionId: chatSessionId });
    if (history.isErr() || !turns) {
      chatsToLookAgain.add(chatId);
      return;
    }
    const at = turns.findLastIndex((each) => each.ask === ask);
    const begun = turns[at];
    if (
      (begun &&
        (!startsAgain(begun) ||
          turns.slice(at + 1).some(({ replies }) => replies.length > 0))) ||
      (done && !(begun && begun.at > done.at))
    ) {
      leaveOver(ask);
      return;
    }
    const notes = history.value.messages.find(
      (each): each is SessionMessage.UserWithParts =>
        each.role === "user" && each.metadata.turnAsk === ask,
    );
    // Stopped while it waited behind another: the person's to send again.
    if (turns.some(({ held }) => held?.includes(ask))) {
      leaveOver(ask);
      return;
    }
    // A message that joined a turn already running has notes and no turn of
    // its own. A reply after the notes is that turn's, which read it.
    const { messages } = history.value;
    if (
      !begun &&
      notes &&
      messages
        .slice(messages.indexOf(notes) + 1)
        .some(({ role }) => role === "assistant")
    ) {
      leaveOver(ask);
      return;
    }
    const message = await arrivedMessage(chatId, chatSessionId, turn.message);
    if (!message) {
      return;
    }
    turnsRunHere.add(ask);
    try {
      const model = await actions.turnModel(chatId, turn.model);
      if (model) {
        await actions.runTurn(chatId, message, model, {
          ask,
          choice: turn.choice,
          notes,
        });
      } else {
        await failTurn(ask, turn.message);
      }
      startFailedAt.delete(ask);
    } catch (error) {
      report(error);
      const firstAt = startFailedAt.get(ask) ?? now.getTime();
      if (waitingCanFix(error) && now.getTime() - firstAt < START_RETRY_MS) {
        turnsRunHere.delete(ask);
        startFailedAt.set(ask, firstAt);
        startsAwaited.add(ask);
        chatsToLookAgain.add(chatId);
        return;
      }
      startFailedAt.delete(ask);
      await failTurn(ask, turn.message, error);
    }
  };
  // Its reply can land in a turn already at work, which it is no part of, so
  // the ask is said to be done here.
  const failTurn = async (
    ask: string,
    message: StoreId.Message,
    error?: unknown,
  ) => {
    await actions.failTurn(chatId, chatSessionId, { ask, error, message });
    await writeAskDone(chatId, chatSessionId, {
      ask,
      how: "failed" satisfies TurnOutcome,
    });
  };
  // An earlier message still waits for its files, so no later one is
  // answered before it: the person's messages run in the order sent.
  let earlierTurnWaits = false;
  let lookInMs: number | undefined;
  for (const state of states) {
    if (state.ask.device !== here || state.status === "refused") {
      continue;
    }
    const task = taskAskOf(state);
    const turn = askOfKind(state.ask, "turn");
    if (turn && movedOnTo(turn, states)) {
      if (
        state.status === "taken" &&
        !turnStopsAsked.has(turn.id) &&
        (await turnBegunHere(chatId, chatSessionId, turn.id)) === "newest" &&
        (await actions.stoppable(chatId, chatSessionId))
      ) {
        await actions.stop(chatId, chatSessionId, "person", { tasks: true });
      }
      continue;
    }
    if (state.status === "taken") {
      if (task) {
        await start(task);
      }
      if (turn) {
        await runTurn(turn.id, turn.turn, state.done);
      }
      continue;
    }
    const age = now.getTime() - state.ask.at.getTime();
    const stop = askOfKind(state.ask, "stop");
    // A stop naming the run it stops can stop nothing else, so it is
    // carried out however late it is read: this computer was asleep.
    const namesItsRun =
      stop?.stop.ask !== undefined || stop?.stop.message !== undefined;
    if (
      state.ask.withdrawn ||
      (now.getTime() >= givesUpAt(state.ask) && !namesItsRun)
    ) {
      continue;
    }
    const answer = async (
      answered:
        | { reason: DeviceRefusal; result: "refused" }
        | { reason?: "unstarted"; result: "taken" },
    ) => {
      const written = await ChatWrites.deviceAnswer(chatId, chatSessionId, {
        ask: state.ask.id,
        ...answered,
      });
      if (written.isErr()) {
        throw written.error;
      }
      turnAsksReadAt.delete(state.ask.id);
    };
    const refuse = (reason: DeviceRefusal) =>
      answer({ reason, result: "refused" });
    if (!task && !stop && !turn) {
      await refuse("unknown-kind");
    } else if (-age > TAKE_MS && !namesItsRun) {
      await refuse("future");
    } else if (turn) {
      const message = await arrivedMessage(
        chatId,
        chatSessionId,
        turn.turn.message,
      );
      const readAt = turnAsksReadAt.get(turn.id) ?? now.getTime();
      turnAsksReadAt.set(turn.id, readAt);
      const readMsAgo = now.getTime() - readAt;
      const isLate = age >= TAKE_MS;
      if (now.getTime() >= givesUpAt(turn) - (GIVE_UP_MS - TAKE_MS)) {
        await refuse(message ? "expired" : "missing-file");
      } else if (isLate && !message && readMsAgo >= TAKE_MS) {
        // It holds back every later message, so its files get no longer to
        // arrive than those of one asked while this computer was awake.
        await refuse("missing-file");
      } else if (isLate && (await hasReplySince(chatId, chatSessionId, turn))) {
        await refuse("answered");
      } else if (isLate && readMsAgo < WAKE_HOLD_MS) {
        // What was written while this computer was asleep (the ask taken
        // back, a reply from another computer) can arrive after the ask does.
        earlierTurnWaits = true;
        lookInMs = Math.min(lookInMs ?? Infinity, WAKE_HOLD_MS - readMsAgo);
      } else if (earlierTurnWaits || startsAwaited.size > 0 || !message) {
        // The copier brings the files a message took along apart from the log.
        earlierTurnWaits = true;
        chatsToLookAgain.add(chatId);
      } else {
        const records = await runRecords(chatId, chatSessionId);
        const heldAt = heldSince.get(turn.id) ?? now.getTime();
        const step =
          records &&
          (await moveStep(turn, records, now.getTime() - heldAt, now));
        if (step?.kind === "wait") {
          heldSince.set(turn.id, heldAt);
          earlierTurnWaits = true;
          lookInMs = Math.min(lookInMs ?? Infinity, step.lookInMs);
          continue;
        }
        heldSince.delete(turn.id);
        if (step?.kind === "finished") {
          await refuse("finished");
        } else if (await actions.turnModel(chatId, turn.turn.model)) {
          await answer({ result: "taken" });
          await runTurn(turn.id, turn.turn);
        } else {
          await refuse("no-model");
        }
      }
    } else if (task) {
      const ready = await holdsMessage(chatId, chatSessionId, task.forkedAt);
      if (age >= TAKE_MS) {
        await refuse(ready ? "expired" : "missing-file");
      } else if (ready) {
        await answer({ result: "taken" });
        await start(task);
      }
    } else if (stop) {
      if (age >= TAKE_MS && !namesItsRun) {
        await refuse("expired");
        continue;
      }
      if (stop.stop.message !== undefined && stop.stop.ask === undefined) {
        const { session } = stop.stop;
        if (
          !(await turnOfMessageEnded(chatId, session, stop.stop.message)) &&
          (await actions.stoppable(chatId, session))
        ) {
          await answer({ result: "taken" });
          await actions.stop(chatId, session, stop.stop.by, {
            tasks: stop.stop.tasks === true,
          });
        } else {
          await refuse("ended");
        }
        continue;
      }
      // The run it stops: the task or turn ask it names, taken here, of its session.
      const target = states.find((each) =>
        stop.stop.ask === undefined
          ? taskAskOf(each)?.id === stop.stop.session
          : each.ask.id === stop.stop.ask,
      );
      const takenHere =
        target?.ask.device === here && target.status === "taken";
      if (
        takenHere &&
        askOfKind(target.ask, "turn") &&
        stop.stop.session === chatSessionId
      ) {
        const begun = await turnBegunHere(chatId, chatSessionId, target.ask.id);
        if (begun === "no" && !target.done) {
          await answer({ reason: "unstarted", result: "taken" });
        } else if (
          begun === "newest" &&
          (await actions.stoppable(chatId, chatSessionId))
        ) {
          await answer({ result: "taken" });
          await actions.stop(chatId, chatSessionId, stop.stop.by, {
            tasks: stop.stop.tasks === true,
          });
        } else {
          await refuse("ended");
        }
        continue;
      }
      const run = takenHere ? taskAskOf(target) : undefined;
      if (run?.id !== stop.stop.session) {
        await refuse("ended");
      } else if (!(await hasStarted(chatId, run.id))) {
        await answer({ reason: "unstarted", result: "taken" });
      } else if (await actions.stoppable(chatId, run.id)) {
        await answer({ result: "taken" });
        await actions.stop(chatId, run.id, stop.stop.by);
      } else {
        await refuse("ended");
      }
    }
  }
  if (lookInMs !== undefined) {
    actions.lookAgain?.(chatId, lookInMs);
  }
  await writeAsksDone(workspace, chatId, {
    wasRun: (ask) => foundOver.has(ask),
  });
}

/**
 * Whether the turn an ask is for has begun here and is the newest turn this
 * computer began in the chat, or `past` once a later one has. One cut off
 * before it replied, which this process has not started again, has not. A
 * message sent into a turn under way is that turn's, read by it yet or not.
 */
async function turnBegunHere(
  chatId: ChatId,
  sessionId: StoreId.Session,
  ask: string,
): Promise<"newest" | "no" | "past"> {
  const turns = await turnsHere({ chatId, sessionId });
  if (!turns) {
    return "past";
  }
  const at = turns.findLastIndex((each) => ranForAsk(each, ask));
  const turn = turns[at];
  if (turn === undefined) {
    return turnsRunHere.has(ask) && turns.at(-1)?.standing === "atWork"
      ? "newest"
      : "no";
  }
  if (at < turns.length - 1) {
    return "past";
  }
  return turnsRunHere.has(ask) || !startsAgain(turn) ? "newest" : "no";
}

/** What asking another computer to stop a task of the chat came to. */
export type StopAsked =
  /** The task does not run elsewhere, or has nothing there a stop ends. */
  | { kind: "none" }
  /** Its ask had no answer yet: taken back, and a stop asked in case it was taken meanwhile. */
  | { device: string; kind: "withdrawn" }
  /** A stop asked of the computer that took it; `unstarted` when it has not started there yet. */
  | { device: string; kind: "asked"; unstarted: boolean }
  /** A stop asked of the computer that started it by itself, whose log alone says when it has. */
  | { device: string; kind: "askedOfStarter" };

/**
 * Asks the computer a task of the chat runs on to stop it: a `deviceAsk`
 * of kind `stop`, naming the task's ask, which that computer answers by
 * ending the turn (or taking the task off its cards) and writing the stop
 * as `by`, or, for a task it took and has not started, by never starting
 * it. An ask not answered yet is taken back as well. One a computer started
 * by itself is stopped by the message its turn began from.
 */
export async function askStopElsewhere(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
  by: Stopper,
): Promise<StopAsked> {
  const chatSessionId = sessionOfChat(chatId);
  const task = await runsElsewhere(chatId, sessionId);
  const begun = task
    ? undefined
    : await begunElsewhere(workspace, chatId, sessionId);
  if (chatSessionId !== undefined && begun) {
    const { device } = begun.computer;
    if (!begun.stopAsked) {
      const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
        at: getCurrentDate(),
        device,
        from: workspacePlaces().deviceId,
        id: ulid(),
        kind: "stop",
        stop: { by, message: begun.message, session: sessionId },
      });
      if (written.isErr()) {
        throw written.error;
      }
    }
    return { device, kind: "askedOfStarter" };
  }
  if (
    chatSessionId === undefined ||
    !task ||
    task.status === "refused" ||
    (task.withdrawn && task.status !== "taken")
  ) {
    return { kind: "none" };
  }
  const started = await hasStarted(chatId, sessionId);
  const askStop = async () => {
    const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
      at: getCurrentDate(),
      device: task.device,
      from: workspacePlaces().deviceId,
      id: ulid(),
      kind: "stop",
      stop: { ask: task.ask, by, session: sessionId },
    });
    if (written.isErr()) {
      throw written.error;
    }
  };
  if (!started && task.status === "pending") {
    await withdrawAsk(chatId, chatSessionId, task);
    await askStop();
    return { device: task.device, kind: "withdrawn" };
  }
  if (
    started &&
    !(await workingElsewhere(workspace, chatId, sessionId)) &&
    (await openAsksOf(chatId, sessionId)).length === 0
  ) {
    return { kind: "none" };
  }
  await askStop();
  return { device: task.device, kind: "asked", unstarted: !started };
}

/** Whether the chat went on without a turn ask: a turn begun since, for its message or a later one, has a reply. */
async function hasReplySince(
  chatId: ChatId,
  sessionId: StoreId.Session,
  { at, turn }: Pick<DeviceAsk, "at"> & { turn: { message: StoreId.Message } },
): Promise<boolean> {
  const ref = { chatId, sessionId };
  const history = await ChatReads.history(ref);
  const turns = await ChatReads.turns(ref);
  if (history.isErr() || turns.isErr()) {
    return false;
  }
  const ids = history.value.messages.map(({ id }) => id);
  const from = ids.indexOf(turn.message);
  return (
    from !== -1 &&
    turns.value.some(
      (each) =>
        each.replies.length > 0 &&
        each.at >= at &&
        ids.indexOf(each.message) >= from,
    )
  );
}

/**
 * The person's message a turn ask names, once it and every file it took
 * along have arrived here: the copies are in the chat's own folder, which
 * the copier brings apart from the log.
 */
async function arrivedMessage(
  chatId: ChatId,
  sessionId: StoreId.Session,
  messageId: StoreId.Message,
): Promise<SessionMessage.UserWithParts | undefined> {
  const history = await ChatReads.history({ chatId, sessionId });
  const message = history.isOk()
    ? history.value.messages.find(({ id }) => id === messageId)
    : undefined;
  if (message?.role !== "user") {
    return undefined;
  }
  const folder = chatDir(chatId);
  for (const part of message.parts) {
    if (part.type !== "data-attachments") {
      continue;
    }
    // A folder sent from a draft is a copy in the chat's own folder too.
    for (const copied of part.data.folders ?? []) {
      if (!isWithin(copied.path, folder)) {
        continue;
      }
      try {
        ownFolder({ dir: copied.path, folder });
      } catch {
        return undefined;
      }
    }
    for (const file of part.data.files) {
      // A copy in the chat's `attachments/`; a place in the workspace or an
      // absolute path is not the chat's to bring.
      if (!file.filePath.startsWith("attachments/")) {
        continue;
      }
      // Opened refusing a link, since the agent's programs can put one in
      // the chat's folders.
      try {
        const handle = await openOwnFileToRead({
          file: path.join(folder, file.filePath),
          folder,
        });
        await handle.close();
      } catch {
        return undefined;
      }
    }
  }
  return message;
}

/** Whether `at` is `folder` or inside it. */
function isWithin(at: string, folder: string): boolean {
  const inside = path.relative(folder, at);
  return (
    inside !== ".." &&
    !inside.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(inside)
  );
}

async function holdsMessage(
  chatId: ChatId,
  sessionId: StoreId.Session,
  messageId: StoreId.Message,
): Promise<boolean> {
  const ids = await ChatReads.messageIds({ chatId, sessionId });
  return ids.isOk() && ids.value.includes(messageId);
}

/**
 * Whether a task another computer runs is at work, as its log says: it has
 * started and its latest turn is not over, one at rest on a card included,
 * and that computer can still be at it (`mayStillRun`).
 * This computer holds no agent of it, so `isWorking` never says so.
 */
export async function workingElsewhere(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  if (!(await runsElsewhere(chatId, sessionId))) {
    return (await begunElsewhere(workspace, chatId, sessionId)) !== undefined;
  }
  const turns = await ChatReads.turns({ chatId, sessionId });
  const newest = turns.unwrapOr([]).at(-1);
  return (
    newest !== undefined &&
    (newest.standing === "onCard" ||
      (newest.standing === "atWork" && (await mayStillRun(newest))))
  );
}
