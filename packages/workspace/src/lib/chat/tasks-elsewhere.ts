import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { type Stopper } from "../../schemas/stop-notice";
import { type TaskAsk } from "../../schemas/task-ask";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { listComputers, otherComputersOn } from "../computers";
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
 * Tasks a chat asked another of the person's computers to run (`taskAsk`
 * records in the chat's own session). The computer named starts the task
 * once the chat's records reach it, and runs it alone; the computer that
 * asked reads how it goes from the task's log as it arrives, and wakes the
 * chat when its turn ends, when it has not started a few minutes on, and
 * when it has not started within the hour, which takes the ask back.
 */

/** How long an ask waits to start before the chat hears it has not. */
export const UNSTARTED_WAKE_MS = ms("2 minutes");

/** How long an ask waits to start before it is taken back. */
export const ASK_EXPIRES_MS = ms("1 hour");

/** The tasks a chat asked other computers to run, each as last written. */
export async function taskAsks(chatId: ChatId): Promise<TaskAsk[]> {
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return [];
  }
  const asks = await ChatReads.taskAsks({ chatId, sessionId: chatSessionId });
  return asks.isOk() ? asks.value : [];
}

/** The ask a task of a chat was started from, when another computer was asked to run it. */
async function taskAskOf(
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
  const ask = await taskAskOf(chatId, sessionId);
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
  const ask = await taskAskOf(chatId, sessionId);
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
  | { kind: "ended"; at: Date };

/**
 * What the asking computer does about an ask: tell the chat the task ended
 * a turn it has not heard of, that it has not started a few minutes on, or
 * take it back once it has not started within the hour.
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
  const waited = now.getTime() - ask.at.getTime();
  if (waited >= ASK_EXPIRES_MS) {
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
  const written = await ChatWrites.taskAsk(chatId, chatSessionId, {
    ...ask,
    withdrawn: true,
  });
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
  const ours = await asksMadeHere(chatId, chatSessionId);
  if (ours.length === 0) {
    unwatchAsks(chatId);
    return [];
  }
  watchAsks(chatId);
  const chatMessages = await ownMessages({ chatId, sessionId: chatSessionId });
  const news: AskNews[] = [];
  let open = false;
  for (const ask of ours) {
    const started = await hasStarted(chatId, ask.id);
    const ended = started ? await taskTurnEnd(chatId, ask.id) : undefined;
    const endedAt = ended?.at;
    const step = askStep({
      ask,
      endedAt,
      now,
      started,
      told: toldOf(chatMessages, ask.id),
    });
    open ||= !ask.withdrawn && (!started || endedAt === undefined);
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
    } else if (step.kind === "unstarted" || step.kind === "expired") {
      if (step.kind === "expired") {
        await withdrawAsk(chatId, chatSessionId, ask);
      }
      news.push({
        event: {
          ended: await unstartedLine(ask, step.kind === "expired"),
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
async function asksMadeHere(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
): Promise<TaskAsk[]> {
  const asks = await ChatReads.taskAsks({ chatId, sessionId: chatSessionId });
  const here = getWorkspaceConfig().deviceId;
  return asks.isOk() ? asks.value.filter(({ from }) => from === here) : [];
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

/** Why an asked task has not started, in the line its note gives. */
async function unstartedLine(
  ask: { at: Date; device: string },
  expired: boolean,
): Promise<string> {
  const computer = (await listComputers()).find(
    ({ device }) => device === ask.device,
  );
  const name = computer?.name ?? "The other computer";
  if (expired) {
    return `${name} did not start it within an hour, so the ask was taken back`;
  }
  const state =
    computer?.state.kind === "asleep" || computer?.state.kind === "closed"
      ? `, and has been ${computer.state.kind === "asleep" ? "asleep" : "closed"} since ${computer.state.since.toISOString()}`
      : "";
  return `${name} has not started it yet${state}`;
}

/**
 * How far back a chat this computer wrote to is looked through for asks
 * left open when the app last closed: an ask taken back after an hour, or
 * whose task ended, while the app was closed is still news for a day.
 */
const OPEN_ASKS_LOOK_BACK_MS = ms("1 day");

/**
 * Has the clock check again the chats with asks this computer made that
 * were open when the app last closed, found among the chats this computer
 * wrote to within `OPEN_ASKS_LOOK_BACK_MS`. Nothing while the flag is off.
 */
export async function watchAsksLeftOpen(now = getCurrentDate()): Promise<void> {
  if (!otherComputersOn()) {
    return;
  }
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
    const open = (await asksMadeHere(chatId, chatSessionId)).some(
      (ask) => !ask.withdrawn,
    );
    if (open) {
      watchAsks(chatId);
    }
  }
}

/**
 * Starts the tasks other computers asked this one to run in the chats any
 * computer wrote to within the hour, for asks that reached this computer
 * while the app was closed, or while its flag was off, which no arrival
 * brings again. Nothing while the flag is off.
 */
export async function startTasksLeftAskedHere(
  start: Parameters<typeof startTasksAskedHere>[1],
  now = getCurrentDate(),
): Promise<void> {
  if (!otherComputersOn()) {
    return;
  }
  for (const chatId of chatIds()) {
    if (
      await chatLoggedSince(chatId, undefined, now.getTime() - ASK_EXPIRES_MS)
    ) {
      await startTasksAskedHere(chatId, start, now);
    }
  }
}

/**
 * Starts the tasks of a chat that other computers asked this one to run,
 * once its records hold what each carries on from: those not taken back,
 * asked within the hour, and not already started. Nothing while this
 * computer's flag is off. Callers run it one call at a time, so one ask
 * starts one task.
 */
export async function startTasksAskedHere(
  chatId: ChatId,
  start: (
    chatId: ChatId,
    chatSessionId: StoreId.Session,
    ask: TaskAsk,
  ) => Promise<unknown>,
  now = getCurrentDate(),
): Promise<void> {
  if (!otherComputersOn()) {
    return;
  }
  const chatSessionId = sessionOfChat(chatId);
  if (chatSessionId === undefined) {
    return;
  }
  const asks = await ChatReads.taskAsks({ chatId, sessionId: chatSessionId });
  if (asks.isErr()) {
    return;
  }
  const here = getWorkspaceConfig().deviceId;
  for (const ask of asks.value) {
    if (
      ask.device !== here ||
      ask.withdrawn ||
      now.getTime() - ask.at.getTime() >= ASK_EXPIRES_MS ||
      (await hasStarted(chatId, ask.id)) ||
      !(await holdsMessage(chatId, chatSessionId, ask.forkedAt))
    ) {
      continue;
    }
    await start(chatId, chatSessionId, ask);
  }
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
