import ms from "ms";
import { ulid } from "ulid";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { type Stopper } from "../../schemas/stop-notice";
import {
  askOfKind,
  type DeviceAskState,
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
import { getCurrentDate } from "../get-current-date";
import {
  chatIds,
  chatLoggedSince,
  resolveChat,
  sessionOfChat,
} from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { getWorkspaceConfig } from "../workspace-config";
import { ownMessages } from "./activity";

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
 * clocks of two computers drift apart, so it never takes an ask the asking
 * device has just given up on.
 */
export const TAKE_MS = ms("8 minutes");

/** How long an ask goes unanswered before the asking device takes it back. */
export const GIVE_UP_MS = ms("10 minutes");

/** What the chat's devices asked one another, each with where it stands. */
async function deviceAskStates(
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
  return ask && ask.device !== getWorkspaceConfig().deviceId ? ask : undefined;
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
  return ask && ask.from !== getWorkspaceConfig().deviceId ? ask : undefined;
}

/**
 * When a session's latest turn ended, as its records say: its last message
 * is the agent's, finished on anything but a tool call, or a stop came after
 * the turn's message. None while the turn runs or before one started.
 */
export function turnEndedAt(
  messages: readonly SessionMessage.WithParts[],
  stopped: { at: Date } | undefined,
): Date | undefined {
  const last = messages.at(-1);
  if (!last) {
    return undefined;
  }
  const turnStart = messages.findLast((message) => message.role === "user");
  if (
    stopped &&
    (turnStart === undefined || stopped.at >= turnStart.metadata.createdAt)
  ) {
    return stopped.at;
  }
  if (
    last.role === "assistant" &&
    last.metadata.finishedAt !== undefined &&
    (last.metadata.finishReason !== "tool-calls" ||
      last.metadata.error !== undefined)
  ) {
    return last.metadata.finishedAt;
  }
  return undefined;
}

/**
 * What the chat has been told of a task through its notes: when it was last
 * told of a turn's end, and whether it was told the task had not started.
 */
export interface Told {
  lastAt?: Date;
  unstarted: boolean;
}

/** What the chat's own messages have told it of one task. */
function toldOf(
  chatMessages: readonly SessionMessage.WithParts[],
  sessionId: StoreId.Session,
): Told {
  const told: Told = { unstarted: false };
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
  | { kind: "expired" }
  | { kind: "refused"; reason?: string }
  | { kind: "ended"; at: Date };

/**
 * What the asking computer does about an ask: tell the chat the task ended
 * a turn it has not heard of, that it has not started a few minutes on, or
 * take it back once the computer refused it or it went unanswered past the
 * give-up time.
 */
export function askStep({
  ask,
  endedAt,
  now,
  started,
  told,
}: {
  ask: TaskAsk;
  endedAt: Date | undefined;
  now: Date;
  started: boolean;
  told: Told;
}): AskStep {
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
  if (ask.status !== "taken" && waited >= GIVE_UP_MS) {
    return { kind: "expired" };
  }
  return waited >= UNSTARTED_WAKE_MS && !told.unstarted
    ? { kind: "unstarted" }
    : { kind: "none" };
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

/** The chats whose asks the clock checks, each dropped once none of its asks is open. */
export function watchedAsks(): ChatId[] {
  return [...chatsWithAsks];
}

export function unwatchAsks(chatId: ChatId): void {
  chatsWithAsks.delete(chatId);
}

type TaskEvent = SessionMessageDataPart.TaskEventDataPart["events"][number];

/** What a chat is to be told of a task this computer asked another to run. */
export type AskNews =
  | { kind: "ended"; sessionId: StoreId.Session; stoppedBy?: Stopper }
  | { event: TaskEvent; kind: "unstarted" };

/**
 * The end of each asked task's latest turn this process has told its chat
 * of, so a runner whose clock is ahead of this one's is not reported again
 * until this clock passes its own.
 */
const reportedEnds = new Map<StoreId.Session, number>();

/**
 * What a chat is to be told of the tasks this computer asked others to run,
 * from their logs as they have arrived: a turn ended that the chat has not
 * heard of, an ask not started a few minutes on, and one not started within
 * the hour, which this takes back. Has the clock check the chat while any
 * of its asks is open, and stops once none is.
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
  const ours = await asksMadeHere(chatId);
  if (ours.length === 0) {
    unwatchAsks(chatId);
    return [];
  }
  watchAsks(chatId);
  const chatMessages = await ownMessages({ chatId, sessionId: chatSessionId });
  const news: AskNews[] = [];
  let open = false;
  for (const ask of ours) {
    const started =
      ask.status === "taken" || (await hasStarted(chatId, ask.id));
    const ended = started ? await taskTurnEnd(chatId, ask.id) : undefined;
    const endedAt = ended?.at;
    const step = askStep({
      ask,
      endedAt,
      now,
      started,
      told: toldOf(chatMessages, ask.id),
    });
    open ||=
      !ask.withdrawn &&
      step.kind !== "refused" &&
      step.kind !== "expired" &&
      (!started || endedAt === undefined);
    if (
      step.kind === "ended" &&
      reportedEnds.get(ask.id) !== step.at.getTime()
    ) {
      reportedEnds.set(ask.id, step.at.getTime());
      news.push({
        kind: "ended",
        sessionId: ask.id,
        ...(ended?.stoppedBy && { stoppedBy: ended.stoppedBy }),
      });
    } else if (step.kind !== "ended" && step.kind !== "none") {
      if (step.kind !== "unstarted") {
        await withdrawAsk(chatId, chatSessionId, ask);
      }
      news.push({
        event: {
          ended: await unstartedLine(ask, step),
          handle: ask.handle,
          sessionId: ask.id,
          status: "unstarted",
          title: ask.title,
        },
        kind: "unstarted",
      });
    }
  }
  if (!open) {
    unwatchAsks(chatId);
  }
  return news;
}

/** The asks of a chat this computer made. */
async function asksMadeHere(chatId: ChatId): Promise<TaskAsk[]> {
  const here = getWorkspaceConfig().deviceId;
  return (await taskAsks(chatId)).filter(({ from }) => from === here);
}

/**
 * When a task's latest turn ended, as its log says (`turnEndedAt`), and who
 * stopped it when a stop ended it.
 */
async function taskTurnEnd(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<{ at: Date; stoppedBy?: Stopper } | undefined> {
  const ref = { chatId, sessionId };
  const session = await ChatReads.session(ref);
  const stoppedBy = session.isOk() ? session.value.stoppedBy : undefined;
  const stop =
    session.isOk() && stoppedBy
      ? { at: session.value.updatedAt ?? session.value.createdAt }
      : undefined;
  const at = turnEndedAt(await ownMessages(ref), stop);
  if (at === undefined) {
    return undefined;
  }
  return stop && at === stop.at ? { at, stoppedBy } : { at };
}

/** What each refusal reason says in the note on an ask refused. */
const REFUSED_BECAUSE: Record<DeviceRefusal, string> = {
  ended: "it had already ended there",
  expired: "the ask reached it too late",
  future: "the clocks of the two computers disagree",
  "missing-file": "what the task carries on from never reached it",
  "unknown-kind": "its Instrument is older than this one",
  withdrawn: "the ask was taken back",
};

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
    return `${name} did not answer within ${ms(GIVE_UP_MS, { long: true })}, so the ask was taken back`;
  }
  if (step.kind === "refused") {
    const because =
      step.reason !== undefined && step.reason in REFUSED_BECAUSE
        ? REFUSED_BECAUSE[step.reason as DeviceRefusal] // checked just above
        : undefined;
    return `${name} did not take it${because ? ` (${because})` : ""}, so the ask was taken back`;
  }
  const state =
    computer?.state.kind === "asleep" || computer?.state.kind === "closed"
      ? `, and has been ${computer.state.kind === "asleep" ? "asleep" : "closed"} since ${computer.state.since.toISOString()}`
      : "";
  return `${name} has not started it yet${state}`;
}

/**
 * How far back a chat this computer wrote to is looked through for asks
 * left open when the app last closed: an ask taken back or refused, or
 * whose task ended, while the app was closed is still news for a day.
 */
const OPEN_ASKS_LOOK_BACK_MS = ms("1 day");

/**
 * Has the clock check again the chats with asks this computer made that
 * were open when the app last closed, found among the chats this computer
 * wrote to within `OPEN_ASKS_LOOK_BACK_MS`.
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
    if (open) {
      watchAsks(chatId);
    }
  }
}

/** What this computer does for an ask it takes. */
export interface AskActions {
  /** Starts a task another computer asked this one to run. */
  startTask: (
    chatId: ChatId,
    chatSessionId: StoreId.Session,
    ask: TaskAsk,
  ) => Promise<unknown>;
  /** Whether a session of the chat has a turn running here. */
  isRunning: (chatId: ChatId, sessionId: StoreId.Session) => boolean;
  /** Ends a session's turn here, writing the stop as `by`. */
  stop: (
    chatId: ChatId,
    sessionId: StoreId.Session,
    by: Stopper,
  ) => Promise<unknown>;
}

/**
 * Answers the asks of this computer in the chats any computer wrote to
 * within `TAKE_MS`, for asks that reached it while the app was closed,
 * which no arrival brings again.
 */
export async function answerAsksLeftHere(
  actions: AskActions,
  now = getCurrentDate(),
): Promise<void> {
  for (const chatId of chatIds()) {
    if (await chatLoggedSince(chatId, undefined, now.getTime() - TAKE_MS)) {
      await answerAsksHere(chatId, actions, now);
    }
  }
}

/**
 * Answers each ask of a chat that names this computer and that it has not
 * answered: refused with the first reason that holds, otherwise taken, then
 * carried out. A task waits for what it carries on from to arrive, until
 * the ask is too old to take. A task taken here and not yet started (the
 * app quit between the two) is started. Callers run it one call at a time,
 * so one ask is answered once.
 */
export async function answerAsksHere(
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
  for (const state of await deviceAskStates(chatId, chatSessionId)) {
    if (state.ask.device !== here || state.status === "refused") {
      continue;
    }
    const task = taskAskOf(state);
    if (state.status === "taken") {
      if (
        task &&
        now.getTime() - task.at.getTime() < TAKE_MS &&
        !(await hasStarted(chatId, task.id)) &&
        (await holdsMessage(chatId, chatSessionId, task.forkedAt))
      ) {
        await actions.startTask(chatId, chatSessionId, task);
      }
      continue;
    }
    const answer = async (refused?: DeviceRefusal) => {
      const written = await ChatWrites.deviceAnswer(chatId, chatSessionId, {
        ask: state.ask.id,
        ...(refused
          ? { reason: refused, result: "refused" }
          : { result: "taken" }),
      });
      if (written.isErr()) {
        throw written.error;
      }
    };
    const age = now.getTime() - state.ask.at.getTime();
    const stop = askOfKind(state.ask, "stop");
    if (state.ask.withdrawn) {
      await answer("withdrawn");
    } else if (!task && !stop) {
      await answer("unknown-kind");
    } else if (-age > TAKE_MS) {
      await answer("future");
    } else if (task) {
      const ready = await holdsMessage(chatId, chatSessionId, task.forkedAt);
      if (age >= TAKE_MS) {
        await answer(ready ? "expired" : "missing-file");
      } else if (ready) {
        await answer();
        if (!(await hasStarted(chatId, task.id))) {
          await actions.startTask(chatId, chatSessionId, task);
        }
      }
    } else if (stop) {
      if (age >= TAKE_MS) {
        await answer("expired");
      } else if (actions.isRunning(chatId, stop.stop.session)) {
        await answer();
        await actions.stop(chatId, stop.stop.session, stop.stop.by);
      } else {
        await answer("ended");
      }
    }
  }
}

/**
 * Asks the computer running a task of the chat to stop its turn: a
 * `deviceAsk` of kind `stop`, which that computer answers by ending the
 * turn and writing the stop as `by`. Returns the computer asked, or
 * nothing when the task does not run on another computer.
 */
export async function askStopElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
  by: Stopper,
): Promise<TaskAsk | undefined> {
  const chatSessionId = sessionOfChat(chatId);
  const running = await runsElsewhere(chatId, sessionId);
  if (chatSessionId === undefined || !running) {
    return undefined;
  }
  const written = await ChatWrites.deviceAsk(chatId, chatSessionId, {
    at: getCurrentDate(),
    device: running.device,
    from: getWorkspaceConfig().deviceId,
    id: ulid(),
    kind: "stop",
    stop: { by, session: sessionId },
  });
  if (written.isErr()) {
    throw written.error;
  }
  return running;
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
 * started and its latest turn has not ended. This computer holds no agent
 * of it, so `isWorking` never says so.
 */
export async function workingElsewhere(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  if (!(await runsElsewhere(chatId, sessionId))) {
    return false;
  }
  const ref = { chatId, sessionId };
  const session = await ChatReads.session(ref);
  const messages = await ChatReads.transcript({ ...ref, inherited: false });
  if (session.isErr() || messages.isErr() || messages.value.length === 0) {
    return false;
  }
  return (
    turnEndedAt(
      messages.value,
      session.value.stoppedBy
        ? { at: session.value.updatedAt ?? session.value.createdAt }
        : undefined,
    ) === undefined
  );
}
