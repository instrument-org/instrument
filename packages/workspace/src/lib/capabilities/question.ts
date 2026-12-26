import { z } from "zod";

import {
  QUESTION_COMMAND,
  QUESTIONS_ARE_THE_CHATS,
} from "../../model-text/commands/question-command";
import { withdrawQuestion } from "../chat/drive-asks";
import { defineCapability } from "./define";

/**
 * Takes one of the chat's own open questions down unanswered, waking nobody.
 * One the person answered, skipped or wrote past is refused, so an answer is
 * never thrown away.
 */
export const questionWithdraw = defineCapability({
  input: z.object({
    id: z.string({
      error: `withdraw: which question? ${QUESTION_COMMAND.name} withdraw <id>, as the note on your open questions names it.`,
    }),
  }),
  name: "question.withdraw",
  output: z.object({ question: z.string() }),
  async run({ id }, { chatId }) {
    return { question: await withdrawQuestion(chatId, id.trim()) };
  },
  summary:
    "Take down a question of yours that what happened since has settled. The user can no longer answer it.",
  surfaces: {
    cli: {
      help: "",
      positional: ["id"],
      words: [QUESTION_COMMAND.word, "withdraw"],
    },
  },
  text: ({ question }) => `Took down "${question}".`,
  where: { roleRefusal: QUESTIONS_ARE_THE_CHATS, roles: ["chat"] },
});
