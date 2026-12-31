import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { stubPlatform } from "../../test/helpers/stub-platform";

import {
  type AppCatalogEntry,
  type AppWay,
  applyServedAppCatalog,
  builtInAppCatalogRevision,
  catalogEntryCli,
  getAppCatalog,
  catalogEntryAppServer,
  resetServedAppCatalog,
} from "./catalog";
import seed from "@instrument-org/directory/catalog-seed.json";
import { type CatalogWayIn, catalogKeyWayIn, catalogWayIn } from "./way-in";
import { catalogWays } from "./ways";

/** A way as the id it is offered under and what it reaches. */
function reachOf(way: AppWay | undefined) {
  const reach = way?.reach;
  return {
    at:
      reach?.endpoint ??
      reach?.package ??
      reach?.bundleId ??
      reach?.storeId ??
      reach?.name,
    id: way?.id,
  };
}

/** What `catalogWayIn` reaches, under the id of the way that reaches it. */
function wayInReach(way: CatalogWayIn, entry: AppCatalogEntry) {
  switch (way.kind) {
    case "api": {
      return {
        at: way.endpoint,
        id: way.auth === "oauth" ? "sign-in" : "token",
      };
    }
    case "cli": {
      return { at: way.command, id: "cli" };
    }
    case "extension": {
      return { at: way.storeId, id: "extension" };
    }
    case "app-bundle":
    case "app-program":
    case "app-scripts":
    case "computer-settings": {
      return { at: way.bundleId, id: "app" };
    }
    case "local": {
      return { at: way.package, id: "server" };
    }
    case "mac-app": {
      return { at: way.bundleId, id: "mac-app" };
    }
    case "mcp": {
      return {
        at: way.endpoint,
        id:
          catalogEntryAppServer(entry)?.endpoint === way.endpoint
            ? "app"
            : way.auth === "none"
              ? "server"
              : way.auth === undefined || way.auth === "oauth"
                ? "sign-in"
                : "token",
      };
    }
    case "web": {
      return { at: way.url, id: "site" };
    }
  }
}

describe("catalogWays", () => {
  afterEach(resetServedAppCatalog);

  // Until setup goes by way, `catalogWayIn` decides how a service connects,
  // so the way offered first has to be the one it picks.
  it("offers first, for every entry, the way catalogWayIn reaches it", () => {
    const disagreeing = getAppCatalog().flatMap((entry) => {
      const first = reachOf(catalogWays(entry)[0]);
      const expected = wayInReach(catalogWayIn(entry), entry);
      return first.id === expected.id && first.at === expected.at
        ? []
        : [{ expected, first, slug: entry.slug }];
    });
    expect(disagreeing).toEqual([]);
  });

  // No seed entry signs in and lists a key until GitHub's sign-in client is
  // in the directory, so the entry is served with one.
  it("offers a token way where a key is listed beside a sign-in", () => {
    applyServedAppCatalog({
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
      entriesHash: "",
      revision: new Date(
        Date.parse(builtInAppCatalogRevision()) + 1000,
      ).toISOString(),
    });
    const github = getAppCatalog().find((entry) => entry.slug === "github");
    const keyWay = github && catalogKeyWayIn(github);
    expect(keyWay?.way.endpoint).toBe("https://api.github.com");
    expect(
      github && catalogWays(github).map((way) => [way.id, way.reach?.endpoint]),
    ).toEqual([
      ["sign-in", "https://api.githubcopilot.com/mcp/"],
      ["token", keyWay?.way.endpoint],
      ["site", "https://github.com"],
      ["agent", undefined],
    ]);
  });

  it("ends every entry's ways with the agent", () => {
    const last = new Set(
      getAppCatalog().map((entry) => catalogWays(entry).at(-1)?.id),
    );
    expect([...last]).toEqual(["agent"]);
  });

  // gh, stripe and vercel keep their sign-in in the Keychain, where the
  // agent's shell cannot reach it, so a command is a way only once written.
  it("reaches a command on this computer only where the entry writes the way", () => {
    const reachedByCommand = getAppCatalog().flatMap((entry) =>
      catalogEntryCli(entry) === undefined ? [] : [entry.slug],
    );
    expect(reachedByCommand).toEqual(["obsidian"]);
    expect(
      getAppCatalog().flatMap((entry) =>
        entry.ways === undefined &&
        catalogWays(entry).some((way) => way.reach?.format === "cli")
          ? [entry.slug]
          : [],
      ),
    ).toEqual([]);
  });

  // A newer directory can use a check or action this build has not met.
  it("reads a step it does not know as one the person confirms, keeping the entry", () => {
    const obsidian = seed.entries.find((entry) => entry.slug === "obsidian");
    expect(
      applyServedAppCatalog({
        entries: [
          {
            ...obsidian,
            ways: [
              {
                id: "cli",
                label: "Use the Obsidian app",
                line: "Through its command line.",
                reach: { format: "cli", name: "obsidian" },
                steps: [
                  {
                    action: { open: "https://obsidian.md/download" },
                    check: { app: "md.obsidian" },
                    on: ["mac", "visionos"],
                    text: "Install Obsidian.",
                  },
                  {
                    action: { openApp: "md.obsidian" },
                    check: { cookie: "obsidian.md" },
                    text: "Sign in.",
                  },
                  { action: { tap: "Register" }, text: "Register." },
                ],
              },
              { id: "broken", steps: [] },
            ],
          },
        ],
        entriesHash: "",
        revision: new Date(
          Date.parse(builtInAppCatalogRevision()) + 1000,
        ).toISOString(),
      }),
    ).toBe("used");
    const [entry] = getAppCatalog();
    expect(entry?.ways?.map((way) => way.id)).toEqual(["cli"]);
    expect(entry?.ways?.[0]?.steps).toEqual([
      {
        action: { open: "https://obsidian.md/download" },
        check: { app: "md.obsidian" },
        on: ["mac"],
        text: "Install Obsidian.",
      },
      { action: { confirm: true }, text: "Sign in." },
      { action: { confirm: true }, text: "Register." },
    ]);
  });

  // A newer directory can shape a step's lines in a way this build has not met.
  it("keeps a step whose lines for the other app it can't read, told by its one sentence", () => {
    const obsidian = seed.entries.find((entry) => entry.slug === "obsidian");
    const step = { action: { openApp: "md.obsidian" }, text: "Turn it on." };
    const lines = [{ detail: "At the bottom.", keys: ["⌘", ","], text: "Go" }];
    applyServedAppCatalog({
      entries: [
        {
          ...obsidian,
          ways: [
            {
              id: "cli",
              label: "Use the Obsidian app",
              line: "Through its command line.",
              reach: { format: "cli", name: "obsidian" },
              steps: [
                { ...step, inApp: lines },
                { ...step, inApp: [{ text: "Go" }, { picture: "pane.png" }] },
              ],
            },
          ],
        },
      ],
      entriesHash: "",
      revision: new Date(
        Date.parse(builtInAppCatalogRevision()) + 1000,
      ).toISOString(),
    });
    expect(getAppCatalog()[0]?.ways?.[0]?.steps).toEqual([
      { ...step, inApp: lines },
      step,
    ]);
  });
});

