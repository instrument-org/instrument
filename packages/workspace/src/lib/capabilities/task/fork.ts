import {
  type AIGatewayModel,
  type AIGatewayModelURI,
} from "@instrument-org/ai-gateway";
import { z } from "zod";

import { type ChatId } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import { ChatReads } from "../../chat-reads";
import { type TaskAsk } from "../../../schemas/task-ask";
import { addChildTask, askTask, type ChatTask } from "../../chat/children";
import { watchAsks } from "../../chat/tasks-elsewhere";
import { defaultModelHere } from "../../chat/turns-elsewhere";
import { findComputer, listComputers, otherComputersOn } from "../../computers";
import { defaultTaskName } from "../../default-task-name";
import { copyHandoffNotes } from "../../handoff-notes";
import {
  handOverBackgroundProcesses,
  listBackgroundProcesses,
  noteJobsHandedTo,
} from "../../background-processes";
import { newMessage } from "../../new-message";
import { workspacePlaces } from "../../workspace-places";
import { normalizeId } from "../../shell-commands/background-jobs";
import { TASK_COMMAND } from "../../../model-text/commands/task-command";
import { type PreferenceReads } from "../../settings/preference-reads";
import { recordHandOff } from "../../shell-commands/task-hand-off";
import { CapabilityFailure, defineCapability } from "../define";
import { chatModel } from "./model-choice";
import { TASKS_ARE_THE_CHATS } from "./roles";
import { type WorkspaceServices } from "../../workspace-services";
import { type ModelAccess } from "../../model-access/model-access";

/**
 * `instrument task new`: starts a task, which is always a fork of the chat.
 * No flag hands it folders, files or apps, since it reaches exactly the
 * chat's.
 */
export const taskNew = defineCapability({
  input: z.object({
    brief: z.string().default(""),
    name: z.string().optional().meta({
      description: "The task's title, which the user sees.",
    }),
    job: z.array(z.string()).default([]).meta({
      description:
        "Hands it a command of yours still running in the background (an id `jobs` lists), which it then waits on rather than you.",
    }),
    on: z.string().optional().meta({
      description:
        "Runs it on another of the user's computers, by the name or id `instrument computers` shows. Only when the user asks for that computer, or the work needs it.",
    }),
  }),
  name: "task.new",
  output: z.object({
    /** Its handle in the chat, `t1`. */
    id: z.string(),
    /** The background processes handed to it with `--job`. */
    jobs: z.array(z.string()).default([]),
    name: z.string(),
    /** The computer it was asked of, by name, with `--on`. */
    on: z.string().optional(),
  }),
  async run({ brief, job, name, on }, ctx) {
    const directive = brief.trim();
    if (!directive) {
      throw new Error(
        `what to do is required, on stdin through a quoted heredoc: ${TASK_COMMAND.name} new --name '<title>' <<'EOF'.`,
      );
    }
    const chatSessionId = ctx.sessionId;
    if (on !== undefined) {
      if (job.length > 0) {
        throw new Error(
          "--job hands over a command running on this computer, so it cannot go with --on.",
        );
      }
      const title = name?.trim() || defaultTaskName(directive);
      const ask = await askElsewhere({
        brief: directive,
        callPartId: ctx.asker.partId,
        chatId: ctx.chatId,
        chatSessionId,
        on,
        preferences: ctx.services.preferences,
        title,
      });
      recordHandOff({ kind: "created", sessionId: ask.id });
      return { id: ask.handle, jobs: [], name: title, on: ask.on };
    }
    const jobs = handedJobs(job, chatSessionId);
    const { model, modelURI } = await chatModel("new", {
      chatId: ctx.chatId,
      models: ctx.services.models,
    });
    // Loaded here: it renders what every tool returned, and this command is
    // one the shell tool runs.
    const { madeRoomForTasks } = await import("../../make-room-for-tasks");
    if (
      await madeRoomForTasks({
        callPartId: ctx.asker.partId,
        chatId: ctx.chatId,
        model,
        sessionId: chatSessionId,
      })
    ) {
      throw new CapabilityFailure(
        "not started yet. This conversation is nearly full and a task begins with a copy of it, so its older tool results were cleared first. Start the task again now, with the same brief: it will start.",
        "refused",
      );
    }
    const title = name?.trim() || defaultTaskName(directive);

    const task = await startFork({
      callPartId: ctx.asker.partId,
      chatId: ctx.chatId,
      chatSessionId,
      model,
      modelURI,
      name: title,
      onSession: (forkSessionId) => {
        handOverBackgroundProcesses({
          from: chatSessionId,
          ids: jobs,
          to: forkSessionId,
          toChatId: ctx.chatId,
        });
      },
      assignment:
        jobs.length > 0
          ? `${directive}\n\nStill running in the background, and yours now under the same ids: ${jobs.join(", ")}. Wait on them with \`fg\` rather than starting them again.`
          : directive,
      services: ctx.services,
    });
    noteJobsHandedTo(chatSessionId, jobs, task.handle);
    recordHandOff({ kind: "created", sessionId: task.id });
    return { id: task.handle, jobs, name: title };
  },
  summary:
    "Start a task: you, carrying on in the background with this conversation as it stands, in this same folder and with the same folders, apps and memories, doing what stdin says while you keep answering here.",
  surfaces: {
    cli: {
      help: `stdin says what to do now and repeats none of the conversation. Prints its
id, t1. You are told when it finishes, or when the last does of several started
together; do not poll it.`,
      positional: ["brief"],
      rest: true,
      stdin: "brief",
      words: ["task", "new"],
    },
  },
  text: ({ id, jobs, name, on }) =>
    on !== undefined
      ? `Asked ${on} to run task ${id} ("${name}"). It starts there once ${on} has this conversation, which can take a minute. You will be told when it finishes, or if ${on} has not started it within a few minutes; do not poll it or wait on it.`
      : `Started task ${id} ("${name}"). It is running now, in this folder with your folders.${jobs.length > 0 ? `\n${jobs.join(", ")} ${jobs.length === 1 ? "is" : "are"} ${id}'s now: it waits on ${jobs.length === 1 ? "it" : "them"}, and fg, kill and jobs here no longer see ${jobs.length === 1 ? "it" : "them"}.` : ""}\nYou will be told when it finishes; do not poll it or wait on it, and say nothing more about it until then unless the user asked something else.`,
  where: TASKS_ARE_THE_CHATS,
});

