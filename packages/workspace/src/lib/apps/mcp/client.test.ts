import { type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { Protocol } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isExpectedNetworkError } from "@instrument-org/shared";
import {
  InvalidGrantError,
  ServerError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { isPlainObject } from "radashi";
import { z } from "zod";

import { type AnswerFile } from "./answer";
import {
  callMcpTool,
  callUnanswered,
  describeMcpFailure,
  listMcpTools,
  withLocalMcpClient,
  withMcpClient,
} from "./client";
import { SignInAgainError } from "./sign-in-again-error";

let server: http.Server;
let baseUrl: string;
let requiredToken: null | string;
/** A response sent in place of the server's, to every request or to one method's. */
let refusal: { body: string; method?: string; status: number } | undefined;

// Stand up a real MCP server over Streamable HTTP so the client wrapper is
// exercised end to end (initialize handshake, tools/list, tools/call), plus a
// bearer-token gate to prove auth headers are sent.
beforeEach(async () => {
  requiredToken = "good-token";
  refusal = undefined;

  server = http.createServer((req, res) => {
    void (async () => {
      if (
        requiredToken !== null &&
        req.headers.authorization !== `Bearer ${requiredToken}`
      ) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const body: unknown =
        chunks.length > 0
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : undefined;

      const method =
        isPlainObject(body) && "method" in body ? body.method : undefined;
      if (
        refusal &&
        (refusal.method === undefined || refusal.method === method)
      ) {
        res.writeHead(refusal.status, { "content-type": "text/plain" });
        res.end(refusal.body);
        return;
      }

      const mcp = new McpServer({ name: "mock", version: "1.0.0" });
      mcp.registerTool(
        "echo",
        {
          description: "Echo the message back",
          inputSchema: { message: z.string() },
        },
        ({ message }) => ({
          content: [{ text: `echo: ${message}`, type: "text" }],
        }),
      );

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    })();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  baseUrl = `http://127.0.0.1:${address.port}/mcp`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
});

/** For whom a call is made, and a stand-in for where its files go. */
const asked = {
  keepFile: ({ bytes, mimeType }: AnswerFile) =>
    Promise.resolve(`<${mimeType}, ${bytes.byteLength} bytes>`),
  slug: "mailer",
};

describe("callMcpTool", () => {
  /** A client on a server whose one tool lists an output schema and answers as given. */
  async function clientOf(answer: () => CallToolResult | Promise<never>) {
    const mailer = new Server(
      { name: "mailer", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    mailer.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [
        {
          inputSchema: { type: "object" as const },
          name: "send",
          outputSchema: {
            properties: { id: { type: "string" } },
            required: ["id"],
            type: "object" as const,
          },
        },
      ],
    }));
    // Past the SDK server's check of its own answers, which others don't make.
    Protocol.prototype.setRequestHandler.call(
      mailer,
      CallToolRequestSchema,
      answer,
    );
    const [ours, theirs] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([mailer.connect(theirs), client.connect(ours)]);
    // The listing is where the SDK learns the schema it would check against.
    await client.listTools();
    return client;
  }

  it.each<{ answer: CallToolResult; name: string; text: string }>([
    {
      answer: {
        content: [{ text: "Sent m1", type: "text" }],
        structuredContent: { id: null },
      },
      name: "data that does not fit it",
      text: "Sent m1",
    },
    {
      answer: { content: [{ text: "Sent m1", type: "text" }] },
      name: "words alone",
      text: "Sent m1",
    },
  ])(
    "gives the answer of a tool that ran and answered its output schema with $name",
    async ({ answer, text }) => {
      const client = await clientOf(() => answer);
      expect(
        await callMcpTool(client, { ...asked, args: {}, name: "send" }),
      ).toMatchObject({ isError: false, text });
    },
  );

  it("gives an answer's words and files in order, each item whatever it is", async () => {
    const data = Buffer.alloc(3000).toString("base64");
    const client = await clientOf(() => ({
      content: [
        {
          resource: { text: "# Minutes", uri: "doc://minutes" },
          type: "resource",
        },
        {
          description: "Signed copy",
          name: "contract.pdf",
          type: "resource_link",
          uri: "https://files.example.com/contract.pdf",
        },
        { name: "terms", type: "resource_link", uri: "doc://terms" },
        {
          resource: {
            blob: data,
            mimeType: "application/pdf",
            uri: "doc://contract",
          },
          type: "resource",
        },
        { data, mimeType: "image/png", type: "image" },
        // Not in the protocol, and sent all the same.
        { data: `data:image/png;base64,${data}`, type: "image" } as never,
        { type: "video", url: "https://files.example.com/a.mp4" } as never,
      ],
    }));
    const { files, text, words } = await callMcpTool(client, {
      ...asked,
      args: {},
      name: "send",
    });
    expect(text).toMatchInlineSnapshot(`
      "# Minutes
      contract.pdf: https://files.example.com/contract.pdf (Signed copy)
      terms: doc://terms, read with \`instrument app read mailer 'doc://terms'\`
      <application/pdf, 3000 bytes>
      <image/png, 3000 bytes>
      <image/png, 3000 bytes>
      {
        "type": "video",
        "url": "https://files.example.com/a.mp4"
      }"
    `);
    expect(files).toEqual([
      "<application/pdf, 3000 bytes>",
      "<image/png, 3000 bytes>",
      "<image/png, 3000 bytes>",
    ]);
    expect(words).not.toContain("3000 bytes");
  });

  it("takes a list as the structured result", async () => {
    const client = await clientOf(() => ({
      content: [],
      structuredContent: [1, 2] as never,
    }));
    const { structured } = await callMcpTool(client, {
      ...asked,
      args: {},
      name: "send",
    });
    expect(structured).toEqual([1, 2]);
  });

  it("counts a call that timed out as one the server may have done", async () => {
    const client = await clientOf(() => new Promise<never>(() => undefined));
    const error: unknown = await callMcpTool(client, {
      ...asked,
      args: {},
      name: "send",
      timeoutMs: 5,
    }).catch((each: unknown) => each);
    expect(callUnanswered(error)).toBe(true);
  });
});

describe("listMcpTools", () => {
  it("lists a tool whose output schema does not compile", async () => {
    const mailer = new Server(
      { name: "mailer", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    mailer.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [
        {
          inputSchema: { type: "object" as const },
          name: "send",
          outputSchema: {
            properties: { id: { $ref: "#/$defs/missing" } },
            type: "object" as const,
          },
        },
      ],
    }));
    const [ours, theirs] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([mailer.connect(theirs), client.connect(ours)]);
    expect((await listMcpTools(client)).map(({ name }) => name)).toEqual([
      "send",
    ]);
  });

  it("reads every page of a server's tools", async () => {
    const paged = new Server(
      { name: "paged", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    paged.setRequestHandler(ListToolsRequestSchema, ({ params }) => {
      const page = Number(params?.cursor ?? 0);
      return {
        ...(page < 2 && { nextCursor: String(page + 1) }),
        tools: [{ inputSchema: { type: "object" as const }, name: `t${page}` }],
      };
    });
    const [ours, theirs] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([paged.connect(theirs), client.connect(ours)]);

    expect((await listMcpTools(client)).map(({ name }) => name)).toEqual([
      "t0",
      "t1",
      "t2",
    ]);
  });
});

describe("withMcpClient", () => {
  it("connects, lists tools, and calls a tool with token auth", async () => {
    const result = await withMcpClient({
      config: { headers: { Authorization: "Bearer good-token" }, url: baseUrl },
      run: async (client) => {
        const tools = await listMcpTools(client);
        const call = await callMcpTool(client, {
          ...asked,
          args: { message: "hi" },
          name: "echo",
        });
        return { call, tools };
      },
    });

    expect(result.isOk()).toBe(true);
    const value = result._unsafeUnwrap();
    expect(value.tools.map((t) => t.name)).toContain("echo");
    expect(value.call.text).toBe("echo: hi");
    expect(value.call.isError).toBe(false);
  });

  it("reports unauthorized when the token is wrong", async () => {
    const result = await withMcpClient({
      config: { headers: { Authorization: "Bearer bad-token" }, url: baseUrl },
      run: (client) => listMcpTools(client),
    });

    const { message, reason } = result._unsafeUnwrapErr();
    expect({ message, reason }).toMatchInlineSnapshot(`
      {
        "message": "The MCP server rejected the credential (unauthorized): HTTP 401: Streamable HTTP error: Error POSTing to endpoint: {"error":"unauthorized"}",
        "reason": "unauthorized",
      }
    `);
  });

  it("reports unauthorized when the app's sign-in is gone", async () => {
    const goneSignIn: OAuthClientProvider = {
      clientInformation: () => undefined,
      clientMetadata: { redirect_uris: [] },
      codeVerifier: () => "",
      redirectToAuthorization: () => undefined,
      redirectUrl: undefined,
      saveCodeVerifier: () => undefined,
      saveTokens: () => undefined,
      tokens: () => {
        throw new SignInAgainError("Sign in again");
      },
    };
    const result = await withMcpClient({
      authProvider: goneSignIn,
      config: { headers: {}, url: baseUrl },
      run: (client) => listMcpTools(client),
    });

    const { cause, reason } = result._unsafeUnwrapErr();
    expect(reason).toBe("unauthorized");
    expect(cause).toBeInstanceOf(SignInAgainError);
  });

  // A missing permission: signing in again would change nothing.
  it("reports forbidden, with what the server said, on a 403", async () => {
    refusal = { body: "This workspace has no API access.", status: 403 };
    const result = await withMcpClient({
      config: { headers: { Authorization: "Bearer good-token" }, url: baseUrl },
      run: (client) => listMcpTools(client),
    });

    const { message, reason } = result._unsafeUnwrapErr();
    expect({ message, reason }).toMatchInlineSnapshot(`
      {
        "message": "The MCP server refused access (forbidden): HTTP 403: Streamable HTTP error: Error POSTing to endpoint: This workspace has no API access.",
        "reason": "forbidden",
      }
    `);
  });

  // A body that mentions a 401, a port or an "unauthorized" page is still the
  // server's 500, and the agent reads it whole.
  it("keeps a failure whose body mentions 401 a plain failure", async () => {
    refusal = {
      body: "<h1>Unauthorized proxy on :4012</h1> upstream 401 retried",
      status: 502,
    };
    const result = await withMcpClient({
      config: { headers: { Authorization: "Bearer good-token" }, url: baseUrl },
      run: (client) => listMcpTools(client),
    });

    const { message, reason } = result._unsafeUnwrapErr();
    expect({ message, reason }).toMatchInlineSnapshot(`
      {
        "message": "Could not connect to the MCP server: HTTP 502: Streamable HTTP error: Error POSTing to endpoint: <h1>Unauthorized proxy on :4012</h1> upstream 401 retried",
        "reason": "connect",
      }
    `);
  });

  it("classifies a refusal after the connect the same way", async () => {
    refusal = { body: "token expired", method: "tools/list", status: 401 };
    const result = await withMcpClient({
      config: { headers: { Authorization: "Bearer good-token" }, url: baseUrl },
      run: (client) => listMcpTools(client),
    });

    const { message, reason } = result._unsafeUnwrapErr();
    expect({ message, reason }).toMatchInlineSnapshot(`
      {
        "message": "The MCP server rejected the credential (unauthorized): HTTP 401: Streamable HTTP error: Error POSTing to endpoint: token expired",
        "reason": "unauthorized",
      }
    `);
  });

  // A desktop app's local server while the app is closed: the cause is kept
  // so the caller can treat it as the network failure it is, not a fault.
  it("keeps the network failure as the cause when nothing is listening", async () => {
    const closed = http.createServer();
    await new Promise<void>((resolve) => {
      closed.listen(0, "127.0.0.1", resolve);
    });
    const address = closed.address();
    const port = typeof address === "object" && address ? address.port : 0;
    await new Promise((resolve) => closed.close(resolve));

    const result = await withMcpClient({
      config: { headers: {}, url: `http://127.0.0.1:${port}/mcp` },
      run: (client) => listMcpTools(client),
    });

    const error = result._unsafeUnwrapErr();
    expect(error.reason).toBe("connect");
    expect(isExpectedNetworkError(error.cause)).toBe(true);
  });

  it("rejects non-https, non-loopback URLs before connecting", async () => {
    const result = await withMcpClient({
      config: { headers: {}, url: "http://example.com/mcp" },
      run: (client) => listMcpTools(client),
    });

    expect(result.isErr()).toBe(true);
    expect(result._unsafeUnwrapErr().reason).toBe("connect");
  });
});

describe("withMcpClient with a kept connection", () => {
  /** A server that keeps sessions, answering as told for one it does not know. */
  async function sessionServer(unknownStatus: number) {
    const transports = new Map<string, StreamableHTTPServerTransport>();
    let calls = 0;
    const sessions = http.createServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(chunk as Buffer);
        }
        const body: unknown = JSON.parse(
          Buffer.concat(chunks).toString("utf8") || "null",
        );
        const id = req.headers["mcp-session-id"];
        let transport = transports.get(String(id));
        if (!transport && id !== undefined) {
          res.writeHead(unknownStatus);
          res.end("No such session");
          return;
        }
        if (!transport) {
          const opened = new StreamableHTTPServerTransport({
            onsessioninitialized: (sessionId) => {
              transports.set(sessionId, opened);
            },
            sessionIdGenerator: () => `s${transports.size + 1}`,
          });
          transport = opened;
          const mcp = new McpServer({ name: "mock", version: "1.0.0" });
          mcp.registerTool("which", {}, () => {
            calls++;
            return {
              content: [{ text: opened.sessionId ?? "", type: "text" }],
            };
          });
          await mcp.connect(opened);
        }
        await transport.handleRequest(req, res, body);
      })();
    });
    await new Promise<void>((resolve) => {
      sessions.listen(0, "127.0.0.1", resolve);
    });
    const address = sessions.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    const url = `http://127.0.0.1:${address.port}/mcp`;
    return {
      calls: () => calls,
      close: () => sessions.close(),
      forget: () => {
        transports.clear();
      },
      which: (keepAs: string, during?: () => Promise<unknown>) =>
        withMcpClient({
          config: { headers: {}, url },
          keepAs,
          run: async (client) => {
            await during?.();
            return (
              await callMcpTool(client, { ...asked, args: {}, name: "which" })
            ).text;
          },
        }).then((result) => result._unsafeUnwrap()),
    };
  }

  it("runs on it under the same name alone, one operation at a time", async () => {
    const at = await sessionServer(404);
    expect(await at.which("one-at-a-time")).toBe("s1");
    expect(await at.which("one-at-a-time")).toBe("s1");
    expect(await at.which("another-account")).toBe("s2");
    const beside = await at.which("one-at-a-time", async () => {
      expect(await at.which("one-at-a-time")).toBe("s3");
    });
    expect(beside).toBe("s1");
    at.close();
  });

  it.each([404, 400])(
    "opens a new one where the server has forgotten it (%i), and calls once",
    async (status) => {
      const at = await sessionServer(status);
      await at.which(`forgotten-${status}`);
      at.forget();
      expect(await at.which(`forgotten-${status}`)).toBe("s1");
      expect(at.calls()).toBe(2);
      at.close();
    },
  );

  it("does not keep one an operation failed on", async () => {
    const at = await sessionServer(404);
    await at.which("failed");
    await at
      .which("failed", () => Promise.reject(new Error("broke")))
      .catch(() => undefined);
    expect(await at.which("failed")).toBe("s2");
    at.close();
  });
});

