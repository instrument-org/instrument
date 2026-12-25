import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { waySlug } from "../apps/app-ways";
import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "../apps/catalog";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { loadApp } from "../apps/store";
import { setUpListedWay } from "../apps/way-offer";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { createAppCommand } from "./app";

// A request's address check resolves the host, so the suite answers DNS.
vi.mock("node:dns/promises", () => ({
  default: {
    lookup: vi.fn(() =>
      Promise.resolve([{ address: "93.184.216.34", family: 4 }]),
    ),
  },
}));

let chats = 0;
const { apps } = getWorkspaceConfig();
const KEY = { origin: "https://api.plotwise.example", value: "k3y-of-mine" };

beforeEach(async () => {
  await forgetApps();
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps: createMemoryAppsConfig({ credentials: { "plotwise.api": KEY } }),
  });
  applyServedAppCatalog({
    entries: [
      ...getAppCatalog(),
      {
        apiGuide: {
          conventions: "Bodies are JSON.",
          endpoints: "- `PUT /plots/<number>/reminder`",
          test: "/me",
        },
        authMethods: [{ label: "API token", type: "token" }],
        category: "home",
        description: "Runs a community garden.",
        domain: "plotwise.example",
        interfaces: [
          {
            auth: "none",
            endpoint: "https://mcp.plotwise.example/mcp",
            format: "mcp",
            name: "Plotwise MCP",
          },
          {
            auth: "token",
            endpoint: "https://api.plotwise.example",
            format: "openapi",
            keyName: "API token",
            keyPage: "https://plotwise.example/settings/tokens",
            name: "Plotwise API",
          },
        ],
        name: "Plotwise",
        slug: "plotwise",
        tagline: "Community garden plots.",
        tier: "listed",
      },
    ],
    entriesHash: "stand-in",
    revision: new Date().toISOString(),
  });
  await seedApp("plotwise", {
    guide: "The community garden.",
    name: "Plotwise",
    setup: {
      auth: { kind: "none" },
      service: "plotwise",
      type: "mcp",
      url: "https://mcp.plotwise.example/mcp",
    },
  });
  await connect("plotwise");
});

afterEach(async () => {
  vi.unstubAllGlobals();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  resetServedAppCatalog();
  await forgetApps();
});

async function connect(slug: string) {
  await getWorkspaceConfig().apps.connections.set(slug, {
    manifestHash: (await loadApp(slug))._unsafeUnwrap().manifestHash,
    status: "connected",
    updatedAt: 1,
  });
}

async function app(...args: string[]) {
  const chatId = ChatIdSchema.parse(`app-ways-${++chats}`);
  const sessionId = StoreId.newSessionId();
  knowChat(chatId);
  await chatFor(sessionId, chatId);
  return createAppCommand({ chatId, role: "chat", sessionId }).execute(
    args,
    createCommandContext({
      cwd: "/Users/me/chat",
      env: new Map<string, string>(),
      fs: new InMemoryFs(),
      stdin: EMPTY_BYTES,
    }),
  );
}

const API_FLAGS = [
  "--api",
  "https://api.plotwise.example",
  "--auth",
  "bearer",
  "--test",
  "/me",
];

describe("one app with several ways", () => {
  it("offers the API the directory lists when a request reaches for it", async () => {
    const result = await app("request", "plotwise", "PUT", "/plots/14");

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: "plotwise" is reached by its tools so far. Its API, not connected. Where the tools can't do the work, call connect_app with "plotwise.api": that sets it up and shows the user where to make the API token and paste it, with nothing for you to do first. It stays the same app.
      "
    `);
  });

  it("says how to add one the directory does not list", async () => {
    resetServedAppCatalog();
    const result = await app("request", "plotwise", "PUT", "/plots/14");

    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: "plotwise" is reached by its tools so far. Its API, where the service has one: \`instrument app new plotwise.api --api <base-url> --auth bearer --test /me\` adds it to this app, then connect_app asks for its key.
      "
    `);
  });

  it("sends a request by the API once the app has one, with the app's name", async () => {
    expect(await setUpListedWay("plotwise.api")).toBe(true);
    await connect("plotwise.api");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetchMock);

    const guide = await app("guide", "plotwise.api");
    expect(guide.stdout).toContain("PUT /plots/<number>/reminder");
    const first = await app("request", "plotwise", "PUT", "/plots/14/reminder");
    // The API's guide, not the tools', comes before the first request.
    expect(first.exitCode).toBe(3);
    expect(first.stderr).toContain("PUT /plots/<number>/reminder");
    expect(first.stderr).not.toContain("The community garden.");
    expect((await app("list")).stdout).toContain(
      "API (plotwise.api), connected",
    );
  });

  it("adds a way under the app's own name, and refuses one it has or misnames", async () => {
    const made = await app("new", "plotwise.api", ...API_FLAGS);
    expect(made.stderr).toBe("");
    expect((await loadApp("plotwise"))._unsafeUnwrap()).toMatchObject({
      name: "Plotwise",
      ways: ["api"],
    });

    for (const slug of ["plotwise.site", "plotwise.tools", "nowhere.api"]) {
      const refused = await app("new", slug, ...API_FLAGS);
      expect(refused.exitCode).not.toBe(0);
    }
  });

  it.each([
    ["plotwise.api", ["plotwise"]],
    ["plotwise.tools", ["plotwise.api"]],
    ["plotwise", []],
  ])("disconnects %s, leaving %j", async (named, left) => {
    await setUpListedWay("plotwise.api");
    await connect("plotwise.api");
    const updates = vi.spyOn(publisher, "publish");

    const result = await app("disconnect", named);

    expect(result.stdout).toContain(`Disconnected ${named}.`);
    expect(await getWorkspaceConfig().apps.storedFor()).toEqual(left);
    expect(
      updates.mock.calls.filter(([event]) => event === "app.updated"),
    ).toHaveLength(1);
    updates.mockRestore();
    // What is set up stays.
    expect((await loadApp("plotwise"))._unsafeUnwrap().ways).toEqual(["api"]);
  });

  it("adds an address without sending the key there", async () => {
    await setUpListedWay("plotwise.api");
    await connect("plotwise.api");
    const uploads = "https://uploads.plotwise.example";

    const added = await app("host", "plotwise", `${uploads}/photos`);

    expect(added.stdout).toMatchInlineSnapshot(`
      "Added https://uploads.plotwise.example. The key saved was given for the app's other addresses, so it goes to this one once the user gives it again: ask with connect_app naming "plotwise.api", saying in the reason that it is used at https://uploads.plotwise.example. Until then the app works as before.
      "
    `);
    const loaded = (await loadApp(waySlug("plotwise", "api")))._unsafeUnwrap();
    expect(loaded.manifest).toMatchObject({ hosts: [uploads] });
    // Naming it changes nothing the app is connected as.
    expect((await app("list")).stdout).toContain(
      "API (plotwise.api), connected",
    );
  });

  it("says when naming an account leaves two connections signed in as different ones", async () => {
    await setUpListedWay("plotwise.api");
    await connect("plotwise.api");
    const differ = "signed in as different accounts";

    const first = await app("account", "plotwise.api", "sam@example.com");
    expect(first.stderr).toBe("");
    expect(first.stdout).not.toContain(differ);
    const second = await app("account", "plotwise", "club@example.com");
    expect(second.stdout).toContain(differ);
  });
});
