import { sort } from "radashi";
import { z } from "zod";

import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { listBackgroundProcesses } from "../background-processes";
import { ChatReads } from "../chat-reads";
import { getChatAgentStatus } from "../get-chat-agent-status";
import { sessionOfChat } from "../record-folders";
import { writingChatRecords } from "../records/chat-records";
import { liveView } from "../records/views";
import { type Workspace } from "../workspace";
import { listChildTasks } from "./children";
import { latestStepIn } from "./step-label";
import { type LeftRunning } from "./left-running";
import { type ChatId } from "../../schemas/chat-id";
import { awakeMs } from "../awake-clock";
import { waitsLongForConnection } from "../connection-wait";
import { waitsLongForRoom } from "../room-wait";

const RunningTaskSchema = z.object({
  /** What the task is doing this moment, in its agent's own label, when it gave one. */
  step: z.string().optional(),
  /** The task's session in the chat's store, which is its id. */
  sessionId: StoreId.SessionSchema,
  /** The chat it was filed from, by session id; absent for a task filed outside a turn. */
  chat: z.string().optional(),
  title: z.string(),
  /** When something last happened in it, in ms. */
  updatedAt: z.number(),
});

export const ChatActivitySchema = z.object({
  running: RunningTaskSchema.array(),
});
export type ChatActivity = z.output<typeof ChatActivitySchema>;

/** A session, in the store of the record that holds it. */
export interface SessionRef {
  sessionId: StoreId.Session;
  chatId: ChatId;
}

/**
 * Whether an agent of the record is alive: of the one session named, or of
 * any of its sessions, a chat's tasks included.
 */
export function isWorking(
  workspace: Workspace,
  chatId: ChatId,
  sessionId?: StoreId.Session,
) {
  const status = getChatAgentStatus({
    id: chatId,
    workspace,
  });
  return (
    status.isOk() &&
    status.value.sessionActors.some(
      (actor) =>
        (sessionId === undefined || actor.sessionId === sessionId) &&
        actor.tags.includes("agent.alive"),
    )
  );
}

/**
 * Whether every agent at work in the chat has long been waiting for the
 * internet to come back (`waitsLongForConnection`), or for room on a full
 * disk (`waitsLongForRoom`), so nothing in it moves.
 */
export function waitsLongOffline(
  workspace: Workspace,
  chatId: ChatId,
): boolean {
  const status = getChatAgentStatus({
    id: chatId,
    workspace,
  });
  const alive = status.isOk()
    ? status.value.sessionActors.filter((actor) =>
        actor.tags.includes("agent.alive"),
      )
    : [];
  return (
    alive.length > 0 &&
    alive.every(
      (actor) =>
        waitsLongForConnection(actor.sessionId) ||
        waitsLongForRoom(actor.sessionId),
    )
  );
}

/**
 * Whether an agent of the record other than `sessionId`'s is alive: the chat
 * while a task works, or another task, any of which may write in the work
 * folder they share.
 */
export function isOtherSessionWorking(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
) {
  const status = getChatAgentStatus({ id: chatId, workspace });
  return (
    status.isOk() &&
    status.value.sessionActors.some(
      (actor) =>
        actor.sessionId !== sessionId && actor.tags.includes("agent.alive"),
    )
  );
}

/**
 * A session's own messages, without what a task carries on from its chat,
 * the parts its running turn holds over them included; empty when the read
 * fails.
 */
export async function ownMessages(
  ref: SessionRef,
): Promise<SessionMessage.WithParts[]> {
  const messages = await ChatReads.transcript({ ...ref, inherited: false });
  return messages.isOk() ? messages.value : [];
}

/**
 * What a session's running turn holds in memory, which nothing has written:
 * the reply streaming in, and the calls whose input is still arriving.
 * Empty where this process writes no records, or the chat has none.
 */
export async function liveMessages(
  ref: SessionRef,
): Promise<SessionMessage.WithParts[]> {
  const records = writingChatRecords();
  if (!records) {
    return [];
  }
  try {
    return liveView(await records.read(ref.chatId), ref.sessionId);
  } catch {
    return [];
  }
}

/**
 * The label on the newest tool call of a session's own, the turn's own
 * memory included, where a call still being typed is. `title` is the task's
 * name, where the label stands beside it (`latestStepIn`).
 */
export async function latestStep(
  ref: SessionRef,
  title?: string,
): Promise<string | undefined> {
  return latestStepIn(await ownMessages(ref), title);
}

/**
 * What a task has running in the background right now, oldest first. A
 * different fact from `isWorking`, and the two come apart exactly when it
 * matters: a task whose turn ended with a scan still going is idle and has
 * this.
 */
export function leftRunning(
  sessionId: StoreId.Session,
  now = Date.now(),
): LeftRunning[] {
  return listBackgroundProcesses(sessionId)
    .filter((process) => process.status === "running")
    .map((process) => ({
      command: process.command,
      id: process.id,
      runningForMs: awakeMs(process.startedAt.getTime(), now),
    }));
}

/**
 * What is happening behind the conversation right now: each task of the
 * chat's that is at work, oldest first, and the label on its latest step.
 * The first is the one a line with room for one task names, so the order
 * never turns on which of them wrote last. The
 * conversation shows this under its transcript, so a reply that handed the
 * work off does not read as the end of it.
 */
export async function chatActivity(
  workspace: Workspace,
  chatId: ChatId,
): Promise<ChatActivity> {
  // Read from memory, so a chat with nothing at work costs no read of its
  // records.
  if (!isWorking(workspace, chatId)) {
    return { running: [] };
  }
  const working = await listChildTasks(chatId, (id) =>
    isWorking(workspace, chatId, id),
  );
  const children = sort(working, (child) => child.createdAt.getTime());
  const running = await Promise.all(
    children.map(async (child) => {
      const chat = sessionOfChat(child.chatId);
      const step = await latestStep(
        { sessionId: child.id, chatId },
        child.title,
      );
      return {
        ...(step ? { step } : {}),
        sessionId: child.id,
        ...(chat ? { chat } : {}),
        title: child.title,
        updatedAt: child.updatedAt.getTime(),
      };
    }),
  );
  return { running };
}
