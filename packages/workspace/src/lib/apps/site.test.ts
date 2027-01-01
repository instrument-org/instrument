import { describe, expect, it, onTestFinished } from "vitest";

import { stubPlatform } from "../../test/helpers/stub-platform";
import { type AppManifest } from "./manifest";
import { appHomeFor, appSiteFor, listedKeySite, ownApiSite } from "./site";

const cases: [
  string,
  string,
  AppManifest,
  string | undefined,
  string | undefined,
][] = [
  [
    "the bundled server for one of the Mac's own apps",
    "apple-notes",
    {
      auth: { kind: "none" },
      package: "apple-notes",
      runtime: "bundled",
      type: "mcp-local",
    },
    undefined,
    undefined,
  ],
  [
    "an npm server for one of the Mac's own apps",
    "apple-notes",
    {
      auth: { kind: "none" },
      package: "apple-notes-mcp",
      runtime: "node",
      type: "mcp-local",
    },
    undefined,
    undefined,
  ],
  [
    "a hosted server the directory lists",
    "figma",
    {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.figma.com/mcp",
    },
    "https://figma.com",
    "https://www.figma.com/files",
  ],
];

describe("appSiteFor and appHomeFor", () => {
  it.each(cases)("%s", (_, slug, manifest, site, home) => {
    // On a Mac, where one of its own apps has no site; off it the app is
    // iCloud's page.
    onTestFinished(stubPlatform("darwin"));
    expect(appSiteFor(slug, manifest)).toBe(site);
    expect(appHomeFor(slug, manifest)).toBe(home);
  });
});

describe("ownApiSite", () => {
  const api = (url: string) =>
    ({
      auth: { kind: "bearer" },
      test: { path: "/me" },
      type: "api",
      url,
    }) satisfies AppManifest;

  it.each<[string, AppManifest, string | undefined]>([
    [
      "the API's own host and port",
      api("http://localhost:9925/api/v1"),
      "http://localhost:9925",
    ],
    [
      "the folder a shared host serves it in",
      api("https://home.example.com/recipes/api"),
      "https://home.example.com/recipes",
    ],
    [
      "the root above a /rest/api",
      api("https://recipes.example.com/rest/api/2"),
      "https://recipes.example.com",
    ],
    [
      "the host beside an API's own",
      api("https://api.recipes.example.com/v1"),
      "https://recipes.example.com",
    ],
    [
      "none for an MCP server",
      {
        auth: { kind: "bearer" },
        type: "mcp",
        url: "https://recipes.example.com/mcp",
      },
      undefined,
    ],
    [
      "none for an app on this computer",
      { ...api("http://localhost:9925/api"), macApp: "com.example.Recipes" },
      undefined,
    ],
  ])("is %s", (_, manifest, site) => {
    expect(ownApiSite("recipe-box", manifest)).toBe(site);
  });

  it.each([
    ["https://git.example.com/api/v4", "https://git.example.com"],
    // On the service's own site, and on another domain of its vendor's.
    ["https://gitlab.com/api/v4", undefined],
    ["https://api.gitlab-static.net/v4", undefined],
  ])("for a service the directory lists, at %s is %s", (url, site) => {
    expect(ownApiSite("gitlab", api(url))).toBe(site);
  });
});

describe("listedKeySite", () => {
  const keyed = (type: "api" | "mcp", url: string): AppManifest =>
    type === "api"
      ? { auth: { kind: "bearer" }, test: { path: "/me" }, type, url }
      : { auth: { kind: "bearer" }, type, url };

  it.each<[string, string, AppManifest, string | undefined]>([
    [
      "the directory's site for a service with only a key beside it",
      "wrike",
      keyed("mcp", "https://mcp.wrike.com/v2"),
      "https://www.wrike.com/workspace.htm",
    ],
    [
      "the same for an API of its own that the directory does not list",
      "wrike",
      keyed("api", "https://www.wrike.com/api/v4"),
      "https://www.wrike.com/workspace.htm",
    ],
    [
      "none for a server of it at the person's own address",
      "firecrawl",
      keyed("mcp", "https://firecrawl.example.com/mcp"),
      undefined,
    ],
    [
      "none for a service with a sign-in of its own beside its key",
      "github",
      keyed("api", "https://api.github.com"),
      undefined,
    ],
  ])("is %s", (_, slug, manifest, site) => {
    expect(listedKeySite(slug, manifest)).toBe(site);
  });
});
