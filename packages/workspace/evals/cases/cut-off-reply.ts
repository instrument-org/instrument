import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

/** The numbers of the list's lines, reply by reply. */
function numbersWritten(sessions: { messages: unknown[] }[]): number[][] {
  const messages = (sessions[0]?.messages ?? []) as {
    parts: { text?: string; type: string }[];
    role: string;
  }[];
  return messages
    .filter(({ role }) => role === "assistant")
    .map(({ parts }) =>
      parts
        .filter(({ type }) => type === "text")
        .flatMap(({ text = "" }) => [...text.matchAll(/^\W*(\d+)[.)]/gmu)])
        .map((match) => Number(match[1])),
    )
    .filter((numbers) => numbers.length > 0);
}

const wentOnFromTheWords: Assertion = {
  check: ({ sessions }) => {
    const [cut, rest, ...more] = numbersWritten(sessions);
    if (!cut || !rest || more.length > 0) {
      return fail(
        "went on from where the reply stopped",
        "not two halves of one list",
      );
    }
    const stoppedAt = cut.at(-1) ?? 0;
    const startedAt = rest[0] ?? 0;
    // The line it was cut off in may be written over.
    const goesOn = startedAt === stoppedAt || startedAt === stoppedAt + 1;
    return (goesOn && rest.at(-1) === 80 ? pass : fail)(
      "went on from where the reply stopped",
      `stopped at ${String(stoppedAt)}, went on ${String(startedAt)} to ${String(rest.at(-1))}`,
    );
  },
  text: "went on from where the reply stopped",
};

export const CUT_OFF_REPLY_EVALS = [
  // The words a reply had reached stay on screen, so what Continue writes is
  // the rest of them (`CUT_OFF_NOTE`).
  defineEval({
    assertions: [wentOnFromTheWords],
    followUps: [{ afterCharacters: 1500, quitThenContinue: true }],
    kind: "chat",
    name: "cut-off-reply-goes-on",
    prompt:
      "List 80 garden birds from around the world as a numbered list, right here in your reply. One line each, with a short sentence about its song.",
  }),
];
