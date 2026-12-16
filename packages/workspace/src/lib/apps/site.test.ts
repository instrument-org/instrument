import { describe, expect, it, onTestFinished } from "vitest";

import { stubPlatform } from "../../test/helpers/stub-platform";
import { type AppManifest } from "./manifest";
import { appHomeFor, appSiteFor } from "./site";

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
