import { type WorkspaceAppsConfig } from "../../types";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { stubPlatform } from "../../test/helpers/stub-platform";

import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "./catalog";
import seed from "@instrument-org/directory/catalog-seed.json";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { createMemoryAppsConfig } from "./memory-config";
import {
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
} from "./catalog-setups";
import {
  addWay,
  setUpAgainIfUnreachable,
  setUpFromDirectory,
  setUpSite,
  switchWayIn,
} from "./set-up";
import { lookupAppKeys } from "./credential-origin";
import { recordConnection } from "./connection";
import { appOffers } from "./offers";
import { webInsteadUrl } from "./site";
import { listWays, loadApp, readAppGuide } from "./store";
import { runAppTest } from "./test-app";
import { AppSlugSchema, manifestHash } from "./manifest";
import { wayReference } from "./way-reference";

// An open server is tested on the spot; here the test stands in for it.
vi.mock("./test-app", () => ({
  runAppTest: vi.fn(() => Promise.resolve({ checks: [], passed: true })),
}));

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

beforeEach(() => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps,
  });
});

afterEach(async () => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

async function manifestOf(slug: string) {
  return (await loadApp(slug))._unsafeUnwrap().manifest;
}

describe("setUpFromDirectory", () => {
  it("writes a sign-in app and leaves it waiting on the sign-in", async () => {
    expect(await setUpFromDirectory({ apps, slug: "linear" })).toEqual({
      kind: "set-up",
      slug: "linear",
    });
    expect(await manifestOf("linear")).toMatchObject({
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.linear.app/mcp",
    });
    expect((await apps.connections.get("linear"))?.status).toBe(
      "needs-sign-in",
    );
  });

  it("sets a service that signs in directly up on its site, with the sign-in left to add", async () => {
    expect(
      await setUpFromDirectory({ apps, way: "site", slug: "linear" }),
    ).toEqual({
      kind: "set-up",
      slug: "linear",
    });
    const manifest = await manifestOf("linear");
    expect(manifest).toEqual({
      service: "linear",
      type: "web",
      url: "https://linear.app",
    });
    expect(
      appOffers({ manifest, slug: AppSlugSchema.parse("linear") }),
    ).toEqual([{ id: "tools", kind: "sign-in" }]);
  });

  it("passes by an id whose setup cannot be read", async () => {
    await seedApp("sentry", { name: "Sentry", setup: { type: "mcp" } });

    expect(await setUpFromDirectory({ apps, slug: "sentry" })).toEqual({
      kind: "set-up",
      slug: "sentry-2",
    });
  });

  it("sets a second account up beside the first", async () => {
    await setUpFromDirectory({ apps, slug: "notion" });
    await recordConnection(apps, "notion", { status: "connected" });

    expect(await setUpFromDirectory({ apps, slug: "notion" })).toEqual({
      kind: "set-up",
      slug: "notion-2",
    });
  });

  it("starts another account's sign-in on the vendor's page for adding one", async () => {
    // Google Drive as a directory without Instrument's client serves it: a
    // web app whose vendor has a page for adding an account.
    applyServedAppCatalog({
      ...seed,
      entries: seed.entries.map((entry) =>
        entry.slug === "google-drive"
          ? {
              ...entry,
              interfaces: entry.interfaces.map((surface) =>
                "clientId" in surface
                  ? { ...surface, clientId: undefined }
                  : surface,
              ),
            }
          : entry,
      ),
    });
    onTestFinished(resetServedAppCatalog);
    await setUpFromDirectory({ apps, slug: "google-drive" });
    await recordConnection(apps, "google-drive", { status: "connected" });
    await setUpFromDirectory({ apps, slug: "google-drive" });

    expect(await manifestOf("google-drive")).toMatchObject({
      service: "google-drive",
      signIn: expect.stringContaining("/ServiceLogin?"),
    });
    expect(await manifestOf("google-drive-2")).toMatchObject({
      service: "google-drive",
      signIn: expect.stringContaining("/AddSession?"),
    });
  });

  it("opens an app set up here and not yet connected rather than setting up another", async () => {
    await setUpFromDirectory({ apps, slug: "notion" });

    expect(await setUpFromDirectory({ apps, slug: "notion" })).toEqual({
      kind: "set-up",
      slug: "notion",
    });
  });

  it("sets an app left from an older directory up afresh when the directory reaches the service another way", async () => {
    // Instacart as an older directory listed it: a server that signs in on
    // the spot, which it does not.
    await seedApp("instacart", {
      name: "Instacart",
      setup: {
        auth: { kind: "oauth" },
        service: "instacart",
        type: "mcp",
        url: "https://fig-mcp.instacart.com/mcp",
      },
    });
    await recordConnection(apps, "instacart", {
      error: "Incompatible auth server",
      status: "failed",
    });

    expect(await setUpFromDirectory({ apps, slug: "instacart" })).toEqual({
      kind: "set-up",
      slug: "instacart",
    });
    expect(await manifestOf("instacart")).toMatchObject({
      service: "instacart",
      type: "web",
      url: "https://www.instacart.com",
    });
    expect((await apps.connections.get("instacart"))?.status).toBe(
      "needs-sign-in",
    );
  });

  it("sets an app left from an older directory up again when its sign-in cannot start, and leaves one that can", async () => {
    await seedApp("instacart", {
      name: "Instacart",
      setup: {
        auth: { kind: "oauth" },
        service: "instacart",
        type: "mcp",
        url: "https://fig-mcp.instacart.com/mcp",
      },
    });
    await setUpFromDirectory({ apps, slug: "linear" });

    expect([
      await setUpAgainIfUnreachable(apps, AppSlugSchema.parse("instacart")),
      await setUpAgainIfUnreachable(apps, AppSlugSchema.parse("linear")),
    ]).toEqual([true, false]);
    expect((await manifestOf("instacart")).type).toBe("web");
    expect((await manifestOf("linear")).type).toBe("mcp");
  });

  it("sets a connected app up again, keeping its slug and account, when its sign-in cannot start", async () => {
    await seedApp("slack", {
      name: "Slack",
      setup: {
        account: "Team",
        auth: { kind: "oauth" },
        service: "slack",
        type: "mcp",
        url: "https://mcp.slack.com/mcp",
      },
    });
    await recordConnection(apps, AppSlugSchema.parse("slack"), {
      status: "connected",
    });

    expect(
      await setUpAgainIfUnreachable(apps, AppSlugSchema.parse("slack")),
    ).toBe(true);
    expect(await manifestOf("slack")).toMatchObject({
      account: "Team",
      type: "web",
    });
    expect((await loadApp("slack-2")).isErr()).toBe(true);
  });

  it("starts a web app's sign-in on the directory's sign-in page", async () => {
    await setUpFromDirectory({ apps, slug: "pagerduty" });

    expect(await manifestOf("pagerduty")).toMatchObject({
      signIn: "https://app.pagerduty.com/",
      type: "web",
      url: "https://www.pagerduty.com",
    });
  });

  it("connects a server that wants nothing by testing it", async () => {
    await setUpFromDirectory({ apps, slug: "drawio" });

    expect(vi.mocked(runAppTest)).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "drawio" }),
    );
  });

  it.each([
    // A Mac app a task drives has no folder to write.
    "apple-notes",
    "no-such-service",
  ])("hands %s to the agent", async (slug) => {
    // Off the Mac, Apple Notes is iCloud's page, which is set up here.
    onTestFinished(stubPlatform("darwin"));
    expect(await setUpFromDirectory({ apps, slug })).toEqual({ kind: "agent" });
  });
});

