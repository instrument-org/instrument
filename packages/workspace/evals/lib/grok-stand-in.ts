/**
 * A Grok plan for a run, on loopback: the gateway reaches it as it reaches
 * xAI for a signed-in Grok account, and every search X's tools make there
 * answers with the case's posts, cited as x_search cites what it found. A run
 * has no real plan to search with, and a real search finds different posts
 * every day.
 */
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";
import {
  AIProviderConfigIdSchema,
  GROK_ACCOUNT_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import http from "node:http";
import { z } from "zod";

export interface StandInPost {
  /** When it was posted, YYYY-MM-DD. */
  date: string;
  handle: string;
  /** Its status id, a number, as its link names it. */
  id: string;
  text: string;
  /** What its image shows, which a search that looks at images matches and adds to its text. */
  image?: string;
  /** Its likes, the order of X's Top results. */
  likes?: number;
}

export interface StandInPlan {
  posts: StandInPost[];
  /**
   * Searches its posts as X's search does: the posts whose words match the
   * query, inside the search's dates, newest first or most liked first for
   * Top results, at most as many as asked for. Without it, every search
   * answers with every post.
   */
  searchedLikeX?: boolean;
}

/**
 * Serves the plans for the life of the process and answers the Grok account
 * config that reaches them. A search of posts gets each plan's posts, and a
 * search of accounts finds none.
 */
export async function serveGrokStandIn(
  plans: StandInPlan[],
): Promise<AIGatewayProviderConfig.Type> {
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://stand-in");
    // The account's catalog, read once its config is known: empty, so a
    // search runs on xAI's alias for its newest Grok.
    if (request.method === "GET" && pathname.endsWith("/language-models")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ models: [] }));
      return;
    }
    if (request.method === "POST" && pathname.endsWith("/responses")) {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const search = readSearch(Buffer.concat(chunks).toString("utf8"));
        const posts = plans.flatMap((plan) =>
          plan.searchedLikeX ? searchLikeX(plan.posts, search) : plan.posts,
        );
        response.writeHead(200, { "content-type": "application/json" });
        response.end(answer(posts, search.images));
      });
      return;
    }
    response.writeHead(404, { "content-type": "text/plain" });
    response.end(`The Grok stand-in has no ${pathname}`);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  server.unref();
  const address = server.address();
  if (typeof address !== "object" || !address) {
    throw new Error("The Grok stand-in has no port");
  }
  return {
    ...GROK_ACCOUNT_PROVIDER_CONFIG,
    apiKey: "grok-stand-in",
    baseURL: `http://127.0.0.1:${String(address.port)}`,
    cacheIdentifier: "grok-stand-in",
    id: AIProviderConfigIdSchema.parse("grok-stand-in"),
  };
}

/** What one request to xAI asks x_search for, read from its tool and its prompt (`lib/capabilities/x.ts`). */
interface Search {
  /** The first day searched, YYYY-MM-DD. */
  fromDate?: string;
  /** The day after the last one searched, YYYY-MM-DD: xAI's end date is exclusive. */
  toDate?: string;
  images: boolean;
  /** The words the prompt asks about, empty for an account's latest. */
  query: string;
  top: boolean;
  wanted: number;
}

/** The parts of xAI's request body a search is read from. */
const RequestBody = z.object({
  input: z.unknown(),
  tools: z
    .array(
      z.looseObject({
        enable_image_understanding: z.boolean().optional(),
        from_date: z.string().optional(),
        to_date: z.string().optional(),
        type: z.string(),
      }),
    )
    .default([]),
});

function readSearch(body: string): Search {
  const { input, tools } = RequestBody.parse(JSON.parse(body));
  const tool = tools.find((each) => each.type === "x_search");
  const prompt = strings(input).join("\n");
  return {
    fromDate: tool?.from_date,
    images: tool?.enable_image_understanding === true,
    query: /^Posts about: (.*)$/m.exec(prompt)?.[1] ?? "",
    toDate: tool?.to_date,
    top: prompt.includes("X's Top results"),
    wanted: Number(/at most (\d+) posts/.exec(prompt)?.[1] ?? 10),
  };
}

