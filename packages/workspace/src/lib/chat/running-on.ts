import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { askOfKind } from "../../schemas/device-ask";
import { type StoreId } from "../../schemas/store-id";
import { taskAskOf } from "../../schemas/task-ask";
import { ChatReads } from "../chat-reads";
import { chatTitle } from "../chat-info";
import { chatIds, chatLoggedSince, sessionOfChat } from "../record-folders";
import { getCurrentDate } from "../get-current-date";
import { deviceAskStates, workingElsewhere } from "./tasks-elsewhere";
import { restsOnCard, turnEndedAt } from "./turn-ended-at";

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
        if (await workingElsewhere(chatId, task.id)) {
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
      if (
        turn &&
        (await turnRunning(chatId, chatSessionId, turn.turn.message))
      ) {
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

/** Whether the chat's turn for a message is still at work, as its records say. */
async function turnRunning(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  message: StoreId.Message,
): Promise<boolean> {
  const ref = { chatId, sessionId: chatSessionId };
  const history = await ChatReads.history(ref);
  if (history.isErr()) {
    return false;
  }
  const messages = history.value.messages;
  const at = messages.findIndex(({ id }) => id === message);
  if (at === -1) {
    return false;
  }
  const session = await ChatReads.session(ref);
  const stopped =
    session.isOk() && session.value.stoppedBy
      ? { at: session.value.updatedAt ?? session.value.createdAt }
      : undefined;
  const cards = await ChatReads.asks(ref);
  return (
    turnEndedAt(messages.slice(at), stopped) === undefined &&
    !(cards.isOk() && restsOnCard(messages.slice(at), cards.value.asks))
  );
}
