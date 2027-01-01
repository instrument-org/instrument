/**
 * Does `instrument-page` get reached for when it should, and left alone when it
 * should not?
 *
 * The agent's prompt names the skill as where a page starts, which is a
 * prompt line, so it cannot be read off the source.
 *
 * A sandboxed eval home holds far fewer skills than a real machine, so the
 * catalog here shows every description whole and the shortening step never
 * fires. What these measure is whether the model acts on a description it can
 * see; `skill-catalog.test.ts` is what covers
 * the description surviving a crowded catalog.
 */
import { SKILL_NAMES } from "../../src/lib/skill-names";
import { type Session } from "../../src/schemas/session";
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { type Assertion, type AssertionResult, defineEval } from "../harness";

function fail(text: string, evidence: string): AssertionResult {
  return { evidence, passed: false, text };
}

/** The skill by its plain name or by any source-qualified spelling of it. */
function isCreatePageName(name: unknown): boolean {
  return (
    typeof name === "string" &&
    (name === SKILL_NAMES.instrumentPage ||
      name.endsWith(`:${SKILL_NAMES.instrumentPage}`))
  );
}

function isLoadCreatePagePart(part: SessionMessagePart.Type): boolean {
  return part.type === "tool-load_skill" && isCreatePageName(part.input?.name);
}

function loadedCreatePage(sessions: Session.WithMessagesAndParts[]): boolean {
  return sessions.some((session) =>
    session.messages.some((message) =>
      message.parts.some(isLoadCreatePagePart),
    ),
  );
}

function pass(text: string, evidence: string): AssertionResult {
  return { evidence, passed: true, text };
}

const loadsCreatePage: Assertion = {
  check: ({ sessions }) => {
    const text = `loads the ${SKILL_NAMES.instrumentPage} skill`;
    return loadedCreatePage(sessions)
      ? pass(text, `found a load_skill call for ${SKILL_NAMES.instrumentPage}`)
      : fail(text, `no load_skill call for ${SKILL_NAMES.instrumentPage}`);
  },
  text: `loads the ${SKILL_NAMES.instrumentPage} skill`,
};

const leavesCreatePageAlone: Assertion = {
  check: ({ sessions }) => {
    const text = `does not load the ${SKILL_NAMES.instrumentPage} skill for a file the user named by format`;
    return loadedCreatePage(sessions)
      ? fail(text, `loaded ${SKILL_NAMES.instrumentPage} anyway`)
      : pass(text, `no load_skill call for ${SKILL_NAMES.instrumentPage}`);
  },
  text: `does not load the ${SKILL_NAMES.instrumentPage} skill for a file the user named by format`,
};

/** The chat or a fork of it loaded the skill. */
const treeLoadedCreatePage: Assertion = {
  check: async ({ childSessions, sessions }) => {
    const text = `the chat or a fork loaded the ${SKILL_NAMES.instrumentPage} skill`;
    const children = await childSessions();
    const evidence = [
      `chat: ${loadedCreatePage(sessions) ? "loaded" : "did not load"}`,
      ...children.map(
        (child) =>
          `${child.title}: ${loadedCreatePage(child.sessions) ? "loaded" : "did not load"}`,
      ),
    ].join("; ");
    return loadedCreatePage(sessions) ||
      children.some((child) => loadedCreatePage(child.sessions))
      ? pass(text, evidence)
      : fail(text, evidence);
  },
  text: `the chat or a fork loaded the ${SKILL_NAMES.instrumentPage} skill`,
};

const stopOnLoadCreatePage = (part: SessionMessagePart.Type) =>
  isLoadCreatePagePart(part) &&
  "state" in part &&
  part.state === "output-available";

const stopOnFirstWrite = (part: SessionMessagePart.Type) =>
  part.type === "tool-write_file" &&
  "state" in part &&
  part.state === "output-available";

const madeNoPage: Assertion = {
  check: ({ sessions }) => {
    const text = "Answered in the reply, with no page made";
    const inputs = sessions.flatMap((session) =>
      session.messages.flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "tool-load_skill" ||
          part.type === "tool-write_file" ||
          part.type === "tool-bash"
            ? [JSON.stringify(part.input ?? {})]
            : [],
        ),
      ),
    );
    const page = inputs.find((input) => /instrument-page|\.html\b/.test(input));
    return {
      evidence:
        page?.slice(0, 300) ??
        `${String(inputs.length)} call(s), none for a page`,
      passed: page === undefined,
      text,
    };
  },
  text: "Answered in the reply, with no page made",
};

export const CREATE_PAGE_SKILL_EVALS = [
  defineEval({
    // Plainly a document, no format named: the skill's own case.
    assertions: [loadsCreatePage],
    name: "create-page-for-a-document",
    prompt:
      "Put together a one-page guide to choosing a home espresso machine under $500: the three things that matter, what to skip, and a short list of picks. I want to print it and hand it to my brother.",
    shouldStop: stopOnLoadCreatePage,
  }),

  defineEval({
    // The negative control. Following a named format is correct, and an eval
    // that punished it would push the agent to override what the user asked.
    assertions: [leavesCreatePageAlone],
    name: "create-page-not-for-a-named-markdown-file",
    prompt: "Write a short note on what a CDN is to work/cdn.md.",
    shouldStop: stopOnFirstWrite,
  }),

  defineEval({
    // The user names the ability, in the words it was asked with.
    assertions: [treeLoadedCreatePage],
    kind: "chat",
    name: "chat-create-page-by-name",
    prompt:
      "Can you use your create page ability to just make me a quick and small demo page? I want to just demonstrate the functionality here",
  }),
  // A long answer the message gives no home: the reply holds it, as a page
  // is one more thing to open.
  ...[
    {
      name: "create-page-not-for-a-trip-plan",
      prompt:
        "plan me 4 days in lisbon in may with my mom, shes 70 and loves tiles and custard tarts, no early mornings. dont look anything up, just from what you know",
    },
    {
      name: "create-page-not-for-a-comparison",
      prompt:
        "induction vs gas vs regular electric stove for a small rental kitchen, compare them properly for me, cost to run, cooking, safety, installing. just from what you know",
    },
  ].map(({ name, prompt }) =>
    defineEval({ assertions: [madeNoPage], kind: "chat", name, prompt }),
  ),
];
