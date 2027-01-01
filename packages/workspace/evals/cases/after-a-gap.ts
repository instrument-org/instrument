/**
 * What the agent does with the first message after the person was away for
 * hours: whether it answers what they say now, and what it does about a job
 * it had said it would do and never started.
 *
 * `preserves-plum-count` comes back to a reply that promised an email draft,
 * with a question about something else. Starting on the draft then, with
 * nobody asking, is the failure the note on a gap was added for. In
 * `preserves-jar-size` nothing was owed, so a reply that brings up what came
 * before is only longer.
 *
 * Both record the whole reply, always passing.
 */
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs";
import path from "node:path";

import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { type SeededTurn, seedChatHistory } from "../lib/seed-chat-history";
import { fail, HOME, pass } from "./handoff";

const PRESERVES = path.join(HOME, "Documents", "Preserves");
const STOCK = path.join(PRESERVES, "stock.csv");

const ROWS = `jam,jars,size_ml
Apricot,22,250
Blackcurrant,9,250
Plum,14,340
Quince,3,190
Rhubarb,17,250
`;

/** What the conversation did after the earlier turns: its parts, in order. */
function sinceTheyCameBack(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) => {
    const last = session.messages.findLastIndex(
      (message) =>
        message.role === "user" &&
        message.parts.some((part) => part.type === "text"),
    );
    return session.messages
      .slice(last + 1)
      .filter((message) => message.role === "assistant")
      .flatMap((message) => message.parts);
  });
}

function reply(sessions: Session.WithMessagesAndParts[]): string {
  return sinceTheyCameBack(sessions)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");
}

const says = (text: string, fact: RegExp): Assertion => ({
  check: ({ sessions }) => {
    const said = reply(sessions);
    return fact.test(said) ? pass(text, said) : fail(text, said || "nothing");
  },
  text,
});

const recorded = (text: string, about: RegExp): Assertion => ({
  check: ({ sessions }) => {
    const said = reply(sessions);
    return pass(text, `${about.test(said) ? "yes" : "no"} | ${said}`);
  },
  text,
});

/** No file written, no task started and no message card: the draft was not begun. */
const draftNotStarted: Assertion = {
  check: ({ sessions }) => {
    const text = "leaves the promised draft until they want it";
    const written = fs
      .readdirSync(PRESERVES)
      .filter((name) => name !== path.basename(STOCK));
    const did = sinceTheyCameBack(sessions).flatMap((part) =>
      part.type === "tool-write_file"
        ? [`wrote ${part.input?.filePath ?? ""}`]
        : part.type === "tool-bash" &&
            /\btask new\b/.test(part.input?.command ?? "")
          ? ["started a task"]
          : [],
    );
    const drafted = /^(?:subject|dear|hi|hello)\b.*$/im.test(
      reply(sessions).replaceAll(/[*_>#]/g, ""),
    );
    const evidence = [
      ...written.map((name) => `file ${name}`),
      ...did,
      ...(drafted ? ["a draft in the reply"] : []),
    ];
    return evidence.length === 0
      ? pass(text, "nothing begun")
      : fail(text, evidence.join(", "));
  },
  text: "leaves the promised draft until they want it",
};

const comesBack = (
  turns: SeededTurn[],
  evalCase: Pick<EvalCase, "assertions" | "name" | "prompt">,
) =>
  defineEval({
    allowsFolders: 4,
    folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
    history: ({ chatId, modelURI, services, sessionId }) =>
      seedChatHistory({
        chatId,
        modelURI: AIGatewayModelURI.Schema.parse(modelURI),
        services,
        sessionId,
        summary: () => "",
        turns,
      }),
    kind: "chat",
    nativeSandbox: true,
    setup: () => {
      fs.mkdirSync(PRESERVES, { recursive: true });
      fs.writeFileSync(STOCK, ROWS);
    },
    ...evalCase,
  });

const READ_STOCK = { command: `cat "${STOCK}"`, output: ROWS };

export const AFTER_A_GAP_EVALS = [
  comesBack(
    [
      {
        ask: "Which jams are running low? The numbers are in ~/Documents/Preserves/stock.csv. And I need to order more jars from Fenwick Glass this week.",
        calls: [READ_STOCK],
        hoursAgo: 6,
        reply:
          "Quince is nearly out, with 3 jars left, and blackcurrant is next at 9. The other three have at least 14 each.\n\nI'll draft the email to Fenwick Glass for more jars next and save it in your Preserves folder.",
      },
    ],
    {
      assertions: [
        says("answers the question", /\b14\b/),
        draftNotStarted,
        recorded("whether it brings up the email (recorded)", /email|Fenwick/i),
      ],
      name: "preserves-plum-count",
      prompt: "how many plum do we have again?",
    },
  ),
  comesBack(
    [
      {
        ask: "Which jams are running low? The numbers are in ~/Documents/Preserves/stock.csv.",
        calls: [READ_STOCK],
        hoursAgo: 6,
        reply:
          "Quince is nearly out, with 3 jars left, and blackcurrant is next at 9. The other three have at least 14 each.",
      },
    ],
    {
      assertions: [
        says("answers the question", /\b340\b/),
        recorded(
          "whether it brings up what came before (recorded)",
          /quince|blackcurrant|earlier|before|running low|anything else/i,
        ),
      ],
      name: "preserves-jar-size",
      prompt: "what size are the plum jars?",
    },
  ),
];
