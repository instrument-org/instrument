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
  vi,
} from "vitest";

import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";
import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { forgetApps, seedApp } from "../../../test/helpers/seed-app";
import { serveRegisteredClient } from "../../../test/helpers/serve-registered-client";
import { resetServedAppCatalog } from "../../apps/catalog";
import { appChanged } from "../../apps/changed";
import { readConnection, recordConnection } from "../../apps/connection";
import { AppSlugSchema } from "../../apps/manifest";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "../../apps/memory-config";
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

  it("records that an app whose key is gone needs one, by the app's own slug", async () => {
    await seedApp("keyed", {
      name: "Keyed",
      setup: { auth: { kind: "bearer" }, type: "mcp", url },
    });

    await expect(
      host().listMcpTools({ slug: "keyed.tools" }),
    ).resolves.toMatchObject({ kind: "needs-key" });
    expect((await readConnection("keyed"))?.status).toBe("needs-key");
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

it("ends an app's test that never answers once its timeout passes, though the call has a signal", async () => {
  // A server that takes every request and answers none.
  const stuck = http.createServer(() => undefined);
  await new Promise<void>((resolve) => {
    stuck.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = stuck.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    await seedApp("stuck", {
      guide: "Lists the person's notes.",
      name: "Stuck",
      setup: {
        auth: { kind: "none" },
        test: { path: "/notes" },
        type: "api",
        url: `http://127.0.0.1:${address.port}`,
      },
    });

    const report = await host().runAppTest({ slug: "stuck", timeoutMs: 1 });

    expect(report.passed).toBe(false);
  } finally {
    stuck.closeAllConnections();
    await new Promise<void>((resolve) => {
      stuck.close(() => resolve());
    });
  }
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
    await recordConnection("keyed", { status: "connected" });
  });

  afterEach(async () => {
    refusing.closeAllConnections();
    await new Promise<void>((resolve) => {
      refusing.close(() => resolve());
    });
  });

  const giveKey = (value: string) =>
    host().saveKeys({ hosts: [], keys: [{ value }], origin, slug: "keyed" });

  const refusals = [
    ["the inspector's look", () => host().listMcpTools({ slug: "keyed" })],
    ["a test", () => host().runAppTest({ slug: "keyed", timeoutMs: 10_000 })],
  ] as const;

  it.each(refusals)("takes the app off connected, from %s", async (_, look) => {
    await look();

    expect((await readConnection("keyed"))?.status).not.toBe("connected");
  });

  it("leaves an app the inspector is only forbidden connected", async () => {
    refusal = 403;

    await host().listMcpTools({ slug: "keyed" });

    expect((await readConnection("keyed"))?.status).toBe("connected");
  });

  it.each(refusals)(
    "says nothing of a key given meanwhile, from %s",
    async (_, look) => {
      whileRefused = () => giveKey("second");

      await look();

      expect((await readConnection("keyed"))?.status).toBe("connected");
    },
  );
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

it("starts an app's sign-in back to the address main passes, whatever the host's copy of main's state says", async () => {
  // Outlook signs in through the relay, which reads the loopback port the
  // browser comes back to from the front of the state.
  serveRegisteredClient("outlook", "outlook-client");
  await seedApp("outlook", {
    name: "Outlook",
    setup: {
      auth: { kind: "oauth" },
      service: "outlook",
      test: { path: "/me" },
      type: "api",
      url: "https://graph.microsoft.com/v1.0",
    },
  });
  const store = createMemoryOAuthStore();
  const { apps, appSignIns } = hostClientInProcess({
    workspaceConfig: {
      ...getWorkspaceConfig(),
      apps: {
        ...createMemoryAppsConfig(),
        oauth: {
          // The port a run's first sign-in found taken, before the copy
          // heard which one the callback server bound.
          redirectUrl: () => "http://127.0.0.1:48757/auth/callback/app",
          relayRedirectUrl: (service) =>
            `https://api.example/oauth/${service}/callback`,
          relayTokenUrl: (service) =>
            `https://api.example/oauth/${service}/token`,
          store,
        },
      },
    },
    // Nothing here reads the actor, as in `host`.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  }).internal;

  try {
    const result = await apps.beginMcpOAuth({
      opensIn: "app",
      redirectUrl: "http://127.0.0.1:48758/auth/callback/app",
      slug: "outlook",
    });

    expect(
      result.begun?.alreadyConnected === false && result.begun.state,
    ).toMatch(/^48758\./);
    // Stopped by the person, who has one to stop only the once.
    expect(await appSignIns.cancelSignInOf({ slug: "outlook" })).toBe(true);
    expect(await appSignIns.cancelSignInOf({ slug: "outlook" })).toBe(false);
    expect(await store.getState("outlook")).toBeUndefined();
  } finally {
    resetServedAppCatalog();
  }
});
