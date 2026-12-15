import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { type TaskAsk } from "../../schemas/task-ask";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { otherComputersOn } from "../computers";
import { sessionOfChat } from "../record-folders";
import { getWorkspaceConfig } from "../workspace-config";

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

/** What the chat has been told of a task through its notes: when last, and whether that it had not started. */
export interface Told {
  lastAt?: Date;
  unstarted: boolean;
}

/** What the chat's own messages have told it of one task. */
export function toldOf(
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
        told.lastAt = message.metadata.createdAt;
        told.unstarted ||= event.status === "unstarted";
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
export async function hasStarted(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  return (await ChatReads.session({ chatId, sessionId })).isOk();
}

/** Takes an ask back: the computer it named no longer starts it. */
export async function withdrawAsk(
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

/** Asks being started here now, so two arrivals together start one task. */
const starting = new Set<StoreId.Session>();

/**
 * Starts the tasks of a chat that other computers asked this one to run,
 * once its records hold what each carries on from: those not taken back,
 * asked within the hour, and not already started. Nothing while this
 * computer's flag is off.
 */
export async function startTasksAskedHere(
  chatId: ChatId,
  start: (
    chatId: ChatId,
    chatSessionId: StoreId.Session,
    ask: TaskAsk,
  ) => Promise<unknown>,
  now = new Date(),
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
      starting.has(ask.id) ||
      (await hasStarted(chatId, ask.id)) ||
      !(await holdsMessage(chatId, chatSessionId, ask.forkedAt))
    ) {
      continue;
    }
    starting.add(ask.id);
    try {
      await start(chatId, chatSessionId, ask);
    } finally {
      starting.delete(ask.id);
    }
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
