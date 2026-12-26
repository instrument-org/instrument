import {
  answerFeedbackFollowUp,
  answerFeedbackQuestion,
  closeFeedbackQuestion,
  isFeedbackQuestionUp,
  noteFeedbackQuestionShown,
} from "@/electron-main/lib/feedback-question";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { FEEDBACK_ANSWERS, MISSED_PARTS } from "@/shared/feedback-question";
import { REPORT_NOTE_MAX_LENGTH } from "@/shared/problem-reports";
import { liveRead } from "@instrument-org/workspace/electron";
import { z } from "zod";

const live = {
  /** Whether the question is up at the sidebar's foot. */
  isUp: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [
        publisher.subscribe("notices.updated", { signal }),
        publisher.subscribe("preferences.updated", { signal }),
      ],
      read: () => isFeedbackQuestionUp(),
    });
  }),
};

const shown = base.handler(() => {
  noteFeedbackQuestionShown();
});

const close = base.handler(() => {
  closeFeedbackQuestion();
});

// Neither waits for its report to be sent: one that can't be is kept and
// sent later, so there is nothing for the card to say about it.
const answer = base
  .input(z.object({ id: z.enum(FEEDBACK_ANSWERS.map(({ id }) => id)) }))
  .handler(({ input }) => {
    const picked = FEEDBACK_ANSWERS.find(({ id }) => id === input.id);
    if (picked) {
      void answerFeedbackQuestion(picked);
    }
  });

const followUp = base
  .input(
    z.union([
      z.object({
        followUp: z.literal("miss"),
        part: z.enum(MISSED_PARTS.map(({ id }) => id)),
      }),
      z.object({
        followUp: z.enum(["better", "miss"]),
        // Room for the question, which goes under it in the report.
        note: z
          .string()
          .trim()
          .min(1)
          .max(REPORT_NOTE_MAX_LENGTH - 200),
      }),
    ]),
  )
  .handler(({ input }) => {
    if ("note" in input) {
      void answerFeedbackFollowUp(input.followUp, { note: input.note });
      return;
    }
    const part = MISSED_PARTS.find(({ id }) => id === input.part);
    if (part) {
      void answerFeedbackFollowUp(input.followUp, { part });
    }
  });

export const feedbackQuestion = { answer, close, followUp, live, shown };
