import { z } from "zod";

import { StoreId } from "../../../schemas/store-id";
import { type ChatId } from "../../../schemas/chat-id";
import { isWorking } from "../../chat/activity";
import { stepInFlight } from "../../chat/in-flight";
import { renderSteps, sessionSteps } from "../../chat/steps";
import { TASK_COMMAND } from "../../../model-text/commands/task-command";
import { defineCapability } from "../define";
import { requireChild } from "./children";
import { TASKS_ARE_THE_CHATS } from "./roles";

const DEFAULT_LOG_TAIL_LINES = 120;

export const taskLog = defineCapability({
  input: z.object({
    task: z.string({
      error: "a task id (t1) is required. See `instrument task list`.",
    }),
    steps: z.boolean().default(false).meta({
      description:
        "The outline instead: what it set out to do, each call and how it ended, what it said, one line each and no tool output. Read this first to see what a task is doing; the transcript's tail is whatever printed last.",
    }),
    tail: z
      .number({ error: "--tail takes a number of lines." })
      .int("--tail takes a number of lines.")
      .positive("--tail takes a number of lines.")
      .default(DEFAULT_LOG_TAIL_LINES)
      .meta({
        description: `The last this many lines (${DEFAULT_LOG_TAIL_LINES} unless given).`,
      }),
  }),
  name: "task.log",
  output: z.object({
    /** The last lines asked for, and what a working task is doing as they end. */
    log: z.string(),
    /** How many lines came before them. */
    omitted: z.number().int(),
  }),
  // The notice goes to stderr, so a pipe reads the log's lines alone and the
  // agent still sees that they are not all of them.
  render: ({ log, omitted }, { tail }) => ({
    ...(omitted > 0 && {
      stderr: `${omittedNote(omitted, tail)}\n`,
    }),
    stdout: log,
  }),
  async run({ steps, tail, task: named }, ctx) {
    const task = await requireChild(named, ctx);
    const ref = { sessionId: task.id, chatId: task.chatId };
    const rendered = steps
      ? // The outline rather than the transcript: one line per thing the task
        // set out to do or called, with tool output left out. The transcript's
        // tail is whatever printed last, which for a wide search is a page of
        // paths that says nothing about what the task is doing.
        renderSteps(await sessionSteps(ref))
      : await renderTranscript(ref);
    const lines = rendered.trimEnd().split("\n");
    const omitted = Math.max(0, lines.length - tail);
    const text = lines.slice(-tail).join("\n");
    // The outline's lines are steps that happened; a working task's last line
    // is the one still happening, which no step line measures.
    const inFlight =
      steps && isWorking(task.chatId, task.id)
        ? await stepInFlight(ref)
        : undefined;
    return {
      log: `${text}\n${inFlight ? `now: ${inFlight}\n` : ""}`,
      omitted,
    };
  },
  summary: `A task's transcript, last ${DEFAULT_LOG_TAIL_LINES} lines by default.`,
  surfaces: {
    cli: {
      help: `Composes: \`${TASK_COMMAND.name} log t1 | rg error\`.`,
      positional: ["task"],
      words: ["task", "log"],
    },
  },
  text: ({ log }) => log,
  where: TASKS_ARE_THE_CHATS,
});

/** The tail's own note: the lines shown are the last, not the first. */
function omittedNote(omitted: number, tail: number): string {
  const total = omitted + tail;
  return `Showing the last ${tail} of ${total} lines. --tail ${total} shows them all.`;
}

async function renderTranscript({
  sessionId,
  chatId,
}: {
  sessionId: StoreId.Session;
  chatId: ChatId;
}) {
  // Loaded here rather than at the top: the renderer imports the tool registry,
  // which imports the bash tool, which imports this command, so a static import
  // would close a cycle that leaves the registry half-built when it is read.
  const { getSessionMarkdown } = await import("../../session-to-markdown");
  // The task's own messages: the chat's that it was started from are the
  // reader's own conversation, and a new task's tail would be them.
  return getSessionMarkdown({
    includeContextMessages: false,
    inherited: false,
    sessionId,
    chatId,
  });
}