/**
 * The ids `--job` names, each a command of the chat's still running in the
 * background, which the fork takes over so that it, not the chat, waits on
 * it: the route for work the chat hands off partway, with a build or a
 * download already under way.
 */
function handedJobs(args: string[], sessionId: StoreId.Session): string[] {
  const running = new Set(
    listBackgroundProcesses(sessionId)
      .filter((process) => process.status === "running")
      .map((process) => process.id),
  );
  return args.map((arg) => {
    const id = normalizeId(arg);
    if (!id || !running.has(id)) {
      throw new Error(
        `--job ${arg} is not a command of yours still running; \`jobs\` lists them.`,
      );
    }
    return id;
  });
}

/**
 * Asks another of the person's computers to run a task of the chat, named
 * by `on`: the `deviceAsk` that computer answers and starts it from once
 * it has the chat's records (`startAskedTask`). Refused where the flag is off, for
 * this computer, and for one that does not take tasks.
 */
async function askElsewhere({
  brief,
  callPartId,
  chatId,
  chatSessionId,
  on,
  preferences,
  title,
}: {
  brief: string;
  callPartId: StoreId.Part | undefined;
  chatId: ChatId;
  chatSessionId: StoreId.Session;
  on: string;
  preferences: PreferenceReads;
  title: string;
}): Promise<TaskAsk & { on: string }> {
  if (!otherComputersOn(preferences)) {
    throw new Error(
      "--on: tasks on other computers are off on this computer. Run the task here.",
    );
  }
  const found = findComputer(await listComputers(), on);
  if ("error" in found) {
    throw new Error(`--on: ${found.error}`);
  }
  const { computer } = found;
  if (computer.here) {
    throw new Error(
      `--on: ${computer.name} is this computer. Leave out --on to run the task here.`,
    );
  }
  if (!computer.takesTasks) {
    throw new Error(
      `--on: ${computer.name} does not take tasks. Its Instrument is older than this one.`,
    );
  }
  const ask = await askTask(chatId, {
    at: new Date(),
    brief,
    ...(callPartId && { call: callPartId }),
    device: computer.device,
    forkedAt: await forkPoint({ callPartId, chatId, chatSessionId }),
    from: workspacePlaces().deviceId,
    id: StoreId.newSessionId(),
    title,
  });
  watchAsks(chatId);
  return { ...ask, on: computer.name };
}

/**
 * Starts on this computer a task another computer asked it to run, as that
 * computer named it, forked where it said, on the chat's model as this
 * computer reaches it.
 */
export async function startAskedTask(
  chatId: ChatId,
  chatSessionId: StoreId.Session,
  ask: TaskAsk,
  services: WorkspaceServices,
): Promise<ChatTask> {
  const { model, modelURI } = await askedTaskModel(services.models, chatId);
  return startFork({
    asked: ask,
    assignment: ask.brief,
    callPartId: ask.call,
    chatId,
    chatSessionId,
    model,
    modelURI,
    name: ask.title,
    services,
  });
}

/**
 * The model a task another computer asked of this one runs on: the chat's,
 * or, where this computer has no provider for it (the chat's model was
 * chosen on the asking computer), this computer's default model, as a turn
 * asked of it with no model runs on.
 */
