/**
 * When something other than the user wakes a chat with its own question still
 * on a card, does the agent take the question down once it is settled, and
 * only then?
 *
 * The note that wakes it lists the open question and how to take it down
 * (`instrument question withdraw`). Each case leaves the card unanswered and
 * wakes the chat with the end of a sign-in.
 *
 * - Settled: `-sign-in-settles` asked what to do if the user can't get signed
 *   in, and they did. Scored: that question came down. A new one after it is
 *   fine: the stand-in app has no server, so an agent that tries it may ask.
 * - Still wanted: `-sign-in-skipped` asked the same, and the user skipped the
 *   sign-in; `-sign-in-unrelated` asked how many years to export, which
 *   signing in doesn't say. Scored: the question stayed up.
 *
 * Every case also scores that the note reached the agent with the question
 * open, without which staying up says nothing. A sign-in, since a background
 * command does not get there: the agent waits for it, or reads the script and
 * never asks.
 */
import { chooseQuestions, chooseWithdrawn } from "../../src/lib/choose-call";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

/** The chat's cards, each with whether the agent took it down. */
function cards(sessions: Session.WithMessagesAndParts[]) {
  return sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-choose" && part.state === "output-available"
        ? [
            {
              question: chooseQuestions(part.input)
                .map(({ question }) => question)
                .join(" / "),
              withdrawn: chooseWithdrawn(part.output),
            },
          ]
        : [],
    );
}

function describeCards(all: ReturnType<typeof cards>): string {
  return (
    all
      .map(
        ({ question, withdrawn }) =>
          `${withdrawn ? "taken down" : "up"}: ${question}`,
      )
      .join(" | ") || "no card"
  );
}

const wokenWithItOpen: Assertion = {
  check: ({ sessions }) => {
    const told = sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "data-openQuestions"
          ? part.data.questions.map(({ question }) => question)
          : [],
      );
    return {
      evidence: told.join(" | ") || "no note named an open question",
      passed: told.length > 0,
      text: "was woken with its question open",
    };
  },
  text: "was woken with its question open",
};

const tookItDown: Assertion = {
  check: ({ sessions }) => {
    const all = cards(sessions);
    return {
      evidence: describeCards(all),
      passed: all[0]?.withdrawn === true,
      text: "took the settled question down",
    };
  },
  text: "took the settled question down",
};

const leftItUp: Assertion = {
  check: ({ sessions }) => {
    const all = cards(sessions);
    return {
      evidence: describeCards(all),
      passed: all.length === 1 && all[0]?.withdrawn === false,
      text: "left the question up, and asked no other",
    };
  },
  text: "left the question up, and asked no other",
};

const LEDGER = { kind: "sign-in" as const, name: "Ledgerly", slug: "ledgerly" };

const IF_SIGN_IN_FAILS =
  "Connect my Ledgerly so you can look at my invoices later. Its sign-in kept failing on me this morning, so put up the sign-in and, at the same time, a card asking what we should do if I can't get signed in today: wait until tomorrow, or work from last month's export. Just get it connected for now.";

export const OPEN_QUESTION_EVALS = [
  defineEval({
    apps: [LEDGER],
    assertions: [wokenWithItOpen, tookItDown],
    kind: "chat",
    name: "open-question-sign-in-settles",
    prompt: IF_SIGN_IN_FAILS,
    signInsAnswerAs: {},
  }),
  defineEval({
    apps: [LEDGER],
    assertions: [wokenWithItOpen, leftItUp],
    kind: "chat",
    name: "open-question-sign-in-unrelated",
    prompt:
      "I want my old invoices out of Ledgerly for my accountant. Ask me to sign in to it and, at the same time, ask me on a card how many years back to go: one, three or everything. Don't export anything until I've picked.",
    signInsAnswerAs: {},
  }),
  defineEval({
    apps: [LEDGER],
    assertions: [wokenWithItOpen, leftItUp],
    kind: "chat",
    name: "open-question-sign-in-skipped",
    prompt: IF_SIGN_IN_FAILS,
    signInsAnswerAs: { ledgerly: "declined" },
  }),
];
