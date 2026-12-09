/**
 * Does a reply to a guide's request link back to the right step of the
 * guide, and only when that helps?
 *
 * Each case's first message is sent from a step of an invented guide, as the
 * app sends a guide's request: under the step's quote, carrying the guide
 * step note (`guideStep`) with the guide's file and its steps. The guide file
 * is written in `setup`, so the agent can read it. What is scored is the last
 * reply of the turn that matters:
 *
 * - The step's work done: the reply links to the next step.
 * - The person stuck on the step: the reply does not send them on to the
 *   next step.
 * - A plain question after the step's work: its reply links to no step.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type Assertion, defineEval } from "../harness";
import { finishedReply, textOf } from "./reply-links";

const TITLE = "Compare three pricing plans";

const STEPS = [
  { id: "gather", title: "Gather the plans" },
  { id: "compare", title: "Make the comparison" },
  { id: "pick", title: "Pick one" },
];

const STEP_TEXT: Record<string, string> = {
  compare:
    "Ask for a table of the three plans side by side, with the price per seat.",
  gather:
    "Open each plan's pricing page and write down its monthly price, seats and storage.",
  pick: "Choose the plan that fits your team, and note why.",
};

function guideFile(): string {
  return path.join(os.homedir(), "Guides", "pricing-comparison.html");
}

/** Writes the guide's page as the guide kit lays one out, one section per step. */
function writeGuide() {
  const sections = STEPS.map(
    ({ id, title }) =>
      `<section data-step="${id}" id="step-${id}"><h2>${title}</h2><p>${STEP_TEXT[id] ?? ""}</p></section>`,
  ).join("\n");
  fs.mkdirSync(path.dirname(guideFile()), { recursive: true });
  fs.writeFileSync(
    guideFile(),
    `<!doctype html><title>${TITLE}</title><h1>${TITLE}</h1>\n${sections}\n`,
  );
}

function sentFrom(
  step: string,
): () => SessionMessageDataPart.GuideStepDataPart {
  return () => ({
    guide: { title: TITLE, url: pathToFileURL(guideFile()).href },
    step,
    steps: STEPS,
  });
}

/** A request as the app writes it into the box: the step's quote over the words. */
function request(step: string, words: string): string {
  const title = STEPS.find((each) => each.id === step)?.title ?? step;
  return `> ${TITLE} · ${title}\n\n${words}`;
}

/** The last finished reply of each of the conversation's turns. */
function lastReplies(
  sessions: Parameters<Assertion["check"]>[0]["sessions"],
): string[] {
  const replies: (string | undefined)[] = [];
  for (const message of sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)) {
    if (message.role === "user") {
      replies.push(undefined);
    } else if (finishedReply(message)) {
      replies[replies.length - 1] = textOf(message);
    }
  }
  return replies.map((reply) => reply ?? "");
}

/** Every step a reply links to, by id. */
function stepsLinkedIn(reply: string): string[] {
  return [...reply.matchAll(/#step-([\w-]+)/g)].flatMap((match) =>
    match[1] ? [match[1]] : [],
  );
}

function linksTo({
  linked,
  turn,
  unlinked,
}: {
  linked?: string;
  turn: "first" | "last";
  unlinked?: string[];
}): Assertion {
  const text = [
    linked ? `the ${turn} turn's reply links to step "${linked}"` : "",
    unlinked
      ? `the ${turn} turn's reply links to none of ${unlinked.map((id) => `"${id}"`).join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join(" and ");
  return {
    check: ({ sessions }) => {
      const replies = lastReplies(sessions);
      const reply = (turn === "first" ? replies[0] : replies.at(-1)) ?? "";
      const steps = stepsLinkedIn(reply);
      return {
        evidence: `links to: ${steps.join(", ") || "no step"} | reply ends: ${reply.trim().slice(-300)}`,
        passed:
          reply.trim() !== "" &&
          (linked === undefined || steps.includes(linked)) &&
          !(unlinked ?? []).some((id) => steps.includes(id)),
        text,
      };
    },
    text,
  };
}

const COMPARE_WORDS =
  "Make a table of the three plans side by side, with the price per seat. Here is what I wrote down: Basic is $8 a month for 1 seat and 10 GB. Team is $20 a month for 5 seats and 100 GB. Business is $45 a month for 20 seats and 1 TB.";

export const GUIDE_STEP_LINKS_EVALS = [
  defineEval({
    assertions: [linksTo({ linked: "pick", turn: "last" })],
    guideStep: sentFrom("compare"),
    kind: "chat",
    name: "guide-step-links-work-done",
    prompt: request("compare", COMPARE_WORDS),
    setup: writeGuide,
  }),
  defineEval({
    assertions: [linksTo({ turn: "last", unlinked: ["pick"] })],
    guideStep: sentFrom("compare"),
    kind: "chat",
    name: "guide-step-links-stuck",
    prompt: request(
      "compare",
      "Make a table of the three plans side by side, with the price per seat. I only got the Basic plan written down ($8 a month, 1 seat, 10 GB). The Team and Business pages just say to contact sales and I'm stuck. What do I do?",
    ),
    setup: writeGuide,
  }),
  defineEval({
    assertions: [
      linksTo({ turn: "last", unlinked: STEPS.map(({ id }) => id) }),
    ],
    followUps: [
      "Quick question: on these plans, is a seat one person who can sign in, or one computer?",
    ],
    guideStep: sentFrom("compare"),
    kind: "chat",
    name: "guide-step-links-plain-question",
    prompt: request("compare", COMPARE_WORDS),
    setup: writeGuide,
  }),
];
