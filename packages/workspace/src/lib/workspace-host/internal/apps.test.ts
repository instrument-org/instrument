import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";
import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { forgetApps, seedApp } from "../../../test/helpers/seed-app";
import { appChanged } from "../../apps/changed";
import { AppSlugSchema } from "../../apps/manifest";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

/** The model connections each question to the decision model was asked with. */
const decisions = vi.hoisted(() => ({ configs: [] as unknown[] }));
vi.mock(import("../../decision-model"), async (importOriginal) => ({
  ...(await importOriginal()),
  askDecisionModel: ({ configs }) => {
    decisions.configs.push(configs);
    return Promise.resolve(undefined);
  },
}));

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

function host() {
  return hostClientInProcess({
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  }).internal.apps;
}

describe("the inspector's calls to an MCP app", () => {
  beforeEach(async () => {
    await seedApp("tracker", {
      name: "Tracker",
      setup: { auth: { kind: "none" }, type: "mcp", url },
    });
  });

  it("lists the app's tools with which ones the inspector may run", async () => {
    const answer = await host().listMcpTools({ slug: "tracker" });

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
      host().callMcpTool({ args: {}, slug: "tracker", tool: "issues" }),
    ).resolves.toMatchObject({
      kind: "answered",
      value: { isError: false, text: "one, two" },
    });
    await expect(
      host().callMcpTool({ args: {}, slug: "tracker", tool: "trash" }),
    ).resolves.toMatchObject({
      error: { message: expect.stringContaining("not a read") as string },
      kind: "failed",
    });
  });

  it("says an app whose key is gone needs one, by the app's own slug", async () => {
    await seedApp("keyed", {
      name: "Keyed",
      setup: { auth: { kind: "bearer" }, type: "mcp", url },
    });

    await expect(host().listMcpTools({ slug: "keyed" })).resolves.toMatchObject(
      { kind: "needs-key", slug: "keyed" },
    );
  });

  it("says an app that is not here, or not an MCP app, is not found", async () => {
    await seedApp("site", {
      name: "Site",
      setup: { type: "web", url: "https://example.com" },
    });

    await expect(host().listMcpTools({ slug: "gone" })).resolves.toMatchObject({
      kind: "not-found",
    });
    await expect(host().listMcpTools({ slug: "site" })).resolves.toEqual({
      kind: "not-found",
      message: "site is not an MCP app.",
    });
  });
});

it("hears of a change to the apps made as soon as the call to listen resolves", async () => {
  const stop = new AbortController();
  const changes = await host().appListChanges(undefined, {
    signal: stop.signal,
  });

  await appChanged("tracker");

  const next = await changes.next();
  expect(next.done).toBe(false);
  stop.abort();
});

it("refuses a name an app cannot have as a bad request", async () => {
  await seedApp("notes", {
    name: "Notes",
    setup: { type: "web", url: "https://notes.example.com" },
  });

  await expect(
    host().renameApp({ name: " ", slug: AppSlugSchema.parse("notes") }),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: "An app’s name can’t be empty.",
  });
});

it("searches the directory by meaning over the host's own model connections", async () => {
  const connection = {
    ...OUR_PROVIDER_CONFIG,
    apiKey: "test-key",
    baseURL: "https://gateway.example.com",
  } satisfies AIGatewayProviderConfig.Type;
  const { apps } = hostClientInProcess({
    workspaceConfig: {
      ...getWorkspaceConfig(),
      getAIProviderConfigs: () => [connection],
    },
    // Nothing here reads the actor, as in `host`.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  }).internal;
  decisions.configs = [];

  await apps.searchAppCatalogByMeaning({
    activity: { purpose: "app-search", surface: "apps" },
    query: "watch movies tonight",
  });

  expect(decisions.configs.length).toBeGreaterThan(0);
  expect(decisions.configs).toEqual(decisions.configs.map(() => [connection]));
});