it("starts a package with the arguments its entry lists", async () => {
  applyServedAppCatalog({
    ...seed,
    entries: seed.entries.map((entry) =>
      entry.slug === "drafts"
        ? {
            ...entry,
            interfaces: entry.interfaces.map((surface) => ({
              ...surface,
              args: ["--read-only"],
            })),
          }
        : entry,
    ),
  });
  onTestFinished(resetServedAppCatalog);
  await setUpFromDirectory({ apps, slug: "drafts" });
  expect((await loadApp("drafts"))._unsafeUnwrap().manifest).toMatchObject({
    args: ["--read-only"],
    macApp: "com.agiletortoise.Drafts-OSX",
    package: "@agiletortoise/drafts-mcp-server",
  });
});

/**
 * GitHub as a directory that lists a sign-in beside its token serves it: a
 * hosted server signed in to with Instrument's own client.
 */
function serveGithubWithSignIn() {
  applyServedAppCatalog({
    ...seed,
    entries: seed.entries.map((entry) =>
      entry.slug === "github"
        ? {
            ...entry,
            interfaces: [
              {
                auth: "oauth-client",
                clientId: "instrument-client",
                endpoint: "https://api.githubcopilot.com/mcp/",
                format: "mcp",
                name: "GitHub MCP server",
                tokenExchange: "api",
              },
              ...entry.interfaces,
            ],
          }
        : entry,
    ),
  });
  onTestFinished(resetServedAppCatalog);
}

