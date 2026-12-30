import { z } from "zod";

import {
  listBackgroundProcesses,
  stopRunningProcesses,
} from "../../background-processes";
import { isWorking, leftRunning } from "../../chat/activity";
import {
  askStopElsewhere,
  taskComputerElsewhere,
  taskAsks,
} from "../../chat/tasks-elsewhere";
import { type ChatTask, listChildTasks } from "../../chat/children";
import { describeLeftRunning } from "../../chat/left-running";
import { lastAssistantText } from "../../chat/latest-session";
import { cutText } from "../../cut-note";
import {
  noteTaskStoppedOnCard,
  openTabsOf,
  wakeChatOnceStopped,
} from "../../chat/wake";
import { closeAsksOf } from "../../chat/asks";
import { openAsksOf } from "../../chat/open-asks";
import { listComputers } from "../../computers";
import { TASK_COMMAND } from "../../../model-text/commands/task-command";
import { type CapabilityContext, defineCapability } from "../define";
import { requireChild, requireHere } from "./children";
import { TASKS_ARE_THE_CHATS } from "./roles";
import { awakeMs } from "../../awake-clock";
import { type Workspace } from "../../workspace";

const TASK_REQUIRED = "a task id (t1) is required. See `instrument task list`.";

export const taskStop = defineCapability({
  input: z.object({
    tasks: z.array(z.string(), { error: TASK_REQUIRED }).min(1, TASK_REQUIRED),
    all: z.boolean().default(false).meta({
      description: "End the turns and every process they left running.",
    }),
  }),
  name: "task.stop",
  output: z.string(),
  run: ({ all, tasks }, ctx) => runStop(tasks, all, ctx),
  summary:
    "End each running task's turn where it is, and say whether it stopped; `send` gives it the next thing to do.",
  surfaces: {
    cli: {
      help: `With a process id after one task (bg_1, as the note on its finish names
them), stop only that process it left in the background, and leave its
turn alone. A server the user is still using is theirs to keep; a scan
nobody is waiting on is not.`,
      positional: ["tasks"],
      words: ["task", "stop"],
    },
  },
  text: (said) => said,
  where: TASKS_ARE_THE_CHATS,
});

/** How long `stop` waits to see a task go idle before saying it is still ending. */
const STOP_CONFIRM_MS = 5000;
const STOP_POLL_MS = 100;
/** Held back from the yield window so a stop returns inside it. */
const WAIT_MARGIN_MS = 500;

/**
 * One stop verb for everything a task has going. Bare, it ends the task's
 * turn and leaves what it started in the background running, since a server
 * the user is looking at outlives the turn that started it; with a process id
 * it stops that one process and leaves the turn alone; `--all` ends both.
 *
 * Background processes are stopped through the registry directly rather than
 * by asking the task to, which would cost it a turn and trust the model that
 * left them behind: the same act as the stop button beside the task's title.
 */
async function runStop(
  named: readonly string[],
  all: boolean,
  context: CapabilityContext,
) {
  const [first, ...more] = named;
  // A second argument is a process of the first task's unless it names a
  // task too, which is how "stop everything" reads: `stop t1 t2`.
  const processId =
    more.length === 1 && !namesATask(more[0] ?? "") ? more[0] : undefined;
  if (processId !== undefined && all) {
    throw new Error(
      "stop: a process id or --all, not both. --all already stops every process.",
    );
  }
  const task = await requireStoppable(first, context);
  // Another computer's task can be asked to end its turn; what it runs
  // in the background there is that computer's alone to stop.
  if (processId !== undefined || all) {
    await requireHere(context.services.workspace, task, "stop");
  }
  if (processId !== undefined) {
    return await stopBackground(task, processId);
  }
  const others = await Promise.all(
    more.map((raw) => requireStoppable(raw, context)),
  );
  if (all) {
    for (const each of others) {
      await requireHere(context.services.workspace, each, "stop");
    }
  }
  const said: string[] = [];
  for (const each of [task, ...others]) {
    said.push(await stopOne(each, { all, context }));
  }
  return said.join("");
}

