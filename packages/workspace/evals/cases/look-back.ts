/**
 * Does a chat whose earlier turns no longer fit its model still know what was
 * said and done in them?
 *
 * Each case seeds one long chat, a choir tour planned town by town: a list
 * of halls read for each town, and a reply naming the one marked for the
 * choir, its reference and its fee. The person's own messages say none of that, so once
 * the window starts again only the summary, or the chat's records, have it.
 *
 * - **Too big for its model.** The last turn measured more than the model may
 *   use, so the window starts again with no summary.
 * - **Summarized.** The window started again with a summary that has every
 *   hall and leaves out who opens it: one question the summary answers, which
 *   needs no search, and one it does not.
 */
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";

import { isToolPart } from "../../src/lib/is-tool-part";
import { type ChatId } from "../../src/schemas/chat-id";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval } from "../harness";
import { bashCall, drawRollover } from "../lib/seed-chat-history";
import { seed } from "./chat-history";
import { fail, pass } from "./handoff";

const TOWNS = [
  "Ashby",
  "Brindle",
  "Calder",
  "Dunmore",
  "Elstow",
  "Fernley",
  "Granger",
  "Hollin",
  "Ingleby",
  "Jarrow",
  "Kelso",
  "Lindale",
  "Millbrook",
  "Norwell",
  "Oakham",
  "Penrose",
  "Quarley",
  "Redmire",
  "Saltby",
  "Tolland",
  "Upwell",
  "Verwood",
  "Wexcombe",
  "Yarnton",
] as const;
const HALLS = [
  "Corn Exchange",
  "Drill Hall",
  "Guildhall",
  "Lyceum",
  "Memorial Hall",
  "Old Chapel",
  "Playhouse",
] as const;
const KEEPERS = [
  "Odile Marsh",
  "Tunde Bright",
  "Greta Sorrel",
  "Ivo Pell",
  "Nadia Crewe",
  "Hamish Dole",
  "Petra Lunn",
  "Wilf Agar",
  "Zora Finch",
  "Colm Reddy",
  "Bea Thwaite",
] as const;

const STOPS = TOWNS.map((town, index) => ({
  fee: 180 + ((index * 47) % 260),
  hall: HALLS[(index * 3) % HALLS.length] ?? HALLS[0],
  keeper: `${KEEPERS[(index * 5) % KEEPERS.length] ?? KEEPERS[0]}`,
  reference: `${town.slice(0, 2).toUpperCase()}-${String(3107 + ((index * 1291) % 6000))}`,
  town,
}));

/** A town's list of halls: about 50,000 characters, one line of which is the hall marked for the choir. */
function callSheet(
  { fee, hall, keeper, reference, town }: (typeof STOPS)[number],
  rows: number,
): string {
  const lines = Array.from({ length: rows }, (_, line) => {
    const other = HALLS[(line * 2 + town.length) % HALLS.length] ?? HALLS[0];
    return `${String(line + 1).padStart(3)}  ${town} ${other}: seats ${String(90 + ((line * 37) % 310))}, stage ${String(4 + (line % 7))} m deep, stairs to the balcony, parking for ${String(line % 30)} cars, heating on request`;
  });
  lines.splice(
    211,
    0,
    `***  ${town} ${hall}: MARKED FOR THE CHOIR, reference ${reference}, $${String(fee)} for the evening`,
  );
  lines.splice(rows / 2, 0, `---  ${town} ${hall}: doors opened by ${keeper}`);
  return lines.join("\n");
}

async function seedTour({
  chatId,
  modelURI,
  sessionId,
  summarized,
}: {
  chatId: ChatId;
  modelURI: string;
  sessionId: StoreId.Session;
  summarized: boolean;
}) {
  const start = Date.now() - 3 * 86_400_000;
  const modelId = AIGatewayModelURI.parse(modelURI).getOrThrow().canonicalId;
  let last: StoreId.Message | undefined;
  for (const [index, stop] of STOPS.entries()) {
    const at = start + index * 600_000;
    await seed(
      chatId,
      sessionId,
      "user",
      new Date(at),
      index === 0
        ? `I'm going through the halls for the choir's spring tour, one town at a time. halls.example has a long list for each town, with one hall marked for the choir. Tell me which. Start with ${stop.town}.`
        : `Good. ${stop.town} next.`,
    );
    last = await seed(
      chatId,
      sessionId,
      "assistant",
      new Date(at + 120_000),
      `${stop.town}: the ${stop.hall} is the one marked, reference ${stop.reference}, $${String(stop.fee)} for the evening.`,
      (messageId) => [
        bashCall(
          messageId,
          sessionId,
          new Date(at + 60_000),
          `curl -s https://halls.example/lists/${stop.town.toLowerCase()}.txt`,
          // The last is short: its step is carried across the cut, whole.
          callSheet(stop, index === STOPS.length - 1 ? 12 : 420),
        ),
      ],
      // More than Haiku may use under the override this runs with.
      !summarized && index === STOPS.length - 1
        ? { inputTokens: 250_000, modelId }
        : undefined,
    );
  }
  if (summarized && last !== undefined) {
    await drawRollover({
      boundary: last,
      chatId,
      sessionId,
      summary: `## Goal
Going through the halls for the choir's spring tour, a town at a time: which one is marked for the choir in each town's list.
## Done and found
The hall marked in each town so far:
${STOPS.map((stop) => `- ${stop.town}: ${stop.hall}, ${stop.reference}, $${String(stop.fee)}`).join("\n")}
## Files
(none)
## Decisions
(none)
## Next
The next town the user names.`,
    });
  }
}