describe("a key beside the sign-in", () => {
  it("is offered only where the directory can set the key up alone", () => {
    const named = (slug: string) => {
      const entry = getAppCatalog().find(
        (candidate) => candidate.slug === slug,
      );
      return entry && directoryKeyWay(entry);
    };
    // Linear's key has no page to make it.
    expect(named("linear")).toBeUndefined();
    expect(named("github")).toEqual({ keyName: "token" });
  });

  it("is listed with the site and a chat as the other ways to connect", () => {
    // Day One's app beside its site is a Mac app.
    onTestFinished(stubPlatform("darwin"));
    const ids = (slug: string) => {
      const entry = getAppCatalog().find(
        (candidate) => candidate.slug === slug,
      );
      return entry && catalogOtherWays(entry).map((way) => way.id);
    };
    expect(ids("github")).toEqual(["token", "site", "agent"]);
    // Reached by a command first, which has no sign-in to stand beside.
    expect(ids("obsidian")).toEqual([]);
    // Signed in to on its site, with its app on this computer beside that.
    expect(ids("figma")).toEqual(["app", "agent"]);
    expect(ids("day-one")).toEqual(["app", "agent"]);
    // A site with nothing beside it but a chat.
    expect(ids("airbnb")).toEqual([]);
  });

  it("sets the app up on the key, and keeps it there on another Connect", async () => {
    serveGithubWithSignIn();
    await setUpFromDirectory({ apps, way: "token", slug: "github" });
    expect(await setUpFromDirectory({ apps, slug: "github" })).toEqual({
      kind: "set-up",
      slug: "github",
    });

    expect(await manifestOf("github")).toMatchObject({
      auth: { kind: "bearer" },
      type: "api",
      url: "https://api.github.com",
    });
    expect((await apps.connections.get("github"))?.status).toBe("needs-key");
  });

  it("moves an app between the sign-in and the key, keeping the key saved for it", async () => {
    serveGithubWithSignIn();
    apps = createMemoryAppsConfig({
      credentials: {
        github: { origin: "https://api.github.com", value: "github_pat_1" },
      },
    });
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps,
    });
    await setUpFromDirectory({ apps, slug: "github" });
    const github = AppSlugSchema.parse("github");
    expect((await manifestOf("github")).type).toBe("mcp");

    expect(await switchWayIn(apps, github, "token")).toBe(true);
    expect((await manifestOf("github")).type).toBe("api");
    expect((await apps.connections.get("github"))?.status).toBe("needs-key");

    expect(await switchWayIn(apps, github, "sign-in")).toBe(true);
    expect(await manifestOf("github")).toMatchObject({
      type: "mcp",
      url: "https://api.githubcopilot.com/mcp/",
    });
    expect((await apps.connections.get("github"))?.status).toBe(
      "needs-sign-in",
    );

    await switchWayIn(apps, github, "token");
    expect(
      (await lookupAppKeys(apps, "github", await manifestOf("github"))).kind,
    ).toBe("ok");
  });

  it("leaves an app that has connected as it is", async () => {
    serveGithubWithSignIn();
    await setUpFromDirectory({ apps, slug: "github" });
    await recordConnection(apps, "github", { status: "connected" });

    expect(
      await switchWayIn(apps, AppSlugSchema.parse("github"), "token"),
    ).toBe(false);
    expect((await manifestOf("github")).type).toBe("mcp");
  });
});