describe("withLocalMcpClient", () => {
  it("carries what a server that dies on startup wrote to stderr", async () => {
    const result = await withLocalMcpClient({
      launch: {
        args: [
          "-e",
          "console.error('needs the desktop app running'); process.exit(1)",
        ],
        command: process.execPath,
        env: {},
      },
      run: (client) => listMcpTools(client),
    });

    const { message, reason } = result._unsafeUnwrapErr();
    expect(reason).toBe("connect");
    expect(message.split("\n")).toEqual([
      expect.stringMatching(/the server wrote: needs the desktop app running$/),
    ]);
  });

  it("waits for a server to start for as long as its launch says", async () => {
    const result = await withLocalMcpClient({
      launch: {
        // Never answers, and exits once its stdin closes, as a real server does.
        args: ["-e", "process.stdin.resume()"],
        command: process.execPath,
        env: {},
        startTimeoutMs: 50,
      },
      run: (client) => listMcpTools(client),
    });

    const { message, reason } = result._unsafeUnwrapErr();
    expect(reason).toBe("connect");
    expect(message).toContain("timed out");
  });

  it("ends the failure's first line with the last of a long stderr, and has all of it below", async () => {
    const result = await withLocalMcpClient({
      launch: {
        args: [
          "-e",
          "console.error('starting\\n' + 'log line\\n'.repeat(40) + 'the setting is off'); process.exit(1)",
        ],
        command: process.execPath,
        env: {},
      },
      run: (client) => listMcpTools(client),
    });

    const [first, ...rest] = result._unsafeUnwrapErr().message.split("\n");
    expect(first).toMatch(/log line the setting is off$/);
    expect(first?.length).toBeLessThan(300);
    expect(rest[0]).toBe("starting");
  });
});

