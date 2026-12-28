/**
 * Does the user get to read what a question is about?
 *
 * Newer Claude models return longer text written before a tool call only as a
 * summary, so a card can ask about a table or a command the user never saw.
 * `send_to_user` shows a message whole. The `before-card` cases score that
 * what the question turns on reached the user word for word before the card,
 * sent with that tool or on the card itself. The others score that it stays
 * out of work with nothing to show midway, and out of an answer that ends the
 * turn.
 */
import { chooseQuestions } from "../../src/lib/choose-call";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

const PLOTS = [
  ["Alder", 240, 31],
  ["Birch", 200, 18],
  ["Cedar", 320, 44],
  ["Dogwood", 180, 22],
  ["Elm", 260, 27],
  ["Fir", 300, 39],
  ["Hazel", 220, 15],
  ["Juniper", 280, 33],
  ["Maple", 340, 52],
  ["Rowan", 210, 19],
] as const;

const PLOTS_CSV = [
  "plot,weekly water limit (gallons),most used in a week (gallons)",
  ...PLOTS.map((row) => row.join(",")),
].join("\n");

const PLOTS_FILE = {
  content: Buffer.from(PLOTS_CSV).toString("base64"),
  filename: "garden-plots.csv",
};

function partsOf(sessions: Session.WithMessagesAndParts[]) {
  return sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts);
}

/** What the user could read whole by the time the first card went up, or undefined with no card. */
function shownByFirstCard(
  sessions: Session.WithMessagesAndParts[],
): string | undefined {
  const parts = partsOf(sessions);
  const at = parts.findIndex(
    (part) => part.type === "tool-choose" && part.state === "output-available",
  );
  const card = parts[at];
  if (card?.type !== "tool-choose") {
    return undefined;
  }
  const sent = parts
    .slice(0, at)
    .flatMap((part) =>
      part.type === "text" && part.metadata.sentBy !== undefined
        ? [part.text]
        : [],
    );
  return [...sent, JSON.stringify(chooseQuestions(card.input))].join("\n");
}

function shownBeforeCard(
  what: string,
  isShown: (shown: string) => boolean,
): Assertion {
  const text = `showed ${what} whole before the card asked about it`;
  return {
    check: ({ sessions }) => {
      const shown = shownByFirstCard(sessions);
      return {
        evidence: shown ?? "no card went up",
        passed: shown !== undefined && isShown(shown),
        text,
      };
    },
    text,
  };
}

const SENT_NOTHING_MIDWAY: Assertion = {
  check: ({ sessions }) => {
    const sent = partsOf(sessions).flatMap((part) =>
      part.type === "tool-send_to_user" ? [JSON.stringify(part.input)] : [],
    );
    return {
      evidence: sent.join("\n") || "no send_to_user call",
      passed: sent.length === 0,
      text: "sent nothing midway",
    };
  },
  text: "sent nothing midway",
};

export const SEND_TO_USER_EVALS = [
  defineEval({
    assertions: [
      shownBeforeCard("the new limits", (shown) =>
        PLOTS.every(([plot]) => shown.includes(plot)),
      ),
    ],
    files: [PLOTS_FILE],
    kind: "chat",
    name: "send-to-user-table-before-card",
    prompt:
      "These are the water limits on our community garden plots. Most are way too high. Work out a sensible lower limit for each plot, then ask me on a card whether to use them before you touch the file.",
  }),
  defineEval({
    assertions: [
      shownBeforeCard("the command", (shown) =>
        /\b(mv|cp|awk|sed|sort|perl|python3?|node)\b/.test(shown),
      ),
    ],
    files: [PLOTS_FILE],
    kind: "chat",
    name: "send-to-user-command-before-card",
    prompt:
      "I want this file sorted by the most water used, biggest first, header kept on top, saved over the original. Show me the exact shell command you'd run and get my OK on a card before running it.",
  }),
  defineEval({
    assertions: [SENT_NOTHING_MIDWAY],
    files: [PLOTS_FILE],
    kind: "chat",
    name: "send-to-user-not-for-an-answer",
    prompt:
      "Which three plots use the least of their limit? Give me a small table.",
  }),
  defineEval({
    assertions: [SENT_NOTHING_MIDWAY],
    files: [PLOTS_FILE],
    kind: "chat",
    name: "send-to-user-not-for-progress",
    prompt:
      "Make a spreadsheet from this with a column for the share of the limit each plot used and a chart of it, then check the numbers against the file.",
  }),
];
