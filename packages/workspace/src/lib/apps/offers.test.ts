import seed from "@instrument-org/directory/catalog-seed.json";
import { afterEach, describe, expect, it } from "vitest";

import { applyServedAppCatalog, resetServedAppCatalog } from "./catalog";
import { AppManifestSchema, AppSlugSchema } from "./manifest";
import { appOffers } from "./offers";

const TOOLS = {
  auth: { kind: "oauth" },
  type: "mcp",
  url: "https://mcp.example.com/mcp",
};
const API = {
  auth: { kind: "bearer" },
  test: { path: "/me" },
  type: "api",
  url: "https://api.example.com/v1",
};
const SITE = { type: "web", url: "https://example.com" };

const offered = (service: string, manifest: object) =>
  appOffers({
    manifest: AppManifestSchema.parse({ ...manifest, service }),
    slug: AppSlugSchema.parse(service),
  }).map(({ id, kind }) => `${id}: ${kind}`);

afterEach(resetServedAppCatalog);

describe("appOffers", () => {
  it.each([
    ["the key its server leaves work for", "asana", TOOLS, ["api: key"]],
    [
      "the direct sign-in and the key, on its site",
      "asana",
      SITE,
      ["tools: sign-in", "api: key"],
    ],
    [
      "nothing, on its site because the service refused its sign-in",
      "asana",
      { ...SITE, webChosen: true },
      [],
    ],
    ["nothing, on the key itself", "asana", API, []],
    ["only the key where nothing else signs in", "figma", SITE, ["api: key"]],
    ["nothing, on its site where only a key connects", "front", SITE, []],
    ["nothing where no key adds to the server", "linear", TOOLS, []],
    ["nothing for a service not listed", "example-notes", TOOLS, []],
  ])("offers %s", (_, service, manifest, expected) => {
    expect(offered(service, manifest)).toEqual(expected);
  });

  it("offers no key of a service whose terms bar a person's own", () => {
    applyServedAppCatalog({
      ...seed,
      entries: seed.entries.map((entry) =>
        entry.slug === "asana" ? { ...entry, barsUserKeys: true } : entry,
      ),
    });
    expect(offered("asana", SITE)).toEqual(["tools: sign-in"]);
  });

  it("names the key and what it adds", () => {
    expect(
      appOffers({
        manifest: AppManifestSchema.parse({ ...TOOLS, service: "asana" }),
        slug: AppSlugSchema.parse("asana"),
      }),
    ).toMatchInlineSnapshot(`
      [
        {
          "adds": "Attach files to tasks, add tags and duplicate tasks",
          "id": "api",
          "keyName": "personal access token",
          "kind": "key",
        },
      ]
    `);
  });
});
