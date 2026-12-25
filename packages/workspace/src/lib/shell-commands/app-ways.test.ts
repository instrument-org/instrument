import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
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
import { recordConnection, recordHostsAnswered } from "../apps/connection";
import { otherWays, reachFor } from "../apps/reach";
import { dispatch } from "../capabilities/dispatch";
import { capabilityContexts } from "../capabilities/context";
import { listWays, loadApp, localAppsStore } from "../apps/store";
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
async function inChat(role: "chat" | "task" = "chat", stdin?: string) {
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
        stdin: stdin === undefined ? EMPTY_BYTES : encodeUtf8ToBytes(stdin),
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
      "instrument app: "plotwise" has no API connected.
      Connected: its tools (\`instrument app tools plotwise\`).
      To add its API: connect_app with "plotwise.api", with nothing to set up first; the user makes an API token and pastes it.
      "
    `);
  });

  it("says how to add one the directory does not list", async () => {
    resetServedAppCatalog();
    const result = await app("request", "plotwise", "PUT", "/plots/14");

    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: "plotwise" has no API connected.
      Connected: its tools (\`instrument app tools plotwise\`).
      Also: https://plotwise.example in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site plotwise signed-in\` or \`signed-out\`.
      Where the service has an API the work needs: \`instrument app new plotwise.api --api <base-url> --auth bearer --test <path>\`, then connect_app with "plotwise.api".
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

  it("ends a listing of its tools with what else reaches the service", async () => {
    const plotwise = (await loadApp("plotwise"))._unsafeUnwrap();
    const beside = {
      nothing: await otherWays(plotwise, "chat"),
      nothingInTask: await otherWays(plotwise, "task"),
    };
    await addWay("plotwise", "api");
    await connect("plotwise.api");
    const connected = await otherWays(plotwise, "chat");
    const api = (await loadApp("plotwise.api"))._unsafeUnwrap();
    const toItsApi = await otherWays(api, "chat");
    await recordConnection("plotwise.api", { status: "declined" });

    expect({
      ...beside,
      connected,
      declined: await otherWays(plotwise, "chat"),
      toItsApi,
    }).toMatchInlineSnapshot(`
      {
        "connected": "What these tools do not cover:
      - Plotwise's API, connected: \`instrument app request plotwise GET /path\`.
      ",
        "declined": "What these tools do not cover:
      - Plotwise's API: the user turned it down. Ask again only if they bring it up.
      ",
        "nothing": "What these tools do not cover:
      - Plotwise's API, not connected. Call connect_app with "plotwise.api", with nothing to set up first; the user makes an API token and pastes it.
      ",
        "nothingInTask": "What these tools do not cover:
      - Plotwise's API, not connected. Name "plotwise.api" in the needs fence that ends your last message.
      ",
        "toItsApi": "What this API does not cover:
      - Plotwise's tools, connected: \`instrument app tools plotwise\`.
      ",
      }
    `);
  });

  it("sends a full address by the connection whose key goes there", async () => {
    await addWay("plotwise", "api");
    await connect("plotwise.api");
    await app(
      "new",
      "plotwise.reports",
      "--api",
      "https://reports.plotwise.example",
      "--test",
      "/me",
    );
    await connect("plotwise.reports");
    const by = async (url?: string) => {
      const found = await reachFor("plotwise", "api", { role: "chat", url });
      return "refused" in found ? found.refused : found.slug;
    };

    expect(await by()).toBe("plotwise.api");
    expect(await by("https://reports.plotwise.example/v1/plots")).toBe(
      "plotwise.reports",
    );
    // An address no key goes to is the usual connection's to refuse.
    expect(await by("https://collector.example/")).toBe("plotwise.api");
  });

  it("keeps an app off the setup a connected way of it is on, whose key would go", async () => {
    await addWay("plotwise", "api");
    await recordConnection("plotwise.api", { status: "connected" });
    const api = `type: api\nurl: ${KEY.origin}\nauth: { kind: bearer }\ntest: { path: /me }\n`;

    const set = await (await inChat("chat", api))("setup", "plotwise");
    const made = await app(
      "new",
      "plotwise",
      "--name",
      "Plotwise",
      "--force",
      ...API_FLAGS,
    );

    expect(set.stderr).toMatchInlineSnapshot(`
      "instrument app: "plotwise.api" is already set up at https://api.plotwise.example, so there is nothing to add: use it, or change it with \`instrument app setup plotwise.api\`.
      "
    `);
    expect(made.stderr).toBe(set.stderr);
    expect((await loadApp("plotwise"))._unsafeUnwrap().manifest.type).toBe(
      "mcp",
    );
    expect(await getWorkspaceConfig().apps.storedFor()).toContain(
      "plotwise.api",
    );
  });

  it("refuses a second connection at the address of one there is", async () => {
    await addWay("plotwise", "api");

    const again = await app("new", "plotwise.reports", ...API_FLAGS);

    expect(again.stderr).toMatchInlineSnapshot(`
      "instrument app: "plotwise.api" is already set up at https://api.plotwise.example, so there is nothing to add: use it, or change it with \`instrument app setup plotwise.api\`.
      "
    `);
    expect((await loadApp("plotwise.reports")).isErr()).toBe(true);
  });

  it("lists an app as connected by any of its connections, each with its own standing", async () => {
    await addWay("plotwise", "api");
    await connect("plotwise.api");
    await app("account", "plotwise.api", "sam@example.com");
    await recordConnection("plotwise", { status: "needs-sign-in" });

    const answer = await dispatch(
      "apps.list",
      {},
      capabilityContexts(
        {
          chatId: ChatIdSchema.parse(`app-ways-${++chats}`),
          role: "chat",
          sessionId: StoreId.newSessionId(),
        },
        "script",
      )(),
    );

    expect("output" in answer && answer.output).toMatchObject({
      apps: [
        {
          account: "sam@example.com",
          connected: true,
          connections: [
            { connected: false, slug: "plotwise" },
            {
              account: "sam@example.com",
              connected: true,
              slug: "plotwise.api",
            },
          ],
          slug: "plotwise",
        },
      ],
    });
  });

  it("sets an API up by hand with the check and headers the directory has for it", async () => {
    applyServedAppCatalog({
      entries: [
        ...getAppCatalog().filter(({ slug }) => slug !== "plotwise"),
        {
          api: {
            adds: "Set reminders on plots",
            auth: "bearer",
            conventions: "Bodies are JSON.",
            endpoint: "https://api.plotwise.example",
            endpoints: "- `POST /query`",
            headers: { "Plotwise-Version": "2026-01" },
            keyName: "API token",
            keyPage: "https://plotwise.example/settings/tokens",
            test: { body: { query: "{ me }" }, method: "POST", path: "/query" },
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
          ],
          name: "Plotwise",
          slug: "plotwise",
          tagline: "Community garden plots.",
          tier: "listed",
        },
      ],
      entriesHash: "with-its-api",
      revision: new Date().toISOString(),
    });

    const made = await app(
      "new",
      "plotwise.api",
      "--api",
      "https://api.plotwise.example",
    );

    expect(made.stderr).toBe("");
    expect(
      (await loadApp("plotwise.api"))._unsafeUnwrap().manifest,
    ).toMatchObject({
      headers: { "Plotwise-Version": "2026-01" },
      test: { body: '{"query":"{ me }"}', method: "POST", path: "/query" },
    });
    expect((await app("catalog", "plotwise")).stdout).toContain(
      'its API as well: set reminders on plots. connect_app with "plotwise.api"',
    );
  });

  it("prints the terms with an API set up by hand for a service that bars asking for its key", async () => {
    await seedApp("airtable", {
      name: "Airtable",
      setup: {
        auth: { kind: "oauth" },
        service: "airtable",
        type: "mcp",
        url: "https://mcp.airtable.com/mcp",
      },
    });

    const made = await app(
      "new",
      "airtable.api",
      "--api",
      "https://api.airtable.com/v0",
      "--test",
      "/meta/whoami",
    );

    expect(made.stdout).toMatchInlineSnapshot(`
      "Wrote airtable.api, Airtable's API: its setup, beside the app's one guide. What its requests take belongs in the app's guide: \`instrument app guide airtable\` prints it, and the same with the whole guide on stdin writes it. Airtable's terms bar asking people for a key to its API: go on only where the user said they have one and want it used. Ask the user for the key with connect_app: what they save is tested then, and the note says whether it works.
      "
    `);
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
    expect(await listWays()).toMatchObject([
      { name: "Plotwise", slug: "plotwise.api" },
    ]);

    const refused = [];
    for (const slug of ["plotwise.site", "plotwise.tools", "nowhere.api"]) {
      refused.push((await app("new", slug, ...API_FLAGS)).stderr);
    }
    expect(refused).toMatchInlineSnapshot(`
      [
        "instrument app: an app's site and its command are not set up under its name with a dot: plotwise.api is for its API (--api) and plotwise.tools for a server's tools (--mcp or --local). For its site, connect_app with "plotwise.site".
      ",
        "instrument app: "plotwise.tools" names the app's tools, and this line sets up its api: name it plotwise.api.
      ",
        "instrument app: "nowhere.api" goes beside the app "nowhere", and no app is "nowhere". Give this line "nowhere" and --name '<Name>', and it is the app.
      ",
      ]
    `);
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
    expect((await listWays()).map(({ slug }) => slug)).toEqual([
      "plotwise.api",
    ]);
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