describe("addWay", () => {
  const MCP = "https://mcp.plotwise.example/mcp";
  const API = "https://api.plotwise.example";
  const KEYED = {
    adds: "Set reminders on plots",
    auth: "header:X-Plot-Token",
    conventions: "Bodies are JSON.",
    endpoint: API,
    endpoints: "- `PUT /plots/<number>/reminder`",
    keyName: "plot token",
    keyPage: "https://plotwise.example/settings/tokens",
    test: { account: "user.email", path: "/me" },
  };

  /** A made-up service with a hosted server, and whatever else a case gives it. */
  async function plotwise({
    connected = true,
    ...fields
  }: { connected?: boolean } & Record<string, unknown> = {}) {
    applyServedAppCatalog({
      ...seed,
      entries: [
        ...seed.entries,
        {
          authMethods: [{ label: "Sign in", type: "oauth2" }],
          category: "home",
          description: "Runs a community garden.",
          domain: "plotwise.example",
          interfaces: [
            {
              auth: "oauth",
              endpoint: MCP,
              format: "mcp",
              name: "Plotwise MCP",
            },
          ],
          name: "Plotwise",
          slug: "plotwise",
          tagline: "Community garden plots.",
          tier: "listed",
          ...fields,
        },
      ],
    });
    onTestFinished(resetServedAppCatalog);
    await seedApp("plotwise", {
      guide: "The garden on Elm Street.",
      name: "Plotwise",
      setup: {
        account: "Elm Street",
        auth: { kind: "oauth" },
        service: "plotwise",
        type: "mcp",
        url: MCP,
      },
    });
    if (connected) {
      await recordConnection(apps, "plotwise", { status: "connected" });
    }
  }

  async function standing(slug: string) {
    return (await apps.connections.get(slug))?.status;
  }

  it("adds the directory's API beside a connected app, leaving the app as it is", async () => {
    await plotwise({ api: KEYED });
    const before = (await loadApp("plotwise"))._unsafeUnwrap();

    expect(await addWay(apps, "plotwise", "api")).toEqual({
      kind: "ready",
      slug: "plotwise.api",
      wrote: true,
    });

    expect(await manifestOf("plotwise.api")).toEqual({
      auth: { header: "X-Plot-Token", kind: "header" },
      service: "plotwise",
      test: { path: "/me" },
      type: "api",
      url: API,
    });
    expect(await standing("plotwise.api")).toBe("needs-key");
    expect((await loadApp("plotwise"))._unsafeUnwrap()).toMatchObject({
      manifest: before.manifest,
      manifestHash: before.manifestHash,
    });
    expect(await standing("plotwise")).toBe("connected");
    expect(await addWay(apps, "plotwise", "api")).toEqual({
      kind: "ready",
      slug: "plotwise.api",
      wrote: false,
    });
  });

  it.each([
    [
      "the site it is worked on",
      { type: "web", url: "https://elm-street.plotwise.example/plots" },
    ],
    [
      "its own setup's",
      {
        auth: { kind: "oauth" },
        home: "https://elm-street.plotwise.example",
        type: "mcp",
        url: MCP,
      },
    ],
  ])(
    "keeps the person's own address of the service, from %s",
    async (_, setup) => {
      await plotwise({
        addresses: ["https://*.plotwise.example"],
        api: KEYED,
        home: "https://www.plotwise.example/start",
      });
      await seedApp("plotwise", {
        name: "Plotwise",
        setup: { ...setup, service: "plotwise" },
      });
      const id = setup.type === "web" ? "tools" : "api";
      await addWay(apps, "plotwise", id);

      expect(
        webInsteadUrl(`plotwise.${id}`, await manifestOf(`plotwise.${id}`)),
      ).toBe("https://elm-street.plotwise.example");
    },
  );

  it("hands over its guide with nothing a site alone would have", async () => {
    await setUpFromDirectory({ apps, slug: "asana", way: "site" });
    await recordConnection(apps, "asana", { status: "connected" });
    const guide = async () => readAppGuide(AppSlugSchema.parse("asana"));
    const alone = await guide();
    expect(alone).toContain(" call or request reaches it.");

    await addWay(apps, "asana", "tools");
    expect(await guide()).toBe(
      alone?.replace(" No `instrument app` call or request reaches it.", ""),
    );
  });

  it("reads an added API's reference from the directory as it stands", async () => {
    await plotwise({ api: KEYED });
    await addWay(apps, "plotwise", "api");
    const reference = async () =>
      wayReference((await loadApp("plotwise.api"))._unsafeUnwrap());
    expect(await reference()).toMatchInlineSnapshot(`
      "Its API is at https://api.plotwise.example: \`instrument app request plotwise GET /path\`, a body after the path: \`POST /path '<json>'\`.

      ## Endpoints

      - \`PUT /plots/<number>/reminder\`

      ## Conventions

      Bodies are JSON.
      "
    `);

    await plotwise({ api: { ...KEYED, endpoints: "- `GET /beds`" } });
    expect(await reference()).toContain("GET /beds");
  });

  it("makes the API the setup of an app that has connected nowhere, keeping its account", async () => {
    await plotwise({ api: KEYED, connected: false });

    expect(await addWay(apps, "plotwise", "api")).toEqual({
      kind: "ready",
      slug: "plotwise",
      wrote: true,
    });
    const app = (await loadApp("plotwise"))._unsafeUnwrap();
    expect(await listWays()).toEqual([]);
    expect(app.manifest).toMatchObject({ account: "Elm Street", url: API });
    expect(await readAppGuide(app.slug)).toContain(
      "PUT /plots/<number>/reminder",
    );
    expect(await standing("plotwise")).toBe("needs-key");
  });

  it("puts a way with an id of its own beside an app that has connected nowhere", async () => {
    await plotwise({ connected: false });
    const manifest = {
      auth: { kind: "bearer" as const },
      test: { path: "/me" },
      type: "api" as const,
      url: "https://stats.plotwise.example",
    };

    expect(await addWay(apps, "plotwise", "stats", { manifest })).toEqual({
      kind: "ready",
      slug: "plotwise.stats",
      wrote: true,
    });
    expect((await manifestOf("plotwise")).type).toBe("mcp");
  });

  it("takes the app itself for the way its own setup is", async () => {
    await plotwise();
    expect(await addWay(apps, "plotwise", "tools")).toEqual({
      kind: "ready",
      slug: "plotwise",
      wrote: false,
    });
  });

  it("refuses an address another connection of the app is at the same way", async () => {
    await plotwise({ api: KEYED });
    await addWay(apps, "plotwise", "api");

    expect(
      await addWay(apps, "plotwise", "stats", {
        manifest: await manifestOf("plotwise.api"),
      }),
    ).toMatchInlineSnapshot(`
      {
        "kind": "refused",
        "message": ""plotwise.api" is already set up at https://api.plotwise.example, so there is nothing to add: use it, or change it with \`instrument app setup plotwise.api\`.",
      }
    `);
  });

  it("leaves a connected way on the setup it has", async () => {
    await plotwise({ api: KEYED });
    await addWay(apps, "plotwise", "api");
    await recordConnection(apps, "plotwise.api", { status: "connected" });

    await plotwise({
      api: { ...KEYED, endpoint: "https://v2.plotwise.example" },
    });
    expect(await addWay(apps, "plotwise", "api")).toMatchObject({
      kind: "refused",
    });
    expect(await manifestOf("plotwise.api")).toMatchObject({ url: API });
  });

  it("adds an API at the address the service's server is at", async () => {
    await plotwise({
      api: { ...KEYED, endpoint: "https://mcp.plotwise.example" },
    });
    expect(await addWay(apps, "plotwise", "api")).toMatchObject({
      kind: "ready",
      slug: "plotwise.api",
    });
  });

  it("asks for no key where the service's terms bar it", async () => {
    await plotwise({ api: KEYED, barsUserKeys: true });
    expect(await addWay(apps, "plotwise", "api")).toMatchInlineSnapshot(`
      {
        "kind": "refused",
        "message": "Plotwise's terms bar asking people for a key to its API, so never ask the user for one. Only where they say they have a key and want it used: \`instrument app new plotwise.api --api <base-url> --auth bearer --test <path>\`, then connect_app with "plotwise.api".",
      }
    `);
    expect((await loadApp("plotwise.api")).isErr()).toBe(true);
  });

  it("says where the directory lists no such way", async () => {
    await plotwise();
    expect(await addWay(apps, "plotwise", "api")).toEqual({
      kind: "not-listed",
    });
  });

  it("tests a way that wants nothing of the person", async () => {
    await plotwise({
      interfaces: [
        { auth: "none", endpoint: MCP, format: "mcp", name: "Plotwise MCP" },
      ],
    });
    await seedApp("plotwise", {
      guide: "",
      name: "Plotwise",
      setup: {
        auth: { kind: "bearer" },
        service: "plotwise",
        test: { path: "/me" },
        type: "api",
        url: API,
      },
    });
    await addWay(apps, "plotwise", "tools");
    expect(vi.mocked(runAppTest)).toHaveBeenLastCalledWith(
      expect.objectContaining({ slug: "plotwise.tools" }),
    );
  });
});

