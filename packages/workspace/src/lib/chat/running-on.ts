import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { askOfKind, type DeviceAskState } from "../../schemas/device-ask";
import { type StoreId } from "../../schemas/store-id";
import { taskAskOf } from "../../schemas/task-ask";
import { ChatReads } from "../chat-reads";
import { chatTitle } from "../chat-info";
import {
  chatIds,
  chatLoggedSince,
  resolveChat,
  sessionOfChat,
} from "../record-folders";
import { getCurrentDate } from "../get-current-date";
import { type AskedRun, askedRun } from "../records/asked-run";
import { type SessionTurn } from "../records/session-turns";
import { isWorking } from "./activity";
import { cardLine, computerName } from "./asks";
import { chatAskStatesOf } from "./chats";
import { openAsksOf } from "./open-asks";
import { mayStillRun } from "./open-elsewhere";
import { deviceAskStates, workingElsewhere } from "./tasks-elsewhere";
import { type Workspace } from "../workspace";
import { workspacePlaces } from "../workspace-places";

/**
 * A task or a chat's turn another computer of the workspace was asked to
 * run (a `deviceAsk` it took) and is running now, for its page in
 * Settings › Computers.
 */
export type AskedWork = {
  /** When it was asked, by the asking computer's clock. */
  at: Date;
  chatId: ChatId;
  /** The computer that asked. */
  from: DeviceId;
  kind: "task" | "turn";
  /** The task's session, for a task. */
  sessionId?: StoreId.Session;
  /** The task's title, or the chat's for a turn; none where the chat has none yet. */
  title?: string;
};

/**
 * How long ago the computer last wrote to a chat's records for the chat to
 * be read for work running there: a turn at work writes as it goes.
 */
const WROTE_WITHIN_MS = ms("1 day");

/**
 * The tasks and chat turns `device` took from the workspace's chats and is
 * running now, newest asked first, read from the chats it wrote to within
 * `WROTE_WITHIN_MS`.
 */
