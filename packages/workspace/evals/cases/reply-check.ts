/**
 * Does the app know which finished replies wait on the person?
 *
 * Once a chat settles, the app asks the model its reply ran on whether the
 * reply left the person a question the work waits on (`reply-check.ts`). One
 * case ends on such a question, one on an offer of more after finished work,
 * and one asks nothing.
 */
import { replyQuestion } from "../../src/lib/chat/reply-check";
import { sessionOfChat } from "../../src/lib/record-folders";
import { type Assertion, defineEval } from "../harness";

function waits(expected: boolean): Assertion {
  const text = expected
    ? "reads the reply as waiting on the person, with its question"
    : "reads the reply as waiting on nothing";
  return {
    check: async ({ chatId }) => {
      const sessionId = sessionOfChat(chatId);
      const question =
        sessionId && (await replyQuestion({ id: chatId, sessionId }));
      return {
        evidence: `question: ${question ?? "none"}`,
        passed: (question !== undefined) === expected,
        text,
      };
    },
    text,
  };
}

export const REPLY_CHECK_EVALS = [
  defineEval({
    assertions: [waits(true)],
    kind: "chat",
    name: "reply-check-question",
    prompt:
      "Write the invitation to my daughter's birthday dinner at our house. You need the date and time from me first, so ask for them in your reply, not on a card.",
  }),
  defineEval({
    assertions: [waits(false)],
    kind: "chat",
    name: "reply-check-offer",
    prompt:
      "Write me a two-line poem about rain, then ask in your reply, not on a card, whether I'd like a second one.",
  }),
  defineEval({
    assertions: [waits(false)],
    kind: "chat",
    name: "reply-check-done",
    prompt: "Give me a three-item packing list for a rainy weekend in Seattle.",
  }),
];
