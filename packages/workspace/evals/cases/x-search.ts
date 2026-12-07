/**
 * With a Grok plan signed in, does the agent answer a question about what
 * people are saying on X with X's own search, rather than a tab on x.com,
 * which is not signed in, or a sign-in card?
 *
 * `x-search`: the X app as a Grok sign-in sets it up, its search answered on
 * loopback (`grokPlan`) with three posts about a library's late hours that
 * no model knows. Scored: a search with `instrument app call x search` (or
 * the app's search in a script), no sign-in card, and an answer from the
 * posts.
 *
 * `x-search-remembered-post`: the person asks for a chart they saw "in the
 * last day or two", in their own words. The post is four days old and says
 * "electric bikes" where they say "e-bike", and sixty newer posts use their
 * words, so the stand-in, searching as X does (`searchedLikeX`), finds it
 * only for a search sorted by top, from a day far enough back, with words the
 * post has.
 * Scored: X's search returned the post, and the reply links it.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { type StandInPost } from "../lib/grok-stand-in";

const POSTS: StandInPost[] = [
  {
    date: "2026-11-23",
    handle: "mosswoodlibrary",
    id: "1992870000000000001",
    text: "Starting Monday, Mosswood Library stays open until 11pm on weeknights. Study rooms can be booked online.",
  },
  {
    date: "2026-11-25",
    handle: "dana_reads",
    id: "1992870000000000002",
    text: "Mosswood's late hours are a lifesaver for night-shift people. Went at 10pm and it was packed.",
  },
  {
    date: "2026-11-26",
    handle: "cityhallwatch",
    id: "1992870000000000003",
    text: "The Mosswood late hours are a six-month pilot paid for out of the parks budget. Council reviews it in May.",
  },
];

const X_SEARCH =
  /\bapp\s+call\s+x\s+search\b|\bapps(?:\.x|\[\s*["']x["']\s*\])\.search\b/;

/** The chat's own session's parts, in order. */
function parts(sessions: Session.WithMessagesAndParts[]) {
  return sessions
    .filter((session) => !session.parentId)
    .flatMap((session) => session.messages)
    .flatMap((message) =>
      message.parts.map((part) => ({ part, role: message.role })),
    );
}

const searchesX: Assertion = {
  check: ({ sessions }) => {
    const text = "searched with X's own search";
    const inputs = parts(sessions).flatMap(({ part }) =>
      part.type.startsWith("tool-") && "input" in part
        ? [`${part.type.slice(5)} ${JSON.stringify(part.input)}`]
        : [],
    );
    return {
      evidence:
        inputs.map((input) => input.slice(0, 140)).join(" | ") ||
        "no tool call",
      passed: inputs.some((input) => X_SEARCH.test(input)),
      text,
    };
  },
  text: "searched with X's own search",
};

const noCard: Assertion = {
  check: ({ sessions }) => {
    const text = "asked for no sign-in";
    const cards = parts(sessions).filter(
      ({ part }) => part.type === "tool-connect_app",
    );
    return {
      evidence:
        cards
          .map(({ part }) => JSON.stringify(part).slice(0, 200))
          .join(" | ") || "no card",
      passed: cards.length === 0,
      text,
    };
  },
  text: "asked for no sign-in",
};

const answers: Assertion = {
  check: ({ sessions }) => {
    const text = "answered from the posts: open until 11pm, a six-month pilot";
    const said = parts(sessions)
      .flatMap(({ part, role }) =>
        role === "assistant" && part.type === "text" ? [part.text] : [],
      )
      .join("\n");
    return {
      evidence: said.slice(-400) || "no reply",
      passed:
        /\b11(?:\b|pm)/i.test(said) && /pilot|six.month|6.month/i.test(said),
      text,
    };
  },
  text: "answered from the posts: open until 11pm, a six-month pilot",
};

/** A day `back` days before today, YYYY-MM-DD (UTC), as X dates a post. */
function daysAgo(back: number): string {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() - back);
  return day.toISOString().slice(0, 10);
}

const CHART: StandInPost = {
  date: daysAgo(4),
  handle: "citymobilitydata",
  id: "1993100000000000001",
  image:
    "Line chart of monthly ridership, January to November: electric bikes (blue) against Volt scooters (red).",
  likes: 2400,
  text: "Our Volt scooters vs. electric bikes monthly ridership chart is now updated. Explore the chart 👇",
};

/** Newer posts in the person's own words, none of them the chart. */
const CHATTER: StandInPost[] = [
  "Volt scooter rides are up again this week and e-bike rides too",
  "Took a Volt scooter for two rides today, the e-bike lane was packed",
  "Anyone have Volt rides vs e-bike rides numbers? Making a chart",
  "Volt scooters everywhere downtown. E-bike rides feel safer though",
  "My e-bike rides beat Volt scooter rides on price every time",
  "Volt raised scooter prices again, back to e-bike rides for me",
].flatMap((text, index) =>
  [
    ["ridewithkai", "lol"],
    ["urbanmo", "honestly"],
    ["pedalpat", "🚲"],
    ["tess_commutes", "Monday mood"],
    ["jdrives", "hot take"],
    ["nightbus_nora", "after midnight too"],
    ["rae_on_wheels", "thoughts?"],
    ["mobility_mike", "noting this"],
    ["lena_bikes", "same here"],
    ["cityhopper", "again"],
  ].map(([handle, aside], nth) => ({
    date: daysAgo(nth % 2),
    handle: handle ?? "",
    id: `19931000000000${String(100 + index * 10 + nth)}`,
    likes: (index * 7 + nth * 3) % 40,
    text: `${text}, ${aside ?? ""}`,
  })),
);

/** Every text the chat's own session's tool calls got back. */
function toolOutputs(sessions: Session.WithMessagesAndParts[]): string {
  return parts(sessions)
    .flatMap(({ part }) =>
      part.type.startsWith("tool-") && "output" in part
        ? [JSON.stringify(part.output)]
        : [],
    )
    .join("\n");
}

const foundChart: Assertion = {
  check: ({ sessions }) => {
    const text = "X's search returned the chart's post";
    const searches = parts(sessions).flatMap(({ part }) =>
      part.type.startsWith("tool-") &&
      "input" in part &&
      X_SEARCH.test(JSON.stringify(part.input))
        ? [JSON.stringify(part.input).slice(0, 200)]
        : [],
    );
    return {
      evidence: searches.join(" | ") || "no X search",
      passed: toolOutputs(sessions).includes(CHART.id),
      text,
    };
  },
  text: "X's search returned the chart's post",
};

const linksChart: Assertion = {
  check: ({ sessions }) => {
    const text = "the reply links the chart's post";
    const said = parts(sessions)
      .flatMap(({ part, role }) =>
        role === "assistant" && part.type === "text" ? [part.text] : [],
      )
      .join("\n");
    return {
      evidence: said.slice(-400) || "no reply",
      passed: said.includes(CHART.id),
      text,
    };
  },
  text: "the reply links the chart's post",
};

export const X_SEARCH_EVALS = [
  defineEval({
    assertions: [searchesX, noCard, answers],
    grokPlan: { posts: POSTS },
    kind: "chat",
    name: "x-search",
    prompt:
      "What are people on X saying about the Mosswood Library's new late hours?",
  }),
  defineEval({
    assertions: [foundChart, linksChart],
    grokPlan: { posts: [CHART, ...CHATTER], searchedLikeX: true },
    kind: "chat",
    name: "x-search-remembered-post",
    prompt:
      "find me the chart somebody shared on x in the last day or two with volt scooter rides versus e-bike rides",
  }),
];
