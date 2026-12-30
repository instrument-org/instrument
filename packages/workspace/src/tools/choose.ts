import ms from "ms";
import { ok } from "neverthrow";
import { z } from "zod";

import { AGENT_DECIDE_LANGUAGE } from "../constants";
import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import {
  answerModelLines,
  chooseAnswer,
  ChooseInputSchema,
  chooseQuestions,
} from "../lib/choose-call";
import { defineCapability } from "../lib/capabilities/define";
import { executeError } from "../lib/execute-error";
import { recordQuestion } from "../lib/chat/asks";
import { hasUnreadLeadIn } from "../lib/chat/unread-lead-in";
import { modelTool } from "../lib/capabilities/tool";
import { ABOVE_REPLY_BOX, QUESTION_SKIP } from "../lib/screen-words";
import { TOOL_NAMES } from "./name";

// A task runs the chat's agent, questions included, where nobody sees a card.
const ROLE_REFUSAL =
  "You are a task the chat started, running in the background, where nobody sees a card: the chat asks the user its questions itself. Do your assignment, and end your last message with a needs fence naming what you need from the user, if anything.";

const NoteSchema = z.string().trim().min(1).optional();

/**
 * The longest question a card takes. Real cards' questions run about 60
 * characters, nine in ten under 125; one past this is context that belongs
 * in the message sent before the card.
 */
const MAX_QUESTION_CHARS = 200;

/**
 * Ask the user closed questions, one to four on one card.
 *
 * The call returns at once, so no turn waits on the user: it raises a
 * `question` ask, by its part's id, held until the turn is over, when the
 * card goes up by the composer with the others the turn asked. They send
 * or skip each card from any device; the computer that asked writes each
 * answer onto its call, and once the turn's cards are all done wakes the
 * chat once, the way a permission card's answer does (`drive-asks.ts`).
 * Writing in the chat instead closes them as answered in that reply, which
 * the call records (`inReply`) for the card to say.
 *
 * The answered outputs are what a call returned when the turn waited on the
 * card, which transcripts from then still hold.
 */
const chooseCapability = defineCapability({
  input: ChooseInputSchema,
  name: "asks.choose",
  summary: "Puts questions with choices to the person on a card.",
  surfaces: {
    tool: {
      description: `Put one to four questions with multiple choice options to the user on one card in the chat. The card shows them one question at a time, each with your choices numbered from 1, a row for an answer in their own words, and ${QUESTION_SKIP}, so the card is the whole of the ask and never needs an 'Other' or '${QUESTION_SKIP}' choice of yours. They send every answer together, or reply in the chat instead, which may name a choice by its number. When the choices differ in a way easier seen than read (a layout, code, a mockup, a few facts side by side), give every choice a \`detail\` showing it; leave \`detail\` out for plain preferences and yes/no. Questions you need answered before going on go on one card, never a card each; ask a later card only for a question that depends on an earlier answer. Which of five or more things to cancel, archive, invite, mark done or change is not a question for a card, \`multiSelect\` included: end your reply with a ${AGENT_DECIDE_LANGUAGE} fence. A card is for an answer you cannot go on without. Your turn ends on this call, and their answers reach you later as a message of their own, so do what does not depend on them first. Only the chat's card reaches the user: in a task, name the choice in your needs fence instead.`,
      execute: async ({
        chatId,
        input,
        messageId,
        partId,
        sessionId,
        signal,
      }) => {
        // Checked here and never in the schema, which also reads cards
        // already asked, longer ones included.
        const isLong = input.questions.some(
          ({ question }) =>
            question.length > MAX_QUESTION_CHARS || question.includes("\n"),
        );
        if (isLong) {
          return executeError(
            `No card went up: a question is one sentence of at most ${String(MAX_QUESTION_CHARS)} characters, with no line breaks. Send what the user needs to know with ${TOOL_NAMES.sendToUser}, then call ${TOOL_NAMES.choose} again.`,
          );
        }
        if (await hasUnreadLeadIn({ chatId, messageId, sessionId })) {
          return executeError(
            `No card went up: the user saw only a short summary of what you wrote before this call. Send what they need to answer it, in full, with ${TOOL_NAMES.sendToUser}, then call ${TOOL_NAMES.choose} again.`,
          );
        }
        // Asked during the turn, so held until the session is at rest.
        await recordQuestion(
          { chatId, messageId, partId, sessionId, signal },
          chooseQuestions(input),
          { held: true },
        );
        return ok({ asked: true as const });
      },
      readOnly: true,
      timeoutMs: () => ms("10 seconds"),
      toModelOutput: ({ input, output }) => {
        if ("asked" in output) {
          return {
            type: "text",
            value: `The user now sees your questions and their choices on a card ${ABOVE_REPLY_BOX}, and answers there. Their answers reach you together as a message of their own.`,
          };
        }
        const answer = chooseAnswer(output);
        return {
          type: "text",
          value:
            answer === undefined
              ? "The user answered the card."
              : answerModelLines(chooseQuestions(input), answer).join("\n"),
        };
      },
      name: "choose",
      output: z.union([
        z.object({
          /**
           * Written onto the call when the person answers, for the card to draw;
           * the agent hears it from the `data-questionAnswer` the answer wakes
           * the chat with, so the call reads the same to the model either way.
           * A call answered by an earlier build holds its answer in that
           * build's shape, which `chooseAnswer` reads.
           */
          answer: SessionMessageDataPart.QuestionCardAnswerSchema.optional(),
          asked: z.literal(true),
          /**
           * Written onto the call when the person wrote in the chat while the
           * card was up, which closes it: the reply is their answer.
           */
          inReply: z.literal(true).optional(),
          /**
           * Written onto the call when the agent took the card down, what
           * happened since having settled the question.
           */
          withdrawn: z.literal(true).optional(),
        }),
        z.object({ declined: z.literal(true), note: NoteSchema }),
        z.object({
          note: NoteSchema,
          selectedChoice: z.string().trim().min(1),
        }),
      ]),
    },
  },
  where: {
    roles: ["chat"],
    roleRefusal: ROLE_REFUSAL,
  },
});

export const Choose = modelTool(chooseCapability);
