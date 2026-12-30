import { z } from "zod";

import { chatAskStates } from "../../chat/asks";
import { openAsksOf } from "../../chat/open-asks";
import { sessionOfChat } from "../../record-folders";
import { type ChatId } from "../../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../../schemas/session/message-data-part";
import { MESSAGE_CAP, takeMessageSlot } from "../../chat/message-cap";
import { cardNamed } from "../../chat/wake";
import { recordHandOff } from "../../shell-commands/task-hand-off";
import { defineCapability } from "../define";
import { requireChild, requireHere } from "./children";
import { deliver } from "./delivery";
import { chatModel } from "./model-choice";
import { TASKS_ARE_THE_CHATS } from "./roles";

export const taskSend = defineCapability({
  input: z.object({
    task: z.string({
      error: "a task id (t1) is required. See `instrument task list`.",
    }),
    answer: z.boolean().default(false).meta({
      description:
        "Add the user's answer on your card they answered last, as they gave it: what the card asked, its choices, and what they picked or wrote.",
    }),
    message: z.string().default(""),
    now: z.boolean().default(false).meta({
      description:
        "Stop the step in flight and run the message as its next turn: for a correction that makes the current work wrong, or a task whose latest step has run for minutes without a tool call.",
    }),
  }),
  name: "task.send",
  output: z.object({
    /** The cards an idle task's turn ended on that are still up, which an answer wakes it from again. */
    cards: z.array(z.string()),
    id: z.string(),
    /** Set when `--answer` found no answered card, so the message went alone. */
    noAnswer: z.literal(true).optional(),
    /** Whether it was working when the message reached it. */
    running: z.boolean(),
    now: z.boolean(),
  }),
  async run({ answer: withAnswer, message, now, task: named }, ctx) {
    const task = await requireChild(named, ctx);
    await requireHere(ctx.services.workspace, task, "send");
    const prompt = message.trim();
    if (!prompt) {
      throw new Error(
        "send: a message is required, on stdin through a quoted heredoc.",
      );
    }
    if (!takeMessageSlot(task.id)) {
      throw new Error(
        `send: ${task.handle} has had ${MESSAGE_CAP} messages in the last 5 minutes. Wait for its report, or stop it with \`instrument task stop ${task.handle}\`.`,
      );
    }
    const answer = withAnswer ? await lastAnsweredCard(ctx.chatId) : undefined;
    const { message: sent, running } = await deliver({
      answer,
      interrupt: now,
      modelChoice: await chatModel("send", {
        chatId: ctx.chatId,
        models: ctx.services.models,
      }),
      prompt,
      services: ctx.services,
      to: task,
    });
    recordHandOff({ kind: "sent", messageId: sent.id, sessionId: task.id });
    const cards = running
      ? []
      : (await openAsksOf(task.chatId, task.id)).map(cardNamed);
    return {
      cards,
      id: task.handle,
      ...(withAnswer && answer === undefined && { noAnswer: true as const }),
      now,
      running,
    };
  },
  summary:
    "Deliver a message into a task: it runs now if idle; if busy, the task hears it at its next step. Follow-ups, corrections, answers to its questions.",
  surfaces: {
    cli: {
      help: "Same heredoc as `new`.",
      positional: ["task", "message"],
      rest: true,
      stdin: "message",
      words: ["task", "send"],
    },
  },
  text: ({ cards, id, noAnswer, now, running }) =>
    `${
      running
        ? now
          ? `Sent to ${id}. Its step in flight was stopped, and it takes this up as its next turn; you will be told when that turn finishes.`
          : `Sent to ${id}. It is busy and will hear this at its next step; you will be told when its turn finishes. If its latest step has run for minutes without a tool call, \`send --now\` interrupts it.`
        : `Sent to ${id}. It is running now; you will be told when it finishes.${cards.length > 0 ? ` Its card${cards.length === 1 ? " is" : "s are"} still up for the person (${cards.join("; ")}), and their answer wakes it again.` : ""}`
    }${noAnswer ? ` None of your cards has an answer, so only your message went: if it leaves out what the user said, send their words.` : ""}`,
  where: TASKS_ARE_THE_CHATS,
});

/**
 * The chat's own card the person answered last, with the choices it showed
 * and their answer, read from the card's ask.
 */
async function lastAnsweredCard(
  chatId: ChatId,
): Promise<SessionMessageDataPart.FromChatDataPart["answer"]> {
  const chatSession = sessionOfChat(chatId);
  const answered = (await chatAskStates(chatId)).flatMap(({ ask }) =>
    ask.kind === "question" &&
    ask.card !== undefined &&
    ask.askers.some((asker) => asker.sessionId === chatSession) &&
    ask.stage.is === "closed" &&
    ask.stage.outcome.kind === "question"
      ? [
          {
            answer: ask.stage.outcome.answer,
            at: ask.stage.closedAt ?? ask.askedAt,
            card: ask.card.map(({ choices, question }) => ({
              choices: choices.map(({ description, label }) => ({
                ...(description !== undefined && { description }),
                label,
              })),
              question,
            })),
          },
        ]
      : [],
  );
  const last = answered
    .toSorted((a, b) => a.at.getTime() - b.at.getTime())
    .at(-1);
  return last && { answer: last.answer, card: last.card };
}