export async function askedTaskModel(
  models: ModelAccess,
  chatId: ChatId,
): Promise<{ model: AIGatewayModel.Type; modelURI: AIGatewayModelURI.Type }> {
  const chats = await chatModel("new", { chatId, models }).catch(
    () => undefined,
  );
  if (chats) {
    return chats;
  }
  const modelURI = await models.defaultModelURI?.();
  const model = await defaultModelHere(models);
  if (modelURI === undefined || model === undefined) {
    throw new Error("new: no model on this computer runs this task.");
  }
  return { model, modelURI };
}

/**
 * The last of the chat's messages a task carries on from: the step whose
 * call (`callPartId`, the `bash` part `instrument task new` runs in) starts
 * it, so the user's words that step answered read as answered, and the
 * chat's other calls in it as made. The task reads the step with its calls
 * answered for it (`handOffResults`), so everything before the step is the
 * prefix the chat's step request sent, which the provider has cached, and
 * only the step itself is new. The newest message when no call is named.
 */
async function forkPoint({
  callPartId,
  chatId,
  chatSessionId,
}: {
  callPartId: StoreId.Part | undefined;
  chatId: ChatId;
  chatSessionId: StoreId.Session;
}): Promise<StoreId.Message> {
  const messages = await ChatReads.transcript({
    chatId,
    sessionId: chatSessionId,
  });
  if (messages.isErr()) {
    throw messages.error;
  }
  const calling = messages.value.findIndex((message) =>
    message.parts.some((part) => part.metadata.id === callPartId),
  );
  const at = calling === -1 ? messages.value.at(-1) : messages.value[calling];
  if (!at) {
    throw new Error("there is no conversation to carry on from yet.");
  }
  return at.id;
}

/**
 * Starts a task of a chat: a session in the chat's store that carries the
 * chat's conversation on from where it stands, works in the chat's folder
 * with the chat's folders, model and effort, and runs the agent on
 * `assignment` as its own first turn. Returns the task once it has
 * been asked to start.
 */
async function startFork({
  asked,
  assignment,
  callPartId,
  chatId,
  chatSessionId,
  model,
  modelURI,
  name,
  onSession,
  services,
}: {
  /** The ask another computer wrote for it, whose session, handle and fork point it takes. */
  asked?: Pick<TaskAsk, "forkedAt" | "handle" | "id">;
  /** What the chat asks the task to do, as it wrote it. */
  assignment: string;
  /** The call starting it, whose step the task carries on from. */
  callPartId: StoreId.Part | undefined;
  chatId: ChatId;
  chatSessionId: StoreId.Session;
  model: AIGatewayModel.Type;
  modelURI: Parameters<typeof newMessage>[0]["modelURI"];
  name: string;
  /** Called with the task's session before its first turn starts. */
  onSession?: (sessionId: StoreId.Session) => void;
  services: WorkspaceServices;
}): Promise<ChatTask> {
  const chatSession = await ChatReads.session({
    chatId,
    sessionId: chatSessionId,
  });
  if (chatSession.isErr()) {
    throw chatSession.error;
  }
  const now = new Date();
  const task = await addChildTask(chatId, {
    createdAt: now,
    forkedAtMessageId:
      asked?.forkedAt ??
      (await forkPoint({ callPartId, chatId, chatSessionId })),
    ...(asked && { handle: asked.handle }),
    id: asked?.id ?? StoreId.newSessionId(),
    // The chat's rollover boundary holds for what the task carries on from,
    // so it sends what the chat sends rather than history the chat dropped.
    ...(chatSession.value.rolledOverAfterMessageId
      ? {
          rolledOverAfterMessageId: chatSession.value.rolledOverAfterMessageId,
          rolledOverUnderUsableTokens:
            chatSession.value.rolledOverUnderUsableTokens,
          // And so does whether it holds for each model, so the task sends
          // the history the chat's model was sent.
          rolloverWindows: chatSession.value.rolloverWindows,
        }
      : {}),
    title: name,
    updatedAt: now,
  });
  const sessionId = task.id;
  // The chat's notes as they stand, which the task reads in place of the
  // turns a rollover dropped, and keeps up apart from the chat's from here.
  await copyHandoffNotes(
    { chatId, sessionId: chatSessionId },
    { chatId, sessionId },
  );
  const message = await newMessage({
    fromChat: {
      ...(callPartId && { call: { handle: task.handle, partId: callPartId } }),
      kind: "assignment",
      text: assignment,
    },
    modelURI,
    prompt: "",
    services,
    sessionId,
    chatId,
  });
  if (message.isErr()) {
    throw message.error;
  }
  onSession?.(sessionId);
  services.workspace.createSession({
    id: chatId,
    message: message.value,
    model,
    sessionId,
  });
  return task;
}
