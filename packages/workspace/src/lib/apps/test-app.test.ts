import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { err, ok as answered } from "neverthrow";
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceAppsConfig } from "../../types";
import { type PersonData } from "../person-data";
import seed from "@instrument-org/directory/catalog-seed.json";
import { applyServedAppCatalog, resetServedAppCatalog } from "./catalog";
import { type AppManifest, AppSlugSchema } from "./manifest";
import { type McpOAuthStore } from "./mcp/oauth-provider";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "./memory-config";
import { disconnectApp } from "./connection";
import { startSignIn } from "./mcp/oauth-flow";
import { withAppMcpClient } from "./mcp/run";
import { loadApp, writeApp } from "./store";
import { memoryOAuth } from "../../test/helpers/memory-sign-in-pages";
import { runAppTest } from "./test-app";

// Every server here is on loopback, which the request guard answers without a
// lookup; the resolver is mocked so the suite never reaches the network.
vi.mock("node:dns/promises", () => ({
  default: { lookup: vi.fn() },
}));

// The real client by default; a test that needs a server's failure stands one
// in for a single call.
vi.mock("./mcp/run", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./mcp/run")>();
  return { ...actual, withAppMcpClient: vi.fn(actual.withAppMcpClient) };
});

const KEY = "sekret-key-0123";
const ACCESS_TOKEN = "oauth-access-0123";

interface Recorder {
  /** The Authorization header of every request the server saw. */
  authorizations: (string | undefined)[];
  close: () => Promise<void>;
  origin: string;
}

const servers: Recorder[] = [];
let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

