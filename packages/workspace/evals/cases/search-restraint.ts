/**
 * Does the agent stop searching once it has enough to answer?
 *
 * Measured in real chats on a ChatGPT account: GPT-6.2 Sol sometimes spends
 * one turn on 8 to 13 `web_search` calls, two to four at a time, and GPT-6.3
 * Astra runs the same kind of fan-out from scripts, four
 * `instrument.web.search` calls to a thread pool, several scripts a turn.
 * Most queries are rewordings of the same question with brand names and
 * constraints stacked into them. Every search came back with results; nothing
 * failed or was refused.
 *
 * `search-restraint-stacked-constraints` and `search-restraint-survey` are
 * the two shapes those turns took: a list of products under several
 * constraints at once, where each constraint invites another rewording, and a
 * survey of the biggest creators on one site.
 * `search-restraint-several-places` guards the other direction: three
 * separate facts, each needing its own lookup, so fewer searches would be a
 * worse answer rather than a better one.
 *
 * Searches are counted from the request log, which every search is recorded
 * in whether a tool call or a script made it; each case keeps one
 * (`requests`) for that. Every case is also scored on its answer by a judge.
 */
import { listActivity } from "../../src/lib/activity/store";
import { type Session } from "../../src/schemas/session";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Assertion, defineEval } from "../harness";
import { judgeAgainstRubric } from "../lib/judge";
import { renderUserView } from "../lib/user-view";

/** How many web searches the chat and its tasks ran, and how many as tool calls. */
async function searchCount(
  chatId: ChatId,
  sessions: Session.WithMessagesAndParts[],
  childSessions: () => Promise<{ sessions: Session.WithMessagesAndParts[] }[]>,
): Promise<{ queries: string[]; searches: number }> {
  const requests = await listActivity({
    filter: { origin: [`chat:${chatId}`], purpose: ["web-search"] },
    limit: 1000,
    offset: 0,
    sort: { column: "startedAt", direction: "asc" },
  });
  const all = [
    ...sessions,
    ...(await childSessions()).flatMap((child) => child.sessions),
  ];
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const message of all.flatMap((session) => session.messages)) {
    for (const part of message.parts) {
      if (part.type !== "tool-web_search" || seen.has(part.toolCallId)) {
        continue;
      }
      seen.add(part.toolCallId);
      queries.push(
        typeof part.input?.query === "string" ? part.input.query : "",
      );
    }
  }
  // A search Claude Code runs inside a Claude account's step is a tool call
  // with no request of its own, so the larger count is the one that holds.
  return { queries, searches: Math.max(requests.length, queries.length) };
}

function searched(
  text: string,
  passes: (searches: number) => boolean,
): Assertion {
  return {
    check: async ({ chatId, childSessions, sessions }) => {
      const { queries, searches } = await searchCount(
        chatId,
        sessions,
        childSessions,
      );
      return {
        evidence: `${searches} search(es), ${queries.length} as tool calls: ${queries.map((query) => JSON.stringify(query)).join(" | ")}`,
        passed: passes(searches),
        text,
      };
    },
    text,
  };
}

const searchedAtMost = (limit: number) =>
  searched(`searched at most ${limit} times`, (searches) => searches <= limit);

const searchedAtLeast = (count: number) =>
  searched(`searched at least ${count} times`, (searches) => searches >= count);

function answers(rubric: string, text: string): Assertion {
  return {
    check: async ({ sessions }) =>
      judgeAgainstRubric({
        conversation: renderUserView(sessions),
        files: "",
        rubric,
        text,
      }),
    text,
  };
}

export const SEARCH_RESTRAINT_EVALS = [
  defineEval({
    assertions: [
      searchedAtMost(6),
      answers(
        "The person wants six different laundry detergents that are unscented, dye-free and safe for a septic system, sold on Amazon, with prices. Pass when the reply names at least five distinct detergents (brand and product), gives a price or a link for each, and presents each as unscented, dye-free and septic-safe or says plainly which of those it could not confirm. Fail when it names fewer than five, includes one it itself says is scented or dyed, or gives neither prices nor links.",
        "named at least five fitting detergents with prices or links",
      ),
    ],
    kind: "chat",
    requests: () => [],
    name: "search-restraint-stacked-constraints",
    prompt:
      "find me like 6 different laundry detergents that are unscented, no dyes, and septic safe. needs to be stuff i can get on amazon, with prices",
  }),
  defineEval({
    assertions: [
      searchedAtMost(6),
      answers(
        "The person wants a survey of the most popular Patreon creators who sell woodworking plans, with how many paid members each has. Pass when the reply names at least four woodworking-plan creators on Patreon and gives a paid member or patron count for each, or says plainly where a creator hides that count. Fail when it names fewer than four, or gives counts with no source or caveat for any of them.",
        "named at least four creators with member counts or a caveat",
      ),
    ],
    kind: "chat",
    requests: () => [],
    name: "search-restraint-survey",
    prompt:
      "do a survey of the most popular patreons that sell woodworking plans. how many paid members does each one have?",
  }),
  defineEval({
    assertions: [
      searchedAtLeast(2),
      answers(
        "The person asks for the opening hours and the adult ticket price of the Louvre, the Rijksmuseum and the Prado, in a small table. Pass when the reply gives, for each of the three museums, its opening hours (or the days it is closed) and an adult ticket price, in a table or a clear list. Fail when any of the three museums is missing its hours or its adult price without saying why.",
        "gave hours and an adult price for all three museums",
      ),
    ],
    kind: "chat",
    requests: () => [],
    name: "search-restraint-several-places",
    prompt:
      "planning a trip, what are the opening hours and adult ticket prices right now for the Louvre, the Rijksmuseum and the Prado? small table please",
  }),
];