/**
 * The task a stop names: one of the chat's, or one asked of another
 * computer that has not started there, which a stop reaches too.
 */
async function requireStoppable(
  raw: string | undefined,
  context: CapabilityContext,
): Promise<ChatTask> {
  const named = raw?.trim().toLowerCase();
  const asked = (await taskAsks(context.chatId)).find(
    (ask) => ask.handle === named && (!ask.withdrawn || ask.status === "taken"),
  );
  if (
    !asked ||
    (await listChildTasks(context.chatId)).some(({ id }) => id === asked.id)
  ) {
    return await requireChild(raw, context);
  }
  return {
    chatId: context.chatId,
    createdAt: asked.at,
    handle: asked.handle,
    id: asked.id,
    title: asked.title,
    updatedAt: asked.at,
  };
}

/** Whether an argument reads as a task's handle or session rather than a process. */
function namesATask(raw: string): boolean {
  return /^t\d+$/i.test(raw) || raw.startsWith("ses_");
}

/** Ends one task's turn, and with `all` what it left running too. */
async function stopOne(
  task: ChatTask,
  { all, context }: { all: boolean; context: CapabilityContext },
) {
  if (
    await taskComputerElsewhere(
      context.services.workspace,
      task.chatId,
      task.id,
    )
  ) {
    return await stopElsewhere(context.services.workspace, task);
  }
  const turn = isWorking(context.services.workspace, task.chatId, task.id)
    ? await stopTurn(task, context)
    : (await openAsksOf(task.chatId, task.id)).length > 0
      ? await stopWaiting(task, context)
      : `${task.handle} is not running.\n`;
  if (all) {
    return `${turn}${await stopBackground(task)}`;
  }
  const background = leftRunning(task.id);
  if (background.length === 0) {
    return turn;
  }
  return `${turn}It left running in the background: ${background.map((process) => describeLeftRunning(process)).join(", ")}. \`${TASK_COMMAND.name} stop ${task.handle} <bg id>\` stops one, \`${TASK_COMMAND.name} stop ${task.handle} --all\` every one.\n`;
}

/**
 * Asks the computer a task runs on to stop it: to end its turn, or, when
 * it has not started there, never to start it. Its log or its answer says
 * when it has, and the chat is told as of any task that computer runs.
 */
async function stopElsewhere(workspace: Workspace, task: ChatTask) {
  const asked = await askStopElsewhere(
    workspace,
    task.chatId,
    task.id,
    "agent",
  );
  if (asked.kind === "none") {
    return `${task.handle} is not running.\n`;
  }
  const name =
    (await listComputers()).find(({ device }) => device === asked.device)
      ?.name ?? "the other computer";
  if (asked.kind === "askedOfStarter") {
    return `Asked ${name}, which started ${task.handle}, to stop it. \`${TASK_COMMAND.name} list\` shows it working until it has.\n`;
  }
  if (asked.kind === "withdrawn") {
    return `${task.handle} had not started on ${name}, and the ask is taken back, so it will not start there.\n`;
  }
  return asked.unstarted
    ? `Asked ${name} to stop ${task.handle} before it starts. You will be told when it has stopped.\n`
    : `Asked ${name} to stop ${task.handle}. You will be told when it has stopped.\n`;
}

/**
 * Stops what a task left running in the background: the one process named, or
 * every one. Says so when there is nothing, so `--all` on a task with no
 * processes reads as done rather than as silence.
 */
async function stopBackground(task: ChatTask, wanted?: string) {
  const running = listBackgroundProcesses(task.id).filter(
    (process) => process.status === "running",
  );
  if (running.length === 0) {
    return `${task.handle} has nothing running in the background.\n`;
  }
  if (
    wanted !== undefined &&
    !running.some((process) => process.id === wanted)
  ) {
    const background = leftRunning(task.id)
      .map((process) => describeLeftRunning(process))
      .join(", ");
    throw new Error(
      `no ${wanted} running in ${task.handle}. In the background: ${background}.`,
    );
  }
  const now = Date.now();
  const stopped = await stopRunningProcesses({
    by: "conversation",
    ...(wanted === undefined ? {} : { id: wanted }),
    sessionId: task.id,
  });
  const lines = stopped.map(({ killed, process }) => {
    const described = describeLeftRunning({
      command: process.command,
      id: process.id,
      runningForMs: awakeMs(process.startedAt.getTime(), now),
    });
    if (!killed?.stoppedByThisCall) {
      return `${process.id} had already ended.`;
    }
    return killed.terminationConfirmed
      ? `Stopped ${described}.`
      : `Told ${described} to stop, but could not confirm it did; \`${TASK_COMMAND.name} list\` will say.`;
  });
  return `${lines.join("\n")}\n`;
}