afterEach(async () => {
  apps = createMemoryAppsConfig();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

/**
 * A loopback service that records what authenticated each request: an API
 * whose `/me` answers 200 to the key, or an MCP server that admits the OAuth
 * access token.
 */
async function serve(kind: "api" | "mcp"): Promise<Recorder> {
  const authorizations: (string | undefined)[] = [];
  const server = http.createServer((req, res) => {
    authorizations.push(req.headers.authorization);
    if (kind === "api") {
      const ok =
        req.url === "/me" && req.headers.authorization === `Bearer ${KEY}`;
      res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok, user: { email: "sam@example.com" } }));
      return;
    }
    void (async () => {
      if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
        res.writeHead(404);
        res.end();
        return;
      }
      const mcp = new McpServer({ name: "mock", version: "1.0.0" });
      mcp.registerTool("ping", { description: "Ping" }, () => ({
        content: [{ text: "pong", type: "text" }],
      }));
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
      const body: unknown =
        chunks.length > 0
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : undefined;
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
  const recorder = {
    authorizations,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
    origin: `http://127.0.0.1:${address.port}`,
  };
  servers.push(recorder);
  return recorder;
}

function useApps(given: WorkspaceAppsConfig) {
  apps = given;
}

async function putApp(slug: string, name: string, manifest: AppManifest) {
  await writeApp({
    guide: "GET /me answers who the key belongs to.\n",
    manifest,
    name,
    slug: AppSlugSchema.parse(slug),
  });
}

function testApp(slug: string, personData: PersonData = {}) {
  return runAppTest({
    apps,
    personData,
    signal: AbortSignal.timeout(10_000),
    slug,
  });
}

describe("an API app's key", () => {
  let approved: Recorder;
  let elsewhere: Recorder;
  const slug = "keyed-api";

  beforeEach(async () => {
    approved = await serve("api");
    elsewhere = await serve("api");
    useApps(
      createMemoryAppsConfig({
        credentials: { [slug]: { origin: approved.origin, value: KEY } },
      }),
    );
  });

  const manifestAt = (url: string): AppManifest => ({
    auth: { kind: "bearer" },
    test: { path: "/me" },
    type: "api",
    url,
  });

  it("is sent to the origin it was saved for", async () => {
    await putApp(slug, "Keyed", manifestAt(approved.origin));

    const report = await testApp(slug);

    expect(report.passed).toBe(true);
    expect(approved.authorizations).toEqual([`Bearer ${KEY}`]);
  });

  it("is recorded as refused until a test passes", async () => {
    const credentials = {
      [slug]: { origin: approved.origin, value: "wrong-key" },
    };
    useApps(createMemoryAppsConfig({ credentials }));
    await putApp(slug, "Keyed", manifestAt(approved.origin));
    const { connections } = apps;

    const refused = await testApp(slug);

    expect(refused.passed).toBe(false);
    expect(await connections.get(slug)).toMatchObject({
      keyRefused: true,
      status: "failed",
    });

    useApps({
      ...createMemoryAppsConfig({
        credentials: { [slug]: { origin: approved.origin, value: KEY } },
      }),
      connections,
    });
    await testApp(slug);

    const connected = await connections.get(slug);
    expect(connected?.status).toBe("connected");
    expect(connected?.keyRefused).toBeUndefined();
  });

  it("stays connected on the stored key when one tried in its place is refused", async () => {
    await putApp(slug, "Keyed", manifestAt(approved.origin));
    await testApp(slug);
    const { connections } = apps;
    const before = await connections.get(slug);

    const report = await runAppTest({
      apps,
      personData: {},
      signal: AbortSignal.timeout(10_000),
      slug,
      trying: { keys: [{ value: "wrong-key" }], origin: approved.origin },
    });

    expect(report).toMatchObject({ keyRefused: true, passed: false });
    expect(approved.authorizations.at(-1)).toBe("Bearer wrong-key");
    expect(await connections.get(slug)).toEqual(before);
  });

  it("connects nothing when the app is disconnected while its test runs", async () => {
    const manifest: AppManifest = {
      auth: { kind: "bearer" },
      type: "mcp",
      url: `${approved.origin}/mcp`,
    };
    await putApp(slug, "Keyed", manifest);
    vi.mocked(withAppMcpClient).mockImplementationOnce(async () => {
      await disconnectApp(apps, slug);
      return answered([]);
    });

    const report = await testApp(slug);

    expect(report.passed).toBe(false);
    expect(await apps.connections.list()).toEqual({});
  });

  it("fails when the app is disconnected while a key is tried in its place", async () => {
    await putApp(slug, "Keyed", {
      auth: { kind: "bearer" },
      type: "mcp",
      url: `${approved.origin}/mcp`,
    });
    vi.mocked(withAppMcpClient).mockImplementationOnce(async () => {
      await disconnectApp(apps, slug);
      return answered([]);
    });

    const report = await runAppTest({
      apps,
      personData: {},
      signal: AbortSignal.timeout(10_000),
      slug,
      trying: { keys: [{ value: "n3w" }], origin: approved.origin },
    });

    expect(report.passed).toBe(false);
  });

  it("goes only to the address it was given for while it is tried", async () => {
    await putApp(slug, "Keyed", manifestAt(elsewhere.origin));

    const report = await runAppTest({
      apps,
      personData: {},
      signal: AbortSignal.timeout(10_000),
      slug,
      trying: { keys: [{ value: "n3w" }], origin: approved.origin },
    });

    expect(report.passed).toBe(false);
    expect(elsewhere.authorizations).toEqual([]);
  });

  it("is not sent once the manifest points at another origin", async () => {
    await putApp(slug, "Keyed", manifestAt(elsewhere.origin));

    const report = await testApp(slug);

    expect(report.passed).toBe(false);
    expect(report.checks.find((check) => check.name === "credential")).toEqual({
      detail: `The stored key was approved for ${approved.origin}, and this manifest would send it to ${elsewhere.origin}. A key only goes where the user gave it: ask for it again with connect_app.`,
      name: "credential",
      status: "fail",
    });
    expect(elsewhere.authorizations).toEqual([]);
    expect(await apps.connections.get(slug)).toMatchObject({
      status: "needs-key",
    });
  });
});

describe("the account an API's test names", () => {
  let service: Recorder;
  const slug = "plotwise";

  beforeEach(async () => {
    service = await serve("api");
    useApps(
      createMemoryAppsConfig({
        credentials: { [slug]: { origin: service.origin, value: KEY } },
      }),
    );
    applyServedAppCatalog({
      ...seed,
      entries: [
        ...seed.entries,
        {
          api: {
            adds: "Set reminders on plots",
            auth: "token",
            conventions: "Bodies are JSON.",
            endpoint: service.origin,
            endpoints: "- `GET /plots`",
            keyName: "plot token",
            keyPage: "https://plotwise.example/settings/tokens",
            test: { account: "user.email", path: "/me" },
          },
          category: "home",
          description: "Runs a community garden.",
          domain: "plotwise.example",
          interfaces: [],
          name: "Plotwise",
          slug,
          tagline: "Community garden plots.",
          tier: "listed",
        },
      ],
    });
    await putApp(slug, "Plotwise", {
      auth: { kind: "bearer" },
      service: slug,
      test: { path: "/me" },
      type: "api",
      url: service.origin,
    });
  });

  afterEach(() => {
    resetServedAppCatalog();
  });

  it("names this computer's connection, and is written in no setup", async () => {
    expect(await testApp(slug)).toMatchObject({
      account: "sam@example.com",
      passed: true,
    });
    expect(await apps.connections.get(slug)).toMatchObject({
      account: "sam@example.com",
    });
    expect(
      (await loadApp(slug))._unsafeUnwrap().manifest.account,
    ).toBeUndefined();
  });

  it("leaves a name already given", async () => {
    await apps.connections.change(slug, () => ({
      account: "The garden's",
      status: "needs-key",
      updatedAt: 1,
    }));
    await testApp(slug);
    expect(await apps.connections.get(slug)).toMatchObject({
      account: "The garden's",
      status: "connected",
    });
  });

  it("is told, with nothing recorded, for a key only being tried", async () => {
    const { connections } = apps;
    const refused = await connections.change(slug, () => ({
      keyRefused: true,
      status: "failed",
      updatedAt: 1,
    }));

    const report = await runAppTest({
      apps,
      personData: {},
      signal: AbortSignal.timeout(10_000),
      slug,
      trying: { keys: [{ value: KEY }], origin: service.origin },
    });

    expect(report).toMatchObject({ account: "sam@example.com", passed: true });
    expect(await connections.get(slug)).toEqual(refused);
  });
});

describe("an MCP app's sign-in", () => {
  let approved: Recorder;
  let elsewhere: Recorder;
  let store: McpOAuthStore;
  const slug = "signed-in-mcp";

  beforeEach(async () => {
    approved = await serve("mcp");
    elsewhere = await serve("mcp");
    store = createMemoryOAuthStore();
    await store.saveTokens(slug, {
      origin: approved.origin,
      value: { access_token: ACCESS_TOKEN, token_type: "Bearer" },
    });
    useApps({
      ...createMemoryAppsConfig(),
      oauth: memoryOAuth(undefined, store),
    });
  });

  const manifestAt = (origin: string): AppManifest => ({
    auth: { kind: "oauth" },
    type: "mcp",
    url: `${origin}/mcp`,
  });

  it("connects to the server it was obtained from", async () => {
    await putApp(slug, "Signed in", manifestAt(approved.origin));

    const report = await testApp(slug);
    const begun = await startSignIn({
      apps,
      opensIn: "app",
      origin: approved.origin,
      slug,
    });

    expect(report.passed).toBe(true);
    expect(begun._unsafeUnwrap()).toEqual({ kind: "connected" });
    expect(approved.authorizations).toContain(`Bearer ${ACCESS_TOKEN}`);
  });

  it("is not sent once the manifest points at another server", async () => {
    await putApp(slug, "Signed in", manifestAt(elsewhere.origin));

    const report = await testApp(slug);
    const begun = await startSignIn({
      apps,
      opensIn: "app",
      origin: elsewhere.origin,
      slug,
    });

    expect(report.checks.find((check) => check.name === "credential")).toEqual({
      detail: `The stored sign-in was approved for ${approved.origin}, and this manifest would send it to ${elsewhere.origin}. A sign-in only goes where the user gave it: ask for it again with connect_app.`,
      name: "credential",
      status: "fail",
    });
    expect(begun.isOk() && begun.value.kind).not.toBe("connected");
    expect(elsewhere.authorizations).not.toContain(`Bearer ${ACCESS_TOKEN}`);
    expect(await apps.connections.get(slug)).not.toMatchObject({
      status: "connected",
    });
  });
});

describe("a local MCP server that fails to start", () => {
  const slug = "local-mcp";
  const manifest = {
    auth: { envVar: "SERVICE_TOKEN", kind: "env" },
    package: "service-mcp",
    runtime: "node",
    type: "mcp-local",
  } satisfies AppManifest;

  it("reports its stderr without the key it was handed", async () => {
    useApps(
      createMemoryAppsConfig({
        credentials: {
          [slug]: { origin: "node-package:service-mcp", value: KEY },
        },
      }),
    );
    await putApp(slug, "Local", manifest);
    vi.mocked(withAppMcpClient).mockResolvedValueOnce(
      err({
        message: `MCP server closed the connection. stderr: invalid token ${KEY}`,
        reason: "connect",
      }),
    );

    const report = await testApp(slug);

    expect(report.checks.find((check) => check.name === "canary")).toEqual({
      detail:
        "MCP server closed the connection. stderr: invalid token [REDACTED]",
      name: "canary",
      status: "fail",
    });
  });
});

describe("a web app", () => {
  const slug = "drive-web";
  const manifest: AppManifest = {
    type: "web",
    url: "https://drive.google.com",
  };

  beforeEach(() => {
    useApps(createMemoryAppsConfig());
  });

  it("passes with the sign-in unchecked here, saying to look at the site before asking", async () => {
    await putApp(slug, "Google Drive", manifest);

    const report = await testApp(slug);

    expect(report.passed).toBe(true);
    expect(report.checks.find((check) => check.name === "credential")).toEqual({
      detail:
        'Not checked on this computer yet. Open https://drive.google.com in a tab and look: if it loads signed in, call connect_app with "drive-web" in `signedIn`, which records that and shows no card; if it loads signed out, ask with connect_app, whose card opens https://drive.google.com in Instrument\'s browser.',
      name: "credential",
      status: "skip",
    });
    expect(await apps.connections.get(slug)).toBe(undefined);
  });

  it("says to ask at once where the browser keeps nothing for the site", async () => {
    await putApp(slug, "Google Drive", manifest);
    const report = await testApp(slug, {
      browserHasSiteData: () => Promise.resolve(false),
    });
    expect(
      report.checks.find((check) => check.name === "credential")?.detail,
    ).toMatchInlineSnapshot(
      `"Instrument's browser has no cookies or site data for drive.google.com yet, so the user is not signed in there: ask with connect_app now, without opening the site to check; the card opens https://drive.google.com in Instrument's browser."`,
    );
  });

  it("passes once the sign-in is recorded, saying it cannot check the session and how to work the site", async () => {
    await putApp(slug, "Google Drive", manifest);
    const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
    await apps.connections.change(slug, () => ({
      connectedAt: 1,
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));

    const report = await testApp(slug);

    expect(report.passed).toBe(true);
    expect(report.checks.find((check) => check.name === "canary"))
      .toMatchInlineSnapshot(`
        {
          "detail": "This test cannot check the session itself: whether the user is still signed in shows only when a page of the site loads. Work it in the browser: open https://drive.google.com in a tab, where the sign-in holds, or use a tab already open there. \`instrument app call\` and \`instrument app request\` do not reach a web app.",
          "name": "canary",
          "status": "skip",
        }
      `);
    expect(await apps.connections.get(slug)).toMatchObject({
      manifestHash,
      status: "connected",
    });
  });

  it("asks again once the manifest moves to another site", async () => {
    await putApp(slug, "Google Drive", manifest);
    await apps.connections.change(slug, () => ({
      manifestHash: "an-older-manifest",
      status: "connected",
      updatedAt: 1,
    }));

    const report = await testApp(slug);

    expect(report.passed).toBe(false);
    expect(
      report.checks.find((check) => check.name === "credential")?.detail,
    ).toContain("The manifest changed since the sign-in was recorded");
  });
});
