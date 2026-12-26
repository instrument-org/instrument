import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { cacheByChatGeneration } from "../chat-generation";
import { ChatReads } from "../chat-reads";
import { doneCount, taskBoxesOf } from "../transcript/task-boxes";
import { transcriptMessage } from "../transcript/transcript-message";
import { turnsOf } from "../transcript/turns-of";
import { listChildTasks } from "./children";
import { taskStatus } from "./task-status";

/** The tasks of each box in the chat's transcript, kept until the chat's own session changes. */
const boxes = cacheByChatGeneration<StoreId.Session[][]>();

/** The tasks drawn in one box with `task`, itself included, or none for a task with a card of its own. */
export async function taskBoxOf({
  chatId,
  sessionId,
  task,
}: {
  chatId: ChatId;
  /** The chat's own session. */
  sessionId: StoreId.Session;
  task: StoreId.Session;
}): Promise<StoreId.Session[] | undefined> {
  const all = await boxes(chatId, sessionId, async () => {
    const messages = await ChatReads.transcript({
      chatId,
      live: false,
      sessionId,
    });
    return messages.isErr()
      ? []
      : turnsOf(
          messages.value.flatMap((message) => transcriptMessage(message) ?? []),
          { isRunning: false, sessionId },
        ).flatMap((turn) =>
          taskBoxesOf(turn.rows).map((box) =>
            box.tasks.flatMap((row) => row.sessionId ?? []),
          ),
        );
  });
  return all.findLast((tasks) => tasks.includes(task));
}

/**
 * What a chat waiting on its tasks says of the box `lead`, a task at work, is
 * in: "4 of 11 done", as the box itself counts them. None for a task with a
 * card of its own, whose step says more.
 */
export async function taskBoxLine({
  chatId,
  lead,
  running,
  sessionId,
}: {
  chatId: ChatId;
  lead: StoreId.Session;
  /** The chat's tasks at work. */
  running: ReadonlySet<StoreId.Session>;
  /** The chat's own session. */
  sessionId: StoreId.Session;
}): Promise<string | undefined> {
  const box = await taskBoxOf({ chatId, sessionId, task: lead });
  if (!box) {
    return undefined;
  }
  const settled = await listChildTasks(
    chatId,
    (id) => box.includes(id) && !running.has(id),
  );
  const done = await Promise.all(
    settled.map(
      async (task) =>
        task.stoppedBy === undefined &&
        (await taskStatus({ chatId, isRunning: false, sessionId: task.id }))
          .kind === "done",
    ),
  );
  return doneCount(done.filter(Boolean).length, box.length);
}