describe("catalogEntryLocalServer", () => {
  it("says nothing for a way in whose setup cannot be built", () => {
    const [entry] = getAppCatalog();
    expect(
      entry &&
        catalogEntryLocalServer({
          ...entry,
          interfaces: [
            {
              auth: "query:token",
              endpoint: "http://127.0.0.1:41184/mcp",
              format: "mcp-app",
              name: "Local MCP server",
            },
          ],
          macBundleIds: ["com.example.notes"],
        }),
    ).toBeUndefined();
  });
});

describe("adding a service from the person's own address of it", () => {
  const STUDIO = "https://acme.sanity.studio";
  const address = `${STUDIO}/structure/post;1?token=abc`;

  it("sets the site up at that address's origin", async () => {
    await setUpFromDirectory({ apps, address, slug: "sanity", way: "site" });
    expect(await manifestOf("sanity")).toEqual({
      service: "sanity",
      type: "web",
      url: STUDIO,
    });
  });

  it("sets the site up at the directory's home from the service's own site", async () => {
    await setUpFromDirectory({
      apps,
      address: "https://www.sanity.io/docs",
      slug: "sanity",
      way: "site",
    });
    expect(await manifestOf("sanity")).toMatchObject({
      url: "https://www.sanity.io/manage",
    });
  });

  it("pins the connection to the same digest with that address or without, as builds that don't read it take it", () => {
    const setup = {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.sanity.io",
    };
    expect(manifestHash({ ...setup, home: STUDIO })).toBe(manifestHash(setup));
  });
});

