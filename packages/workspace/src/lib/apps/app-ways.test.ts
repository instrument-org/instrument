import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { splitWay, waySlug } from "./app-ways";
import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "./catalog";
import { keyOrigins, unapprovedHosts } from "./credential-origin";
import {
  type ApiAppManifest,
  AppManifestSchema,
  AppSlugSchema,
} from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import {
  appKey,
  appsStore,
  listApps,
  loadApp,
  readAppGuide,
  readAppSetup,
  removeApp,
  writeApp,
  writeAppGuide,
  writeAppSetup,
} from "./store";

const { apps } = getWorkspaceConfig();
const NOTES = AppSlugSchema.parse("notes");
const NOTES_API = waySlug("notes", "api");
const TOOLS = {
  auth: { kind: "oauth" },
  type: "mcp",
  url: "https://mcp.example.com/mcp",
};
const API: ApiAppManifest = {
  auth: { kind: "bearer" },
  test: { path: "/me" },
  type: "api",
  url: "https://api.example.com/v1",
};

beforeEach(async () => {
  await forgetApps();
  await seedApp("notes", {
    guide: "What the tools are for.",
    name: "Notes",
    setup: TOOLS,
  });
});

afterEach(async () => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  resetServedAppCatalog();
  await forgetApps();
});

/** Everything the store has for the app, as another build would read it. */
async function stored() {
  return (await appsStore()).get(appKey(NOTES));
}

async function addApi() {
  await writeApp({
    guide: "GET /me",
    manifest: API,
    name: "Notes",
    slug: NOTES_API,
  });
}

describe("an app's further ways", () => {
  it.each([
    ["linear.api", { app: "linear", way: "api" }],
    ["linear", { app: "linear" }],
    ["linear-api", { app: "linear-api" }],
  ])("reads %s", (slug, split) => {
    expect(splitWay(slug)).toEqual(split);
  });

  it("puts a way in its app's own record, leaving what every build reads as it was", async () => {
    await addApi();

    expect(await stored()).toMatchInlineSnapshot(`
      {
        "guide": "What the tools are for.",
        "name": "Notes",
        "setup": {
          "auth": {
            "kind": "oauth",
          },
          "type": "mcp",
          "url": "https://mcp.example.com/mcp",
          "ways": {
            "api": {
              "auth": {
                "kind": "bearer",
              },
              "guide": "GET /me",
              "test": {
                "path": "/me",
              },
              "type": "api",
              "url": "https://api.example.com/v1",
            },
          },
        },
      }
    `);
    const { apps: listed } = await listApps();
    expect(listed.map(({ slug, ways }) => ({ slug, ways }))).toEqual([
      { slug: "notes", ways: ["api"] },
    ]);
  });

  it("loads a way as an app is loaded, with a guide of its own", async () => {
    await addApi();
    await writeAppGuide(NOTES_API, "GET /notes");

    expect((await loadApp("notes.api"))._unsafeUnwrap()).toMatchObject({
      manifest: API,
      name: "Notes",
      slug: "notes.api",
    });
    expect(await readAppGuide(NOTES_API)).toBe("GET /notes\n");
    expect(await readAppGuide(NOTES)).toBe("What the tools are for.\n");
  });

  it("keeps its ways when the app's own setup or guide is written", async () => {
    await addApi();
    await writeAppGuide(NOTES, "Changed.");
    await writeAppSetup(NOTES, {
      ...(await readAppSetup(NOTES)),
      url: "https://mcp.example.com/v2",
    });

    expect((await loadApp("notes.api")).isOk()).toBe(true);
  });

  it("takes one way out and leaves the app, and the app out with all of them", async () => {
    await addApi();
    await removeApp(NOTES_API);
    expect((await loadApp("notes")).isOk()).toBe(true);
    expect((await loadApp("notes.api")).isErr()).toBe(true);

    await addApi();
    await removeApp(NOTES);
    expect((await listApps()).apps).toEqual([]);
    expect((await loadApp("notes.api")).isErr()).toBe(true);
  });
});

describe("where an app's key may go", () => {
  const UPLOADS = "https://uploads.example.com";
  const own = "https://api.example.com";
  const named = { ...API, hosts: [UPLOADS] };

  const storing = (hosts?: string[]) => {
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: createMemoryAppsConfig({
        credentials: {
          notes: { origin: own, value: "k3y", ...(hosts && { hosts }) },
        },
      }),
    });
  };

  it("is not an address only the setup names, until the key is given for it", async () => {
    storing();
    expect(await keyOrigins("notes", named)).toEqual([own]);
    expect(await unapprovedHosts("notes", named)).toEqual([UPLOADS]);

    storing([UPLOADS]);
    expect(await keyOrigins("notes", named)).toEqual([own, UPLOADS]);
    expect(await unapprovedHosts("notes", named)).toEqual([]);
  });

  it("is no longer an address the setup stopped naming", async () => {
    storing([UPLOADS]);
    expect(await keyOrigins("notes", API)).toEqual([own]);
  });

  it("is an address the directory lists for the same API, and for no other", async () => {
    applyServedAppCatalog({
      entries: [
        ...getAppCatalog(),
        {
          authMethods: [{ label: "API key", type: "api_key" }],
          category: "home",
          description: "Keeps notes.",
          domain: "example.com",
          interfaces: [
            {
              auth: "api_key",
              endpoint: API.url,
              format: "openapi",
              hosts: [UPLOADS],
              name: "Notes API",
            },
          ],
          name: "Notes",
          slug: "notes",
          tagline: "Notes.",
          tier: "listed",
        },
      ],
      entriesHash: "stand-in",
      revision: new Date().toISOString(),
    });
    storing();
    expect(await keyOrigins("notes", API)).toEqual([own, UPLOADS]);
    expect(
      await keyOrigins("notes", { ...API, url: "https://elsewhere.example" }),
    ).toEqual(["https://elsewhere.example"]);
  });

  it.each(["http://uploads.example.com", "https://uploads.example.com/path"])(
    "refuses %s in a setup",
    (host) => {
      expect(
        AppManifestSchema.safeParse({ ...API, hosts: [host] }).success,
      ).toBe(false);
    },
  );
});