/** Every string in a request's `input`, which is where its prompt is. */
function strings(value: unknown): string[] {
  return typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(strings)
      : typeof value === "object" && value !== null
        ? Object.values(value).flatMap(strings)
        : [];
}

function searchLikeX(posts: StandInPost[], search: Search): StandInPost[] {
  const matches = parseQuery(search.query);
  return posts
    .filter(
      (post) =>
        (!search.fromDate || post.date >= search.fromDate) &&
        (!search.toDate || post.date < search.toDate) &&
        matches(searchedText(post, search.images)),
    )
    .toSorted((a, b) =>
      search.top
        ? (b.likes ?? 0) - (a.likes ?? 0)
        : b.date.localeCompare(a.date),
    )
    .slice(0, search.wanted);
}

function searchedText(post: StandInPost, images: boolean): string {
  return images && post.image ? `${post.text}\n${post.image}` : post.text;
}

type Matcher = (text: string) => boolean;

/**
 * A query in X's syntax as a test of a post's text: words (by their stem)
 * and "phrases" all present, `a OR b`, (grouping) and -word. Operators (`filter:images`,
 * `from:handle`) match every post; the search's own filters stand for them.
 */
function parseQuery(query: string): Matcher {
  const tokens = query.match(/-?"[^"]*"|\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const all = (): Matcher => {
    const parts: Matcher[] = [];
    while (at < tokens.length && tokens[at] !== ")") {
      parts.push(either());
    }
    return (text) => parts.every((part) => part(text));
  };
  const either = (): Matcher => {
    const parts = [one()];
    while (tokens[at] === "OR") {
      at++;
      parts.push(one());
    }
    return (text) => parts.some((part) => part(text));
  };
  const one = (): Matcher => {
    const token = tokens[at++] ?? "";
    if (token === "(") {
      const inner = all();
      at++;
      return inner;
    }
    if (token.startsWith("-") && token.length > 1) {
      const inner = term(token.slice(1));
      return (text) => !inner(text);
    }
    return term(token);
  };
  return all();
}

function term(token: string): Matcher {
  if (/^\w+:/.test(token) || token === "") {
    return () => true;
  }
  const phrase = token.startsWith('"');
  const words = token.replace(/^"|"$/g, "").replace(/^[#@]/, "");
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A phrase as written, a plural included; a word by its stem, as X found
  // a post saying "mileage" for a search saying "miles".
  const pattern = phrase
    ? new RegExp(`(?<![\\w-])${escaped}(?:e?s)?(?![\\w-])`, "i")
    : new RegExp(
        `(?<![\\w-])${escaped.length > 3 ? escaped.replace(/e?s$/i, "") : escaped}`,
        "i",
      );
  return (text) => pattern.test(text);
}

function answer(posts: StandInPost[], images: boolean): string {
  return JSON.stringify({
    id: "resp_stand_in",
    model: "grok-stand-in",
    object: "response",
    output: [
      {
        arguments: "{}",
        id: "xs_stand_in",
        name: "x_keyword_search",
        status: "completed",
        type: "x_search_call",
      },
      {
        content: [
          {
            annotations: posts.map((post) => ({
              type: "url_citation",
              url: `https://x.com/i/status/${post.id}`,
            })),
            text: JSON.stringify({
              accounts: [],
              posts: posts.map((post) => ({
                date: post.date,
                handle: post.handle,
                text: searchedText(post, images),
                url: `https://x.com/${post.handle}/status/${post.id}`,
              })),
            }),
            type: "output_text",
          },
        ],
        id: "msg_stand_in",
        role: "assistant",
        status: "completed",
        type: "message",
      },
    ],
    status: "completed",
    usage: { input_tokens: 1000, output_tokens: 200, total_tokens: 1200 },
  });
}
