import { type WorkspaceAppsConfig } from "../../types";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import fs from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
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
import { AbsolutePathSchema } from "../../schemas/paths";
import { type WorkspaceConfig } from "../../types";
import { settleRecordsCopies } from "../local-records/held-copies";
import { closeHeldStores } from "../synced-store/held-stores";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import { appEventOf } from "./changed";
import { forgetAccount, nameAppAccount, recordSiteSeen } from "./connection";
import { buildAppsContextText } from "./context";
import { namedAppAccounts } from "./elsewhere";
import { AppSlugSchema } from "./manifest";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "./memory-config";
import { appsStore, loadApp } from "./store";
import {
  memoryOAuth,
  memorySignInPages,
  startedSignIn,
} from "../../test/helpers/memory-sign-in-pages";
import { newDeviceId } from "../records/device-id";
import { NO_MODELS } from "../../test/helpers/no-models";

const slug = AppSlugSchema.parse("teamchat");
let server: http.Server;
let origin = "";
const previous = getWorkspaceConfig();
let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
const places = workspacePlaces();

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

const browser = memorySignInPages();

/** Goes on as the computer `on.config` is of, with the apps it has, once it has what the last one wrote. */
async function goOnAs(on: {
  apps: WorkspaceAppsConfig;
  config: WorkspaceConfig;
}) {
  await settleRecordsCopies();
  apps = on.apps;
  setWorkspaceConfig(on.config);
  await (await appsStore()).caughtUp();
}

/**
 * Another computer: its own machine folder, connection records and tokens, over
 * the workspace's one synced apps store. Two in one machine folder would each
 * take the other's files there for copies to bring up to date.
 */
async function onComputer() {
  const deviceId = newDeviceId();
  const machineDir = join(places.workspaceMachineDir, "computers", deviceId);
  await fs.mkdir(machineDir, { recursive: true });
  const store = createMemoryOAuthStore();
  await goOnAs({
    apps: {
      ...createMemoryAppsConfig(),
      oauth: memoryOAuth(browser.pages, store),
    },
    config: {
      ...previous,
      deviceId,
      workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
    },
  });
  return store;
}

async function signIn(account: string) {
  const { state } = await startedSignIn({ apps, slug });
  expect(await browser.comeBack({ code: account, state })).toMatchObject({
    kind: "connected",
  });
}

/** The app's row in what a chat starts with, as the agent reads it. */
async function row() {
  return (await buildAppsContextText({ apps, models: NO_MODELS }))
    .split("\n")
    .find((line) => line.startsWith("- "));
}

async function toldOnConnect() {
  return (await appEventOf(apps, slug, { event: "connected" })).account;
}

beforeEach(async () => {
  await seedApp(slug, {
    guide: "",
    name: "Teamchat",
    setup: { auth: { kind: "oauth" }, type: "mcp", url: `${origin}/mcp` },
  });
});
afterEach(async () => {
  await settleRecordsCopies();
  await closeHeldStores();
  await goOnAs({ apps: createMemoryAppsConfig(), config: previous });
  await forgetApps();
});

describe("the account an app is signed in as", () => {
  it("is not the last one's after signing in again, until it is named", async () => {
    const store = await onComputer();
    await signIn("work");
    await nameAppAccount(apps, slug, "Acme workspace");
    expect(await toldOnConnect()).toBe("Acme workspace");
    expect(await row()).toMatchInlineSnapshot(
      `"- teamchat (Teamchat, mcp): connected as Acme workspace, signed in from Instrument's browser, 1 tools"`,
    );

    // The sign-in is refused one day, and the person signs in as someone else.
    await store.clearTokens(slug);
    await signIn("club");

    expect(await toldOnConnect()).toBeUndefined();
    expect(await row()).toMatchInlineSnapshot(
      `"- teamchat (Teamchat, mcp, account not named on this computer, last named Acme workspace): connected, signed in from Instrument's browser, 1 tools"`,
    );
  });

  it("is each computer's own", async () => {
    await onComputer();
    await signIn("work");
    const first = { apps, config: getWorkspaceConfig() };
    await nameAppAccount(apps, slug, "Acme workspace");

    await onComputer();
    await signIn("club");
    expect(await toldOnConnect()).toBeUndefined();
    await nameAppAccount(apps, slug, "Book club");
    expect(await toldOnConnect()).toBe("Book club");
    // Reports take out the names on every computer.
    expect((await namedAppAccounts(apps)).toSorted()).toEqual([
      "Acme workspace",
      "Book club",
    ]);

    await goOnAs(first);
    expect(await toldOnConnect()).toBe("Acme workspace");
  });

  it("is not known after a new key", async () => {
    await onComputer();
    await signIn("work");
    await nameAppAccount(apps, slug, "Acme workspace");
    await forgetAccount(apps, slug);
    expect(await toldOnConnect()).toBeUndefined();
  });

  it("is a site's until it is seen signed out", async () => {
    await onComputer();
    const etsy = AppSlugSchema.parse("etsy");
    await seedApp(etsy, {
      name: "Etsy",
      setup: { type: "web", url: "https://www.etsy.com" },
    });
    const { manifest, manifestHash } = (await loadApp(etsy))._unsafeUnwrap();
    const see = (state: "signed-in" | "signed-out") =>
      recordSiteSeen(apps, etsy, { by: "chat", manifest, manifestHash, state });
    const account = async () =>
      (await appEventOf(apps, etsy, { event: "connected" })).account;

    await see("signed-in");
    await nameAppAccount(apps, etsy, "sam@example.com");
    await see("signed-in");
    expect(await account()).toBe("sam@example.com");

    await see("signed-out");
    await see("signed-in");
    expect(await account()).toBeUndefined();
  });

  it("is the one a web app's address opens, on every computer", async () => {
    await onComputer();
    const gmail = AppSlugSchema.parse("gmail");
    await seedApp(gmail, {
      name: "Gmail",
      setup: { type: "web", url: "https://mail.google.com/mail/u/0/" },
    });
    await nameAppAccount(apps, gmail, "sam@example.com");

    await onComputer();
    const { manifest, manifestHash } = (await loadApp(gmail))._unsafeUnwrap();
    await recordSiteSeen(apps, gmail, {
      by: "chat",
      manifest,
      manifestHash,
      state: "signed-in",
    });
    expect(
      (await appEventOf(apps, gmail, { event: "connected" })).account,
    ).toBe("sam@example.com");
  });
});