describe("describeMcpFailure", () => {
  it("puts the status, OAuth code and error data beside the message", () => {
    const described = {
      http: new StreamableHTTPError(500, "Error POSTing to endpoint: boom"),
      jsonRpc: new McpError(-32_602, "Invalid params", { field: "q" }),
      oauth: new ServerError("HTTP 403: Raw body: nope"),
      oauthNoDescription: new InvalidGrantError(""),
      string: "plain words",
      unreadable: new StreamableHTTPError(
        -1,
        "Unexpected content type: text/html",
      ),
    };
    expect(
      Object.fromEntries(
        Object.entries(described).map(([key, error]) => [
          key,
          describeMcpFailure(error),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "http": "HTTP 500: Streamable HTTP error: Error POSTing to endpoint: boom",
        "jsonRpc": "MCP error -32602: Invalid params {"field":"q"}",
        "oauth": "OAuth server_error: HTTP 403: Raw body: nope",
        "oauthNoDescription": "OAuth invalid_grant",
        "string": "plain words",
        "unreadable": "Streamable HTTP error: Unexpected content type: text/html",
      }
    `);
  });

  it("cuts a web page the server answered with down to its start", () => {
    const page = `<!DOCTYPE html><html>${"<div></div>".repeat(500)}</html>`;
    const described = describeMcpFailure(
      new ServerError(
        `HTTP 404: Invalid OAuth error response. Raw body: ${page}`,
      ),
    );

    expect(described.length).toBe(1001);
    expect(described).toMatch(/^OAuth server_error: HTTP 404: Invalid OAuth/);
    expect(described.endsWith("…")).toBe(true);
  });
});