describe("an entry first reached through an app on this computer", () => {
  // A build that knows neither way reads such an entry as a website at its
  // maker's site, so it has to skip the entry.
  it("names the app as how it signs in, which builds before the way skip the entry for", () => {
    const shown = getAppCatalog()
      .filter((entry) => {
        const first = catalogWays(entry)[0];
        return first?.reach?.format === "cli" || first?.id === "app";
      })
      .filter(
        (entry) =>
          !entry.authMethods.some(
            // A Mac app's scripts are kept from older builds by `automation`,
            // a server that reads a key by `app_key`, one that is a download
            // by `app_bundle`, a computer's settings by `computer_settings`.
            (method) =>
              [
                "app",
                "app_bundle",
                "app_key",
                "automation",
                "computer_settings",
              ].includes(method.type),
          ),
      )
      .map((entry) => entry.slug);
    expect(shown).toEqual([]);
  });

  it("puts a package's steps before the go-ahead to run it", () => {
    const airmail = getAppCatalog().find((entry) => entry.slug === "airmail");
    const ways = airmail ? catalogWays(airmail) : [];
    expect(ways.map((way) => way.id)).toEqual(["server", "agent"]);
    expect(ways[0]?.steps).toMatchObject([
      { check: { app: "it.bloop.airmail2" } },
      { check: { answers: "http://127.0.0.1:9876/mcp/health" } },
      { action: { allowRun: true } },
    ]);
  });

  it("keeps the site of a service whose app on this computer is one of its other ways", () => {
    // Day One's app is a Mac app, an other way only there.
    onTestFinished(stubPlatform("darwin"));
    const dayOne = getAppCatalog().find((entry) => entry.slug === "day-one");
    expect(dayOne && catalogWays(dayOne).map((way) => way.id)).toEqual([
      "site",
      "app",
      "agent",
    ]);
  });

  it("offers the app after the entry's other ways where its interface says so", () => {
    const ids = (otherWay: boolean) => {
      applyServedAppCatalog({
        entries: seed.entries.map((entry) =>
          entry.slug === "figma"
            ? {
                ...entry,
                interfaces: entry.interfaces.map((surface) =>
                  surface.format === "mcp-app"
                    ? { ...surface, otherWay: otherWay || undefined }
                    : surface,
                ),
              }
            : entry,
        ),
        entriesHash: "",
        revision: new Date(
          Date.parse(builtInAppCatalogRevision()) + (otherWay ? 1000 : 2000),
        ).toISOString(),
      });
      const figma = getAppCatalog().find((entry) => entry.slug === "figma");
      return figma && catalogWays(figma).map((way) => way.id);
    };
    expect(ids(true)).toEqual(["site", "app", "agent"]);
    expect(ids(false)).toEqual(["app", "site", "agent"]);
  });
});
