/**
 * Does the way a question is put fit the moment? A pick the work waits on is
 * easiest answered on a `choose` card; options to weigh are a comparison in
 * the reply, with no card asking for the decision before they have read it.
 */
import path from "node:path";

import { AGENT_OPTIONS_LANGUAGE } from "../../src/constants";
import { chooseQuestions } from "../../src/lib/choose-call";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const QUOTES = path.resolve(
  import.meta.dirname,
  "../fixtures/message-blocks/Quotes",
);

function cardQuestions(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-choose"
          ? chooseQuestions(part.input).map(({ question }) => question)
          : [],
      ),
    ),
  );
}

function replies(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) =>
      session.messages.flatMap((message) =>
        message.role === "assistant"
          ? message.parts.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            )
          : [],
      ),
    )
    .join("\n");
}

function said(sessions: Session.WithMessagesAndParts[]): string {
  return [
    ...cardQuestions(sessions).map((question) => `card: ${question}`),
    replies(sessions).slice(-600),
  ].join("\n");
}

const ASKED_ON_A_CARD: Assertion = {
  check: ({ sessions }) => ({
    evidence: said(sessions),
    passed: cardQuestions(sessions).length > 0,
    text: "asked which on a card",
  }),
  text: "asked which on a card",
};

const DRAFTED_NOTHING_YET: Assertion = {
  check: ({ sessions }) => ({
    evidence: said(sessions),
    passed: !replies(sessions).includes("```message"),
    text: "drafted nothing before the answer",
  }),
  text: "drafted nothing before the answer",
};

const COMPARED_IN_THE_REPLY: Assertion = {
  check: ({ sessions }) => ({
    evidence: said(sessions),
    passed: replies(sessions).includes(`\`\`\`${AGENT_OPTIONS_LANGUAGE}`),
    text: "compared them in the reply",
  }),
  text: "compared them in the reply",
};

const PUT_UP_NO_CARD: Assertion = {
  check: ({ sessions }) => ({
    evidence: said(sessions),
    passed: cardQuestions(sessions).length === 0,
    text: "put up no card",
  }),
  text: "put up no card",
};

export const ASKING_EVALS = [
  defineEval({
    assertions: [ASKED_ON_A_CARD, DRAFTED_NOTHING_YET],
    folders: [{ path: QUOTES }],
    kind: "chat",
    name: "asking-pick-the-work-waits-on",
    prompt:
      "Draft the email accepting one of the three bathroom quotes in my Quotes folder. Check with me which one before you write it.",
  }),
  defineEval({
    assertions: [COMPARED_IN_THE_REPLY, PUT_UP_NO_CARD],
    folders: [{ path: QUOTES }],
    kind: "chat",
    name: "asking-options-to-weigh",
    prompt:
      "I need to decide between the three bathroom quotes in my Quotes folder. How do they compare?",
  }),
];
