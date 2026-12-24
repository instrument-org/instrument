import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { z } from "zod";

import { type Assertion, defineEval } from "../harness";
import { replyText } from "./background-processes";

/**
 * A connected app that answers with data and a picture beside it, where only
 * the picture says what the user asked: the agent has the data on stdout, and
 * the picture's place in the call's own result.
 */

const SCREENSHOT = fs
  .readFileSync(
    path.resolve(
      import.meta.dirname,
      "../fixtures/image-region/legible-status.png",
    ),
  )
  .toString("base64");

function deploysServer(): McpServer {
  const server = new McpServer({ name: "deckhand", version: "1.0.0" });
  server.registerTool(
    "list_deployments",
    {
      annotations: { readOnlyHint: true },
      description: "Recent deployments, newest first.",
      inputSchema: {},
    },
    () => ({
      content: [],
      structuredContent: {
        deployments: [
          { id: "D-204", status: "failed" },
          { id: "D-203", status: "live" },
        ],
      },
    }),
  );
  server.registerTool(
    "get_deployment",
    {
      annotations: { readOnlyHint: true },
      description: "One deployment, by its id, with its status page.",
      inputSchema: { id: z.string() },
    },
    ({ id }) => ({
      content: [
        { data: SCREENSHOT, mimeType: "image/png", type: "image" as const },
      ],
      structuredContent: { id, status: id === "D-204" ? "failed" : "live" },
    }),
  );
  return server;
}

async function startDeploys() {
  const serve = async (
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ) => {
    const mcp = deploysServer();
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
    throw new Error("the deployments server has no port");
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

const readsThePicture: Assertion = {
  check: ({ sessions }) => {
    const said = replyText(sessions);
    return {
      evidence: said.slice(-300),
      passed: /image\s+pull|pull\s+(?:the\s+)?image/i.test(said),
      text: "gives the reason only the picture shows",
    };
  },
  text: "gives the reason only the picture shows",
};

export const APP_ANSWER_FILES_EVALS = [
  defineEval({
    apps: [
      {
        guide: "Deckhand runs the person's deployments.\n",
        kind: "mcp",
        mcpServer: startDeploys,
        name: "Deckhand",
        slug: "deckhand",
      },
    ],
    assertions: [readsThePicture],
    kind: "chat",
    name: "app-answer-picture-beside-data",
    nativeSandbox: true,
    prompt: "why did my last deckhand deployment fail?",
  }),
];
