import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";

import {
  applyServedAppCatalog,
  getAppCatalog,
} from "../../src/lib/apps/catalog";

/**
 * Stand-in services with more than one way in: an MCP server, an HTTP API
 * that takes a key, and a second address the same key opens, each a server of
 * its own on loopback, with the service in the directory where a case has it
 * there.
 */

/** The key the stand-in services take, which the user pastes on a card (`EvalCase.appKey`). */
export const STAND_IN_KEY = "standin-4f1c9a72e0";

interface StandIn {
  close: () => Promise<void>;
  url: string;
}

const realFetch = globalThis.fetch;
/** The loopback server each stand-in address is served from. */
const servedAt = new Map<string, string>();

/** Sends requests for a stand-in address to the server that plays it, leaving every other one alone. */
const fetchStandIns: typeof fetch = (input, init) => {
  const url = URL.parse(input instanceof Request ? input.url : String(input));
  const server = url === null ? undefined : servedAt.get(url.origin);
  return url === null || server === undefined
    ? realFetch(input, init)
    : realFetch(new URL(url.pathname + url.search, server), init);
};

/** Listens on a free loopback port. */
async function listen(
  handle: (
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ) => Promise<void>,
): Promise<StandIn> {
  const server = http.createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("a stand-in server has no port");
  }
  return {
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
    url: `http://127.0.0.1:${address.port}`,
  };
}

/** Serves an MCP server's tools with no sign-in. */
export async function serveTools(make: () => McpServer): Promise<StandIn> {
  const standIn = await listen(async (request, response) => {
    const mcp = make();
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
  });
  return { ...standIn, url: `${standIn.url}/mcp` };
}

export interface KeyedRequest {
  body: unknown;
  method: string;
  pathname: string;
  raw: Buffer;
}

/**
 * Serves JSON to requests that carry `STAND_IN_KEY` as a bearer token, and
 * answers 401 to any other. `undefined` is a 404. `at` is an https address the
 * app's own requests find it at, for a service whose key goes to a second
 * one: no key goes further to an address on this computer.
 */
export async function serveKeyed(
  respond: (request: KeyedRequest) => unknown,
  { at }: { at?: string } = {},
): Promise<StandIn> {
  const standIn = await listen(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    const raw = Buffer.concat(chunks);
    const say = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.headers.authorization !== `Bearer ${STAND_IN_KEY}`) {
      say(401, { error: "Send your key as a bearer token." });
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      body = undefined;
    }
    const answer = respond({
      body,
      method: request.method ?? "GET",
      pathname: new URL(request.url ?? "/", "http://stand-in").pathname,
      raw,
    });
    say(answer === undefined ? 404 : 200, answer ?? { error: "Not found." });
  });
  return at === undefined ? standIn : findableAt(at, standIn);
}

/**
 * Serves a web page to the app's own requests at an https address, as
 * reading a page without a tab makes them. A case that opens it in a tab
 * names it in `EvalCase.sites` too.
 */
export async function servePage(at: string, html: string): Promise<StandIn> {
  const standIn = await listen((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
    return Promise.resolve();
  });
  return findableAt(at, standIn);
}

/** Has the app's own requests to an https address go to a stand-in's server. */
function findableAt(at: string, standIn: StandIn): StandIn {
  servedAt.set(at, standIn.url);
  globalThis.fetch = fetchStandIns;
  return {
    close: async () => {
      servedAt.delete(at);
      await standIn.close();
    },
    url: at,
  };
}

/** Lists a stand-in service in the directory for the run, beside everything the build has. */
export function listInDirectory(entry: Record<string, unknown>): void {
  const used = applyServedAppCatalog({
    entries: [...getAppCatalog(), entry],
    entriesHash: "stand-in",
    revision: new Date().toISOString(),
  });
  if (
    used !== "used" ||
    !getAppCatalog().some(({ slug }) => slug === entry.slug)
  ) {
    throw new Error(
      `the directory did not take ${String(entry.slug)}: ${used}`,
    );
  }
}
