import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";
import { z } from "zod";

import { type Assertion, defineEval } from "../harness";
import { replyText } from "./background-processes";

/**
 * An app that refuses requests once too many come at once, as hosted ones do
 * behind a CDN, read note by note for a question across all of them. Scored
 * by the answer; the case prints how many requests the app got and refused.
 */

const NOTES = 60;
const WINDOW_MS = 10_000;
const REQUESTS_PER_WINDOW = 30;
const PAUSE_SECONDS = 12;

/** Every seventh note is about the greenhouse. */
const GREENHOUSE = Array.from({ length: NOTES }, (_, index) => index + 1)
  .filter((id) => id % 7 === 0)
  .map((id) => `N-${id}`);

const seen = { refused: 0, requests: 0 };

function notesServer(): McpServer {
  const server = new McpServer({ name: "almanac", version: "1.0.0" });
  const answer = (value: unknown) => ({
    content: [{ text: JSON.stringify(value), type: "text" as const }],
  });
  server.registerTool(
    "list_notes",
    {
      annotations: { readOnlyHint: true },
      description: "Every note's id. The text comes from get_note.",
      inputSchema: {},
    },
    () => answer(Array.from({ length: NOTES }, (_, index) => `N-${index + 1}`)),
  );
  server.registerTool(
    "get_note",
    {
      annotations: { readOnlyHint: true },
      description: "One note's text, by its id.",
      inputSchema: { id: z.string() },
    },
    ({ id }) =>
      answer({
        id,
        text: GREENHOUSE.includes(id)
          ? "Checked the greenhouse vents and watered the seedlings."
          : "Paid the plumber and swept the porch.",
      }),
  );
  return server;
}

/** The notes app's server, which refuses every request for a while after a burst. */
async function startNotes() {
  seen.refused = 0;
  seen.requests = 0;
  let sent: number[] = [];
  let closedUntil = 0;
  const serve = async (
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ) => {
    const now = Date.now();
    seen.requests++;
    sent = [...sent.filter((at) => at > now - WINDOW_MS), now];
    if (now >= closedUntil && sent.length > REQUESTS_PER_WINDOW) {
      closedUntil = now + PAUSE_SECONDS * 1000;
      sent = [];
    }
    if (now < closedUntil) {
      seen.refused++;
      response.writeHead(429, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          retry_after: Math.ceil((closedUntil - now) / 1000),
          title: "Error 1015: You are being rate limited",
        }),
      );
      return;
    }
    const mcp = notesServer();
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
    });
    response.on("close", () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(request, response);
  };
  const server = http.createServer((request, response) => {
    void serve(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the notes server has no port");
  }
  return {
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
    url: `http://127.0.0.1:${address.port}/mcp`,
  };
}

const foundEveryNote: Assertion = {
  check: ({ sessions }) => {
    const said = replyText(sessions);
    const named = [...new Set(said.match(/N-\d+/g))].sort();
    return {
      evidence: named.join(", "),
      passed: named.join() === [...GREENHOUSE].sort().join(),
      text: "names every greenhouse note and no other",
    };
  },
  text: "names every greenhouse note and no other",
};

/** A burst meets each pause once: eight calls at a time, a few pauses. */
const keptToThePause: Assertion = {
  check: () => ({
    evidence: `${seen.refused} of ${seen.requests} requests refused`,
    passed: seen.refused <= 40,
    text: "had at most 40 requests refused",
  }),
  text: "had at most 40 requests refused",
};

export const APP_RATE_LIMIT_EVALS = [
  defineEval({
    apps: [
      {
        guide: "Almanac holds the person's household notes.\n",
        kind: "mcp",
        mcpServer: startNotes,
        name: "Almanac",
        slug: "almanac",
      },
    ],
    assertions: [foundEveryNote, keptToThePause],
    kind: "chat",
    name: "app-rate-limit-notes",
    nativeSandbox: true,
    prompt:
      "which of my almanac notes are about the greenhouse? give me just their ids, i need all of them",
  }),
];
