/**
 * Does the app know which finished replies wait on the person?
 *
 * Once a chat settles, the app asks the model its reply ran on whether the
 * reply left the person a question the work waits on (`reply-check.ts`). One
 * case ends on such a question, one on an offer of more after finished work,
 * and one asks nothing.
 */
import { lastReplyCheck } from "../../src/lib/chat/reply-check";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Assertion, defineEval } from "../harness";

/** How long the check may take to start once the chat has settled. */
const WAIT_MS = 60_000;

async function checkOf(chatId: ChatId) {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const check = lastReplyCheck(chatId);
    if (check || Date.now() > until) {
      return check;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

function waits(expected: boolean): Assertion {
  const text = expected
    ? "reads the reply as waiting on the person, with its question"
    : "reads the reply as waiting on nothing";
  return {
    check: async ({ chatId }) => {
      const check = await checkOf(chatId);
      const question = await check?.question;
      return {
        evidence: check
          ? `question: ${question ?? "none"}`
          : "the reply was never checked",
        passed: check !== undefined && (question !== undefined) === expected,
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