/**
 * Stops a task whose turn ended on a card still waiting for the person: takes
 * it off its cards, so an answer cannot wake it, and marks it stopped by the
 * chat, as the person's Stop of such a task does for them.
 */
async function stopWaiting(task: ChatTask, { services }: CapabilityContext) {
  await closeAsksOf(task.chatId, task.id);
  await noteTaskStoppedOnCard(task.chatId, task.id, services, "agent");
  return `Stopped ${task.handle}, which was waiting on the person's answer to a card; an answer no longer wakes it. \`instrument task send\` gives it the next thing to do.\n`;
}

/** Ends a working task's turn, and says whether it went idle in time. */
async function stopTurn(task: ChatTask, context: CapabilityContext) {
  // The wake would report the turn this ends as a finish; it is not news.
  context.services.workspace.stopSessions({
    id: task.chatId,
    notice: { by: "agent", wakesChat: false },
    reason: "chat",
    sessionId: task.id,
  });
  // A card it raised on the way would otherwise wake it once answered.
  await closeAsksOf(task.chatId, task.id);
  const timeoutMs = Math.max(
    0,
    Math.min(STOP_CONFIRM_MS, context.remainingYieldMs() - WAIT_MARGIN_MS),
  );
  const stopped = await waitForIdle(
    context.services.workspace,
    task,
    timeoutMs,
  );
  if (!stopped) {
    wakeChatOnceStopped(task, context.services);
  }
  const head = stopped
    ? `Stopped ${task.handle}. Its turn ended where it was; \`instrument task send\` gives it the next thing to do.\n`
    : `Told ${task.handle} to stop; it is still ending, and you will be told when it has.\n`;
  return `${head}${await leftBehind(task, context)}`;
}

/** The most a stopped task's last words take in the result. */
const LAST_WORDS_MAX_LENGTH = 1500;

/**
 * What a task stopped by the chat leaves for it, since no note of its
 * finish follows: what it last said, which may already hold what it found,
 * and the pages it left open, which a result or a sign-in may be on.
 */
async function leftBehind(
  task: ChatTask,
  { services: { browser, tabHost } }: CapabilityContext,
): Promise<string> {
  const ref = { chatId: task.chatId, sessionId: task.id };
  const [said, tabs] = await Promise.all([
    lastAssistantText(ref),
    openTabsOf({ ...ref, browser, tabHost }),
  ]);
  const words = said?.trim()
    ? `It last said:\n${cutText(
        said.trim(),
        LAST_WORDS_MAX_LENGTH,
        `\`${TASK_COMMAND.name} log ${task.handle}\` has the rest`,
      )
        .split("\n")
        .map((line) => (line === "" ? line : `    ${line}`))
        .join("\n")}\n`
    : "";
  const pages =
    tabs.length > 0
      ? `Its pages still open in the window: ${tabs.map((tab) => `${tab.url ?? "a blank page"} (tab ${tab.id})`).join(", ")}.\n`
      : "";
  return `${words}${pages}`;
}

/**
 * Whether a task went idle within `timeoutMs`, checked every
 * {@link STOP_POLL_MS}. A stop ends the step in flight at once, and a session
 * that does not answer is torn down a second later, so a few seconds is
 * enough for anything but a store write that hangs.
 */
async function waitForIdle(
  workspace: Workspace,
  task: ChatTask,
  timeoutMs: number,
) {
  const deadline = Date.now() + timeoutMs;
  while (isWorking(workspace, task.chatId, task.id)) {
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
  }
  return true;
}
