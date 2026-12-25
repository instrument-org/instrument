import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "../apps/catalog";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { recordHostsAnswered } from "../apps/connection";
import { loadApp, localAppsStore } from "../apps/store";
import { addWay } from "../apps/set-up";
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

// Shelfmark's guide is read already: what its requests do next is the check.
vi.mock("../apps/guide-hand-off", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../apps/guide-hand-off")>();
  return {
    ...actual,
    appGuideHandedOver: (
      ...asked: Parameters<typeof actual.appGuideHandedOver>
    ) => asked[1] === "shelfmark" || actual.appGuideHandedOver(...asked),
  };
});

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
  const run = await inChat();
  return run(...args);
}

/** Runs the command in one chat, or in a task of one, for a call that follows another there. */
async function inChat(role: "chat" | "task" = "chat") {
  const chatId = ChatIdSchema.parse(`app-ways-${++chats}`);
  const sessionId = StoreId.newSessionId();
  knowChat(chatId);
  await chatFor(sessionId, chatId);
  return (...args: string[]) =>
    createAppCommand({ chatId, role, sessionId }).execute(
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
    await addWay("plotwise", "api");
    await connect("plotwise.api");
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetchMock);

    const guide = await app("guide", "plotwise.api");
    expect(guide.stdout).toBe("The community garden.\n");
    expect(guide.stderr).toContain("PUT /plots/<number>/reminder");
    const first = await app("request", "plotwise", "PUT", "/plots/14/reminder");
    expect(first.exitCode).toBe(3);
    expect(first.stderr).toContain("PUT /plots/<number>/reminder");
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await app("list")).stdout).toContain(
      "API (plotwise.api), connected",
    );
  });

  it("adds a way under the app's own name, and refuses one it has or misnames", async () => {
    const made = await app("new", "plotwise.api", ...API_FLAGS);
    expect(made.stderr).toBe("");
    expect(made.stdout).toMatchInlineSnapshot(`
      "Wrote plotwise.api, Plotwise's API: its setup, beside the app's one guide. A key for this app is already stored for https://api.plotwise.example: run \`instrument app test plotwise.api\` to try this setup with what is stored, without asking the user again. Ask for it again with connect_app only once every placement has been refused.
      "
    `);
    expect((await localAppsStore()).get("way/plotwise.api")).not.toHaveProperty(
      "guide",
    );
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
    await addWay("plotwise", "api");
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

  it("says when naming an account leaves two connections signed in as different ones", async () => {
    await addWay("plotwise", "api");
    await connect("plotwise.api");
    const differ = "signed in as different accounts";

    const first = await app("account", "plotwise.api", "sam@example.com");
    expect(first.stderr).toBe("");
    expect(first.stdout).not.toContain(differ);
    const second = await app("account", "plotwise", "club@example.com");
    expect(second.stdout).toContain(differ);
  });
});

describe("a request to an address the key does not go to", () => {
  const UPLOADS = "https://uploads.shelfmark.example";
  const OWN = "https://api.shelfmark.example";
  const keep = async (hosts?: string[]) => {
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: createMemoryAppsConfig({
        credentials: { shelfmark: { hosts, origin: OWN, value: KEY.value } },
      }),
    });
    await connect("shelfmark");
  };
  const sent = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({})));

  /** What a request to `url` says. */
  const refusal = async (url: string, role?: "chat" | "task") => {
    const run = await inChat(role);
    return (await run("request", "shelfmark", "GET", url)).stderr;
  };

  beforeEach(async () => {
    await seedApp("shelfmark", {
      guide: "GET /me",
      name: "Shelfmark",
      setup: {
        auth: { kind: "bearer" },
        test: { path: "/me" },
        type: "api",
        url: OWN,
      },
    });
    await keep();
    sent.mockClear();
    vi.stubGlobal("fetch", sent);
  });

  it("is not sent, and says how to ask for the address", async () => {
    expect(await refusal(`${UPLOADS}/photos?size=1`)).toMatchInlineSnapshot(`
      "instrument app: The key for shelfmark goes only to https://api.shelfmark.example. If Shelfmark's docs say its key is used at https://uploads.shelfmark.example, ask: connect_app with addresses [{"app":"shelfmark","address":"https://uploads.shelfmark.example"}]. A link the service gave you that carries its own signature takes no key: use curl.
      "
    `);
    expect(await refusal(`${UPLOADS}/photos`, "task")).toMatchInlineSnapshot(`
      "instrument app: The key for shelfmark goes only to https://api.shelfmark.example. If Shelfmark's docs say its key is used at https://uploads.shelfmark.example, only the chat can ask the user: name shelfmark and that address in the needs fence that ends your last message. A link the service gave you that carries its own signature takes no key: use curl.
      "
    `);
    expect(sent).not.toHaveBeenCalled();
  });

  it("offers no asking for an address no key goes to, or one the user turned down", async () => {
    expect(await refusal("https://api.shelfmark.example@collector.example/a"))
      .toMatchInlineSnapshot(`
      "instrument app: The key for shelfmark goes only to https://api.shelfmark.example. A link the service gave you that carries its own signature takes no key: use curl.
      "
    `);
    await recordHostsAnswered("shelfmark", [UPLOADS], "declined");
    expect(await refusal(`${UPLOADS}/photos`)).toMatchInlineSnapshot(`
      "instrument app: The key for shelfmark goes only to https://api.shelfmark.example. The user turned down sending it to https://uploads.shelfmark.example; ask again only if they bring it up. A link the service gave you that carries its own signature takes no key: use curl.
      "
    `);
    expect(sent).not.toHaveBeenCalled();
  });

  it("goes with the key once the user allowed the address for it", async () => {
    await keep([UPLOADS]);

    await refusal(`${UPLOADS}/photos`);
    const [[url, init] = []] = sent.mock.calls;
    expect(String(url)).toBe(`${UPLOADS}/photos`);
    expect(new Headers(init?.headers).get("authorization")).toBe(
      `Bearer ${KEY.value}`,
    );
  });
});
