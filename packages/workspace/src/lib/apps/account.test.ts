import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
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

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appEventOf } from "./changed";
import { forgetAccount, nameAppAccount, recordSiteSeen } from "./connection";
import { buildAppsContextText } from "./context";
import { namedAppAccounts } from "./elsewhere";
import { AppSlugSchema } from "./manifest";
import { beginMcpOAuth, completeMcpOAuth } from "./mcp/oauth-flow";
import { type McpOAuthStore } from "./mcp/oauth-provider";
import { createMemoryAppsConfig } from "./memory-config";
import { loadApp } from "./store";
import { newDeviceId } from "../records/device-id";

const slug = AppSlugSchema.parse("teamchat");
let server: http.Server;
let origin = "";
const previous = getWorkspaceConfig();

beforeAll(async () => {
  server = http.createServer((req, res) => {
    void (async () => {
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      const path = new URL(req.url ?? "/", origin).pathname;
      if (path.startsWith("/.well-known/oauth-protected-resource")) {
        json(200, {
          authorization_servers: [origin],
          resource: `${origin}/mcp`,
        });
      } else if (path.startsWith("/.well-known/oauth-authorization-server")) {
        json(200, {
          authorization_endpoint: `${origin}/authorize`,
          code_challenge_methods_supported: ["S256"],
          issuer: origin,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          token_endpoint: `${origin}/token`,
          token_endpoint_auth_methods_supported: ["none"],
        });
      } else if (path === "/register") {
        json(201, { client_id: "c", redirect_uris: ["http://127.0.0.1:1/cb"] });
      } else if (path === "/token") {
        // The person picked an account on the service's own page: the code says which.
        const account = new URLSearchParams(body).get("code") ?? "";
        json(200, {
          access_token: account,
          refresh_token: `r-${account}`,
          token_type: "Bearer",
        });
      } else if (path === "/mcp") {
        const account = req.headers.authorization?.replace("Bearer ", "");
        if (!account) {
          json(401, {});
          return;
        }
        const mcp = new Server(
          { name: "teamchat", version: "1" },
          { capabilities: { tools: {} } },
        );
        mcp.setRequestHandler(ListToolsRequestSchema, () => ({
          tools: [
            {
              description: "Post a message.",
              inputSchema: { type: "object" as const },
              name: "post_message",
            },
          ],
        }));
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on("close", () => void transport.close());
        await mcp.connect(transport);
        await transport.handleRequest(
          req,
          res,
          body ? JSON.parse(body) : undefined,
        );
      } else {
        json(404, {});
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("no port");
  }
  origin = `http://127.0.0.1:${address.port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

function memoryStore(): McpOAuthStore {
  const kept: Record<string, unknown> = {};
  const get = (key: string) => () => Promise.resolve(kept[key] as never);
  const save = (key: string) => (_: string, value: unknown) => {
    kept[key] = value;
    return Promise.resolve();
  };
  const drop =
    (...keys: string[]) =>
    () => {
      for (const key of keys) {
        delete kept[key];
      }
      return Promise.resolve();
    };
  return {
    clearClientInformation: drop("client"),
    clearTokens: drop("tokens"),
    clearTransient: drop("state", "verifier"),
    getClientInformation: get("client"),
    getCodeVerifier: get("verifier"),
    getState: get("state"),
    getTokens: get("tokens"),
    saveClientInformation: save("client"),
    saveCodeVerifier: save("verifier"),
    saveState: save("state"),
    saveTokens: save("tokens"),
  };
}

/** Another computer: its own connection records and tokens, over the workspace's one synced apps store. */
function onComputer() {
  const store = memoryStore();
  const relay = (service: string) => `https://api.example/${service}`;
  setWorkspaceConfig({
    ...previous,
    deviceId: newDeviceId(),
    apps: {
      ...createMemoryAppsConfig(),
      oauth: {
        redirectUrl: () => "http://127.0.0.1:1/cb",
        relayRedirectUrl: relay,
        relayTokenUrl: relay,
        store,
      },
    },
  });
  return store;
}

async function signIn(store: McpOAuthStore, account: string) {
  const relay = (service: string) => `https://api.example/${service}`;
  const begun = (
    await beginMcpOAuth({
      redirectUrl: "http://127.0.0.1:1/cb",
      relayRedirectUrl: relay,
      relayTokenUrl: relay,
      slug,
      store,
    })
  )._unsafeUnwrap();
  if (begun.alreadyConnected) {
    throw new Error("already connected");
  }
  (
    await completeMcpOAuth({ code: account, state: begun.state })
  )._unsafeUnwrap();
}

/** The app's row in what a chat starts with, as the agent reads it. */
async function row() {
  return (await buildAppsContextText())
    .split("\n")
    .find((line) => line.startsWith("- "));
}

async function toldOnConnect() {
  return (await appEventOf(slug, { event: "connected" })).account;
}

beforeEach(async () => {
  await seedApp(slug, {
    guide: "",
    name: "Teamchat",
    setup: { auth: { kind: "oauth" }, type: "mcp", url: `${origin}/mcp` },
  });
});
afterEach(async () => {
  setWorkspaceConfig(previous);
  await forgetApps();
});

describe("the account an app is signed in as", () => {
  it("is not the last one's after signing in again, until it is named", async () => {
    const store = onComputer();
    await signIn(store, "work");
    await nameAppAccount(slug, "Acme workspace");
    expect(await toldOnConnect()).toBe("Acme workspace");
    expect(await row()).toMatchInlineSnapshot(
      `"- teamchat (Teamchat, mcp): connected as Acme workspace, signed in from Instrument's browser, 1 tools"`,
    );

    // The sign-in is refused one day, and the person signs in as someone else.
    await store.clearTokens(slug);
    await signIn(store, "club");

    expect(await toldOnConnect()).toBeUndefined();
    expect(await row()).toMatchInlineSnapshot(
      `"- teamchat (Teamchat, mcp, account not named on this computer, last named Acme workspace): connected, signed in from Instrument's browser, 1 tools"`,
    );
  });

  it("is each computer's own", async () => {
    await signIn(onComputer(), "work");
    const first = getWorkspaceConfig();
    await nameAppAccount(slug, "Acme workspace");

    const second = onComputer();
    await signIn(second, "club");
    expect(await toldOnConnect()).toBeUndefined();
    await nameAppAccount(slug, "Book club");
    expect(await toldOnConnect()).toBe("Book club");
    // Reports take out the names on every computer.
    expect((await namedAppAccounts()).toSorted()).toEqual([
      "Acme workspace",
      "Book club",
    ]);

    setWorkspaceConfig(first);
    expect(await toldOnConnect()).toBe("Acme workspace");
  });

  it("is not known after a new key", async () => {
    await signIn(onComputer(), "work");
    await nameAppAccount(slug, "Acme workspace");
    await forgetAccount(slug);
    expect(await toldOnConnect()).toBeUndefined();
  });

  it("is a site's until it is seen signed out", async () => {
    onComputer();
    const etsy = AppSlugSchema.parse("etsy");
    await seedApp(etsy, {
      name: "Etsy",
      setup: { type: "web", url: "https://www.etsy.com" },
    });
    const { manifest, manifestHash } = (await loadApp(etsy))._unsafeUnwrap();
    const see = (state: "signed-in" | "signed-out") =>
      recordSiteSeen(etsy, { by: "chat", manifest, manifestHash, state });
    const account = async () =>
      (await appEventOf(etsy, { event: "connected" })).account;

    await see("signed-in");
    await nameAppAccount(etsy, "sam@example.com");
    await see("signed-in");
    expect(await account()).toBe("sam@example.com");

    await see("signed-out");
    await see("signed-in");
    expect(await account()).toBeUndefined();
  });

  it("is the one a web app's address opens, on every computer", async () => {
    onComputer();
    const gmail = AppSlugSchema.parse("gmail");
    await seedApp(gmail, {
      name: "Gmail",
      setup: { type: "web", url: "https://mail.google.com/mail/u/0/" },
    });
    await nameAppAccount(gmail, "sam@example.com");

    onComputer();
    const { manifest, manifestHash } = (await loadApp(gmail))._unsafeUnwrap();
    await recordSiteSeen(gmail, {
      by: "chat",
      manifest,
      manifestHash,
      state: "signed-in",
    });
    expect((await appEventOf(gmail, { event: "connected" })).account).toBe(
      "sam@example.com",
    );
  });
});
