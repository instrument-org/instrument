import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { recordConnection } from "./connection";
import { saveGivenKeys } from "./credential-origin";
import { inspectorTools, runInspectorRead } from "./inspector";
import { runAppTest } from "./test-app";

const {
  services: { apps },
} = createMockChatConfig(ChatIdSchema.parse("inspector"));

const look = (slug: string) => inspectorTools(apps, slug, undefined);

let server: http.Server;
let url: string;

// A real MCP server on loopback, so the inspector's calls go through the same
// client and transport they do for a connected app.
beforeAll(async () => {
  server = http.createServer((req, res) => {
    void (async () => {
      const mcp = new McpServer({ name: "tracker", version: "1.0.0" });
      mcp.registerTool(
        "issues",
        { annotations: { readOnlyHint: true }, description: "List issues" },
        () => ({ content: [{ text: "one, two", type: "text" }] }),
      );
      mcp.registerTool(
        "trash",
        { annotations: { destructiveHint: true }, description: "Trash pages" },
        () => ({ content: [{ text: "trashed", type: "text" }] }),
      );
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      await transport.handleRequest(
        req,
        res,
        chunks.length > 0
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : undefined,
      );
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  url = `http://127.0.0.1:${address.port}/mcp`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

beforeEach(async () => {
  await forgetApps();
});

describe("the inspector's calls to an MCP app", () => {
  beforeEach(async () => {
    await seedApp("tracker", {
      name: "Tracker",
      setup: { auth: { kind: "none" }, type: "mcp", url },
    });
  });

  it("lists the app's tools with which ones the inspector may run", async () => {
    const answer = await look("tracker");

    expect(answer.kind).toBe("answered");
    expect(
      answer.kind === "answered" &&
        answer.value.map(({ isRead, name }) => ({ isRead, name })),
    ).toEqual([
      { isRead: true, name: "issues" },
      { isRead: false, name: "trash" },
    ]);
  });

  it("runs a tool that only reads, and refuses one that changes something", async () => {
    await expect(
      runInspectorRead({
        apps: apps,
        args: {},
        signal: undefined,
        slug: "tracker",
        tool: "issues",
      }),
    ).resolves.toMatchObject({
      kind: "answered",
      value: { isError: false, text: "one, two" },
    });
    await expect(
      runInspectorRead({
        apps: apps,
        args: {},
        signal: undefined,
        slug: "tracker",
        tool: "trash",
      }),
    ).resolves.toMatchObject({
      error: { message: expect.stringContaining("not a read") as string },
      kind: "failed",
    });
  });

  it("records that an app whose key is gone needs one, by the app's own slug", async () => {
    await seedApp("keyed", {
      name: "Keyed",
      setup: { auth: { kind: "bearer" }, type: "mcp", url },
    });

    await expect(look("keyed.tools")).resolves.toMatchObject({
      kind: "needs-key",
    });
    expect((await apps.connections.get("keyed"))?.status).toBe("needs-key");
  });

  it("says an app that is not here, or not an MCP app, is not found", async () => {
    await seedApp("site", {
      name: "Site",
      setup: { type: "web", url: "https://example.com" },
    });

    await expect(look("gone")).resolves.toMatchObject({
      kind: "not-found",
    });
    await expect(look("site")).resolves.toEqual({
      kind: "not-found",
      message: "site is not an MCP app.",
    });
  });
});

describe("an app's key the service refuses", () => {
  let refusing: http.Server;
  /** Runs as the service refuses a request, before its answer. */
  let whileRefused = () => Promise.resolve();
  let refusal: number;
  let origin: string;

  beforeEach(async () => {
    refusal = 401;
    whileRefused = () => Promise.resolve();
    refusing = http.createServer((_req, res) => {
      void whileRefused().then(() => {
        res.writeHead(refusal);
        res.end();
      });
    });
    await new Promise<void>((resolve) => {
      refusing.listen(0, "127.0.0.1", resolve);
    });
    const address = refusing.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    origin = `http://127.0.0.1:${address.port}`;
    await seedApp("keyed", {
      guide: "Lists the person's notes.",
      name: "Keyed",
      setup: { auth: { kind: "bearer" }, type: "mcp", url: `${origin}/mcp` },
    });
    await giveKey("first");
    await recordConnection(apps, "keyed", { status: "connected" });
  });

  afterEach(async () => {
    refusing.closeAllConnections();
    await new Promise<void>((resolve) => {
      refusing.close(() => resolve());
    });
  });

  const giveKey = (value: string) =>
    saveGivenKeys(apps, "keyed", {
      hosts: [],
      keys: [{ value }],
      origin,
    });

  const refusals = [
    ["the inspector's look", () => look("keyed")],
    [
      "a test",
      () =>
        runAppTest({
          apps: apps,
          personData: {},
          signal: AbortSignal.timeout(10_000),
          slug: "keyed",
        }),
    ],
  ] as const;

  it.each(refusals)("takes the app off connected, from %s", async (_, run) => {
    await run();

    expect((await apps.connections.get("keyed"))?.status).not.toBe("connected");
  });

  it("leaves an app the inspector is only forbidden connected", async () => {
    refusal = 403;

    await look("keyed");

    expect((await apps.connections.get("keyed"))?.status).toBe("connected");
  });

  it.each(refusals)(
    "says nothing of a key given meanwhile, from %s",
    async (_, run) => {
      whileRefused = () => giveKey("second");

      await run();

      expect((await apps.connections.get("keyed"))?.status).toBe("connected");
    },
  );
});
