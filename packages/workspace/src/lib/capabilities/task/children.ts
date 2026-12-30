import { type ChatTask, listChildTasks } from "../../chat/children";
import {
  runsElsewhere,
  taskAsks,
  taskComputerElsewhere,
} from "../../chat/tasks-elsewhere";
import { listComputers } from "../../computers";
import { type ChatId } from "../../../schemas/chat-id";
import { type Workspace } from "../../workspace";

/**
 * The task of this chat's a command names: by its handle (`t1`), or by its
 * session or its title. A chat's tasks are the chat's alone: a task started
 * in another chat is that chat's to read and steer, since its outcome
 * reports there.
 */
export async function requireChild(
  rawId: string | undefined,
  { chatId }: { chatId: ChatId },
): Promise<ChatTask> {
  if (!rawId) {
    throw new Error("a task id (t1) is required. See `instrument task list`.");
  }
  const children = await listChildTasks(chatId);
  const named = rawId.trim().toLowerCase();
  const task =
    children.find((child) => child.handle === named || child.id === rawId) ??
    children.find((child) => child.title.trim().toLowerCase() === named);
  const asked = task
    ? undefined
    : (await taskAsks(chatId)).find(({ handle }) => handle === named);
  if (asked) {
    throw new Error(
      asked.withdrawn
        ? `${asked.handle} ("${asked.title}") never started on ${await computerName(asked.device)}, and the ask was taken back.`
        : `${asked.handle} ("${asked.title}") has not started on ${await computerName(asked.device)} yet. You will be told when it finishes, or if it does not start.`,
    );
  }
  if (!task) {
    // An id is most often mistyped from the title it was given rather than
    // copied from what `new` printed, so the nearest of the chat's own
    // tasks is offered in the same reply, where `instrument task list` costs a turn.
    const nearest = nearestChild(rawId, children);
    throw new Error(
      `no task "${rawId}" of yours.${nearest ? ` Did you mean ${nearest.handle} ("${nearest.title}")?` : ""} See \`instrument task list\`.`,
    );
  }
  return task;
}

/**
 * Refuses a command that steers a task running on another computer: only
 * that computer runs it, and so only that computer sends it a message or
 * stops it.
 */
export async function requireHere(
  workspace: Workspace,
  task: ChatTask,
  command: string,
): Promise<void> {
  const device = await taskComputerElsewhere(workspace, task.chatId, task.id);
  if (device !== undefined) {
    const name = await computerName(device);
    const hears = (await runsElsewhere(task.chatId, task.id)) !== undefined;
    throw new Error(
      `${command}: ${task.handle} runs on ${name}, so only ${name} can ${command} it. ${hears ? "You will be told when it finishes." : `${name} started it, and \`instrument task list\` says when it has finished.`}`,
    );
  }
}

async function computerName(device: string): Promise<string> {
  return (
    (await listComputers()).find((computer) => computer.device === device)
      ?.name ?? "another computer"
  );
}

/**
 * The task whose title shares the most words with a mistyped id or title,
 * when it shares more than half of them: a guess from the title gets the
 * words right and their order or their tail wrong.
 */
function nearestChild(
  rawId: string,
  children: ChatTask[],
): ChatTask | undefined {
  const words = new Set(
    rawId
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2),
  );
  if (words.size === 0) {
    return undefined;
  }
  let best: undefined | { child: ChatTask; shared: number };
  for (const child of children) {
    const shared = child.title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => words.has(word)).length;
    if (shared > (best?.shared ?? 0)) {
      best = { child, shared };
    }
  }
  return best && best.shared * 2 > words.size ? best.child : undefined;
}