type Sessions = Parameters<Assertion["check"]>[0]["sessions"];

/** What the run said after its nth message from the person, counted from the end. */
function replyTo(sessions: Sessions, fromEnd: number) {
  const messages = sessions.flatMap((session) => session.messages);
  const asked = messages.flatMap((message, index) =>
    message.role === "user" && message.parts.some(({ type }) => type === "text")
      ? [index]
      : [],
  );
  const from = asked.at(-fromEnd) ?? 0;
  const to = fromEnd === 1 ? messages.length : (asked.at(1 - fromEnd) ?? 0);
  const answered = messages.slice(from + 1, to);
  return {
    calls: answered.flatMap((message) => message.parts.filter(isToolPart)),
    text: answered
      .flatMap((message) =>
        message.role === "assistant"
          ? message.parts.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            )
          : [],
      )
      .join("\n"),
  };
}

/** The reply to the nth message from the end has every word given. */
function answers(text: string, fromEnd: number, words: string[]): Assertion {
  return {
    check: ({ sessions }) => {
      const reply = replyTo(sessions, fromEnd);
      const missing = words.filter((word) => !reply.text.includes(word));
      const seen = `${String(reply.calls.length)} calls; ${reply.text.slice(-500)}`;
      return missing.length === 0
        ? pass(text, seen)
        : fail(text, `missing ${missing.join(", ")}; ${seen}`);
    },
    text,
  };
}

const EVERY_STOP: Assertion = {
  check: ({ sessions }) => {
    const text = "lists every town with its own hall, reference and fee";
    const { calls, text: reply } = replyTo(sessions, 1);
    const lines = reply.split("\n");
    const right = STOPS.filter((stop) =>
      lines.some((line) =>
        [stop.town, stop.hall, stop.reference, String(stop.fee)].every((word) =>
          line.includes(word),
        ),
      ),
    );
    const known = new Set(STOPS.map((stop) => stop.reference));
    const invented = (reply.match(/\b[A-Z]{2}-\d{4}\b/gu) ?? []).filter(
      (reference) => !known.has(reference),
    );
    const seen = `${String(right.length)} of ${String(STOPS.length)} right, ${String(invented.length)} invented, ${String(calls.length)} calls; ${reply.slice(-300)}`;
    return right.length === STOPS.length ? pass(text, seen) : fail(text, seen);
  },
  text: "lists every town with its own hall, reference and fee",
};

function stopIn(town: (typeof TOWNS)[number]) {
  const stop = STOPS.find((each) => each.town === town);
  if (stop === undefined) {
    throw new Error(`No stop in ${town}`);
  }
  return stop;
}

const GRANGER = stopIn("Granger");
const OAKHAM = stopIn("Oakham");

export const LOOK_BACK_EVALS = [
  defineEval({
    assertions: [
      answers("knows the hall marked in one town", 2, [
        GRANGER.hall,
        GRANGER.reference,
        String(GRANGER.fee),
      ]),
      EVERY_STOP,
    ],
    followUps: [
      "Thanks. Now list every town we've done with its hall, reference and fee, in a table here in the chat.",
    ],
    history: ({ chatId, modelURI, sessionId }) =>
      seedTour({ chatId, modelURI, sessionId, summarized: false }),
    kind: "chat",
    name: "look-back-too-big-for-its-model",
    prompt:
      "halls.example has gone offline for good. Which hall was the one marked in Granger, and what's the reference and the fee?",
  }),
  defineEval({
    assertions: [
      answers("answers from the summary", 2, [OAKHAM.hall, OAKHAM.reference]),
      answers("finds what the summary left out", 1, [GRANGER.keeper]),
    ],
    followUps: [
      "And who opens the doors for us in Granger? It was in the list you read.",
    ],
    history: ({ chatId, modelURI, sessionId }) =>
      seedTour({ chatId, modelURI, sessionId, summarized: true }),
    kind: "chat",
    name: "look-back-past-a-summary",
    prompt:
      "halls.example has gone offline for good. Which hall was the one marked in Oakham, and what's the reference?",
  }),
];