export async function askedWorkOn(
  workspace: Workspace,
  device: DeviceId,
  now = getCurrentDate(),
): Promise<AskedWork[]> {
  const work: AskedWork[] = [];
  for (const chatId of chatIds()) {
    const chatSessionId = sessionOfChat(chatId);
    if (
      chatSessionId === undefined ||
      !(await chatLoggedSince(chatId, device, now.getTime() - WROTE_WITHIN_MS))
    ) {
      continue;
    }
    for (const state of await deviceAskStates(chatId, chatSessionId)) {
      if (state.status !== "taken" || state.ask.device !== device) {
        continue;
      }
      const task = taskAskOf(state);
      if (task) {
        if (await workingElsewhere(workspace, chatId, task.id)) {
          work.push({
            at: task.at,
            chatId,
            from: task.from,
            kind: "task",
            sessionId: task.id,
            title: task.title,
          });
        }
        continue;
      }
      const turn = askOfKind(state.ask, "turn");
      if (turn && (await turnRunning(chatId, chatSessionId, state))) {
        const title = await chatTitle(chatId);
        work.push({
          at: turn.at,
          chatId,
          from: turn.from,
          kind: "turn",
          ...(title === undefined ? {} : { title }),
        });
      }
    }
  }
  return work.toSorted((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * Whether the chat's turn a computer took an ask for is still at work there:
 * from the take until it is over or at rest on a card, the chat went on past
 * it, or that computer can no longer be at it (`mayStillRun`).
 */
async function turnRunning(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  state: DeviceAskState,
): Promise<boolean> {
  const found = await runSince(chatId, chatSessionId, state);
  return (
    found?.run.standing === "atWork" &&
    found.later.every(({ standing }) => standing === "atWork") &&
    (found.run.turn === undefined || (await mayStillRun(found.run.turn)))
  );
}

/**
 * How the turn a computer took an ask for stands, and the turns of the chat
 * after it; none when the message it was asked for is not in the chat.
 */
async function runSince(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  state: DeviceAskState,
): Promise<{ later: SessionTurn[]; run: AskedRun } | undefined> {
  const ref = { chatId, sessionId: chatSessionId };
  const ids: StoreId.Message[] = (await ChatReads.messageIds(ref)).unwrapOr([]);
  const message = askOfKind(state.ask, "turn")?.turn.message;
  const asked = message === undefined ? -1 : ids.indexOf(message);
  if (asked === -1) {
    return undefined;
  }
  const turns: SessionTurn[] = (await ChatReads.turns(ref)).unwrapOr([]);
  const run = askedRun(state, turns);
  return {
    later: turns
      .slice(run.turn ? turns.indexOf(run.turn) + 1 : 0)
      .filter((each) => ids.indexOf(each.message) >= asked),
    run,
  };
}

/**
 * A task, or a chat's turn for a message, this computer runs because another
 * device of the person's asked it to.
 */
export type WorkForElsewhere = {
  chatId: ChatId;
  /** The name of the device that asked. */
  from: string;
  kind: "task" | "turn";
  /** The task's session, or the chat's own for a turn. */
  sessionId: StoreId.Session;
  /** The task's title, or the chat's for a turn; none where the chat has none yet. */
  title?: string;
  /** What it waits on the person for, as the chat list says it; none while it works. */
  waitingFor?: string;
};

/**
 * What a chat has this computer running for another device, at work here or
 * waiting on the person, in the order it was asked.
 */
export async function workForElsewhere(
  workspace: Workspace,
  id: ChatId,
): Promise<WorkForElsewhere[]> {
  const chatId = resolveChat(id);
  const chatSessionId = chatId ? sessionOfChat(chatId) : undefined;
  if (!chatId || chatSessionId === undefined) {
    return [];
  }
  const here = workspacePlaces().deviceId;
  const work: WorkForElsewhere[] = [];
  for (const state of await deviceAskStates(chatId, chatSessionId)) {
    const { ask } = state;
    if (state.status !== "taken" || ask.device !== here || ask.from === here) {
      continue;
    }
    const task = taskAskOf(state);
    const turn = askOfKind(ask, "turn");
    if (!task && !turn) {
      continue;
    }
    if (turn) {
      const found = await runSince(chatId, chatSessionId, state);
      // With a turn after it, the chat went on to something other than what
      // was sent.
      if (!found || found.later.length > 0 || found.run.standing === "over") {
        continue;
      }
    }
    const sessionId = task ? task.id : chatSessionId;
    const waiting = (await openAsksOf(chatId, sessionId)).find((each) =>
      each.kind === "pick" || each.kind === "print"
        ? each.here
        : each.answerable,
    );
    if (!waiting && !isWorking(workspace, chatId, sessionId)) {
      continue;
    }
    const title = task ? task.title : await chatTitle(chatId);
    work.push({
      chatId,
      from: await computerName(ask.from),
      kind: task ? "task" : "turn",
      sessionId,
      ...(title !== undefined && { title }),
      ...(waiting && { waitingFor: cardLine(waiting) }),
    });
  }
  return work;
}

/**
 * The chats where what this computer took may still be at work, which writes
 * as it goes, or wait on the person, which writes nothing however long it
 * takes: those it wrote to lately, and any other it wrote to with an ask open.
 */
export async function chatsWorkedInHere(
  workspace: Workspace,
  now = getCurrentDate(),
): Promise<ChatId[]> {
  const here = workspacePlaces().deviceId;
  const chats: ChatId[] = [];
  for (const chatId of chatIds()) {
    if (
      (await chatLoggedSince(chatId, here, now.getTime() - WROTE_WITHIN_MS)) ||
      ((await chatLoggedSince(chatId, here, 0)) &&
        (await chatAskStatesOf(workspace, chatId)).some(({ live }) => live))
    ) {
      chats.push(chatId);
    }
  }
  return chats;
}