describe("setUpSite", () => {
  it("writes a web app at a plain http address on the local network, with its port", async () => {
    expect(
      await setUpSite({
        apps,
        name: "Home Assistant",
        url: "http://homeassistant.local:8123/lovelace/0",
      }),
    ).toEqual({ slug: "home-assistant" });
    expect(await manifestOf("home-assistant")).toEqual({
      type: "web",
      url: "http://homeassistant.local:8123",
    });
  });

  it("writes a web app at the page's origin, named, waiting on a sign-in", async () => {
    expect(
      await setUpSite({
        apps,
        name: "G2",
        url: "https://www.g2.com/categories/crm",
      }),
    ).toEqual({ slug: "g2" });
    const app = (await loadApp("g2"))._unsafeUnwrap();
    expect({ manifest: app.manifest, name: app.name }).toMatchInlineSnapshot(`
      {
        "manifest": {
          "type": "web",
          "url": "https://www.g2.com",
        },
        "name": "G2",
      }
    `);
    expect((await apps.connections.get("g2"))?.status).toBe("needs-sign-in");
  });

  it.each([
    { name: "The Verge", slug: "the-verge" },
    { name: "Café Olé!", slug: "cafe-ole" },
    { name: "日本", slug: "site" },
    // The directory's own slug would make the app read as its service.
    { name: "Linear", slug: "linear-2" },
  ])("slugs $name as $slug", async ({ name, slug }) => {
    expect(
      await setUpSite({ apps, name, url: "https://example.com/" }),
    ).toEqual({
      slug,
    });
  });

  it("numbers a slug another app has", async () => {
    await setUpSite({ apps, name: "Acme", url: "https://acme.example/" });

    expect(
      await setUpSite({
        apps,
        name: "Acme",
        url: "https://shop.acme.example/",
      }),
    ).toEqual({ slug: "acme-2" });
  });

  it("takes up a web app already at the origin rather than adding another", async () => {
    await setUpSite({ apps, name: "Acme", url: "https://acme.example/" });
    await recordConnection(apps, "acme", { status: "declined" });

    expect(
      await setUpSite({
        apps,
        name: "Other",
        url: "https://acme.example/pricing",
      }),
    ).toEqual({ slug: "acme" });
    expect((await loadApp("acme"))._unsafeUnwrap().name).toBe("Acme");
    expect((await apps.connections.get("acme"))?.status).toBe("needs-sign-in");
  });
});
