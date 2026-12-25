import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { settleRecordsCopies } from "../local-records/held-copies";
import { newDeviceId } from "../records/device-id";
import { type SyncedOp } from "../synced-store/synced-record";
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
  type AppManifest,
  AppManifestSchema,
  AppSlugSchema,
} from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import {
  appFingerprint,
  appKey,
  appsStore,
  dropWaysLeftBehind,
  listApps,
  listWays,
  loadApp,
  localAppsStore,
  publishSignIn,
  readAppGuide,
  removeApp,
  setAppAccount,
  shareConnectedApp,
  signInsElsewhere,
  writeApp,
  writeAppGuide,
  writeAppIcon,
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

const OTHER = AppSlugSchema.parse("notes.team");
const OTHER_SETUP = {
  auth: { kind: "none" },
  type: "mcp",
  url: "https://team.example.com/mcp",
};
/** Before and after anything a test writes. */
const BEFORE = Date.now() - 3_600_000;
const AFTER = Date.now() + 3_600_000;

const addWay = (slug = NOTES_API, manifest: AppManifest = API) =>
  writeApp({ guide: "GET /me", manifest, name: "Notes", slug });

/** Adds a way and has it connect, which puts it in the workspace's store. */
async function connectWay(slug = NOTES_API, manifest: AppManifest = API) {
  await addWay(slug, manifest);
  await shareConnectedApp(slug);
}

/** Writes the workspace's store as another build, or another computer, does. */
const asAnother = async (ops: SyncedOp[]) => (await appsStore()).apply(ops);

const TOOLS_VALUE = {
  guide: "What the tools are for.",
  name: "Notes",
  setup: TOOLS,
};

/** The ways each app is listed with. */
async function listed() {
  const { apps: found } = await listApps();
  return Object.fromEntries(found.map(({ slug, ways }) => [slug, ways ?? []]));
}

const wayKeys = async () => [...(await appsStore()).entries("way/").keys()];

describe("a way's name", () => {
  it.each([
    ["linear.api", { app: "linear", way: "api" }],
    ["linear", { app: "linear" }],
  ])("reads %s", (slug, split) => {
    expect(splitWay(slug)).toEqual(split);
  });

  it.each<[string, AppManifest]>([
    ["notes.tools", AppManifestSchema.parse(TOOLS)],
    ["notes.api", AppManifestSchema.parse(TOOLS)],
    ["notes.site", API],
    ["notes.command", API],
    ["notes.phone", { command: "notes", type: "cli" }],
    ["plans.api", API],
  ])("can't be %s for the setup given", async (slug, manifest) => {
    await expect(addWay(AppSlugSchema.parse(slug), manifest)).rejects.toThrow();
    expect(await listWays()).toEqual([]);
  });

  it("can be any other id, on an API or a server", async () => {
    await addWay(OTHER, AppManifestSchema.parse(OTHER_SETUP));
    await addWay(AppSlugSchema.parse("notes.reports"));
    expect(await listed()).toEqual({ notes: ["reports", "team"] });
  });
});

describe("an app's key", () => {
  it("is not written when a way is added, connected, changed or taken out", async () => {
    const store = await appsStore();
    const read = async () => ({
      changed: store.changedAt(appKey(NOTES)),
      fingerprint: await appFingerprint(NOTES),
      value: JSON.stringify(store.get(appKey(NOTES))),
    });
    const before = await read();

    await connectWay();
    expect(await read()).toEqual(before);
    await writeAppGuide(NOTES_API, "GET /notes");
    await setAppAccount(NOTES_API, "sam@example.com");
    expect(await read()).toEqual(before);
    await removeApp(NOTES_API);
    expect(await read()).toEqual(before);
  });

  it("is rewritten whole by an earlier build without touching a way", async () => {
    await connectWay();
    const store = await appsStore();
    const before = JSON.stringify(store.get("way/notes.api"));

    await asAnother([
      {
        key: "app/notes",
        t: "set",
        value: { ...TOOLS_VALUE, guide: "Rewritten.", name: "My notes" },
      },
    ]);

    expect(JSON.stringify(store.get("way/notes.api"))).toBe(before);
    expect((await loadApp("notes.api"))._unsafeUnwrap()).toMatchObject({
      manifest: API,
      name: "My notes",
    });
  });
});

describe("an app's further ways", () => {
  it("are each loaded as an app is, with a guide of its own", async () => {
    await connectWay();
    await writeAppGuide(NOTES_API, "GET /notes");

    expect((await loadApp("notes.api"))._unsafeUnwrap()).toMatchObject({
      manifest: API,
      name: "Notes",
      slug: "notes.api",
    });
    expect(await readAppGuide(NOTES_API)).toBe("GET /notes\n");
    expect(await readAppGuide(NOTES)).toBe("What the tools are for.\n");
  });

  it("are both there when two computers each add one", async () => {
    await connectWay();
    await settleRecordsCopies();
    const other = await appsStore({
      device: newDeviceId(),
      rootDir: getWorkspaceConfig().rootDir,
    });
    await other.apply([
      { key: "way/notes.team", t: "set", value: { setup: OTHER_SETUP } },
    ]);
    await (await appsStore()).look();

    expect(await listed()).toEqual({ notes: ["api", "team"] });
  });

  it("keep what a newer build wrote beside what this one reads", async () => {
    await asAnother([
      {
        key: "way/notes.api",
        t: "set",
        value: { setup: { ...API, pace: "slow" }, tint: "teal" },
      },
    ]);
    await setAppAccount(NOTES_API, "sam@example.com");

    expect((await appsStore()).get("way/notes.api")).toEqual({
      setup: { ...API, account: "sam@example.com", pace: "slow" },
      tint: "teal",
    });
  });

  it("are none this build can't reach by what their id says", async () => {
    await asAnother([
      { key: "way/notes.site", t: "set", value: { setup: API } },
      { key: "way/notes.api", t: "set", value: { setup: OTHER_SETUP } },
    ]);
    expect(await listed()).toEqual({ notes: [] });
    expect(await wayKeys()).toHaveLength(2);
  });

  it("change by their own setup, never by the app's icon", async () => {
    await connectWay();
    const before = await appFingerprint(NOTES_API);
    await writeAppIcon(NOTES, { data: "PHN2Zy8+", fileName: "icon.svg" });
    expect(await appFingerprint(NOTES_API)).toBe(before);
    await setAppAccount(NOTES_API, "sam@example.com");
    expect(await appFingerprint(NOTES_API)).not.toBe(before);
  });

  it("are of the app's service, wherever that is changed", async () => {
    await connectWay();
    await writeAppSetup(NOTES, { ...TOOLS, service: "notes" });
    expect((await loadApp("notes.api"))._unsafeUnwrap().manifest).toEqual({
      ...API,
      service: "notes",
    });
    await setAppAccount(NOTES_API, "sam@example.com");
    expect((await appsStore()).get("way/notes.api")).not.toHaveProperty(
      "setup.service",
    );
  });

  it("go one at a time, or all with the app, each with every computer's sign-in", async () => {
    const other = newDeviceId();
    const standing = { status: "connected", updatedAt: 1 };
    const signIns = async () => [
      ...(await signInsElsewhere(getWorkspaceConfig().deviceId)).keys(),
    ];
    await connectWay();
    await connectWay(OTHER, AppManifestSchema.parse(OTHER_SETUP));
    for (const slug of ["notes", "notes.api", "notes.team"]) {
      await publishSignIn(other, slug, standing);
    }

    await removeApp(OTHER);
    expect(await listed()).toEqual({ notes: ["api"] });
    expect(await signIns()).toEqual(["notes", "notes.api"]);

    await removeApp(NOTES);
    expect(await listed()).toEqual({});
    expect(await wayKeys()).toEqual([]);
    expect(await signIns()).toEqual([]);
  });
});

describe("a way being set up", () => {
  it("waits on this computer until it connects, beside an app that has", async () => {
    await addWay();
    expect(await wayKeys()).toEqual([]);
    expect((await loadApp("notes.api"))._unsafeUnwrap().local).toBe(true);
    expect(await listed()).toEqual({ notes: ["api"] });

    await shareConnectedApp(NOTES_API);
    expect(await wayKeys()).toEqual(["way/notes.api"]);
    expect((await localAppsStore()).get("way/notes.api")).toBeUndefined();
    expect((await loadApp("notes.api"))._unsafeUnwrap()).not.toHaveProperty(
      "local",
    );
  });

  it("gives way to one another computer connected meanwhile", async () => {
    await addWay();
    const theirs = { setup: { ...API, account: "sam@example.com" } };
    await asAnother([{ key: "way/notes.api", t: "set", value: theirs }]);

    await shareConnectedApp(NOTES_API);

    expect((await appsStore()).get("way/notes.api")).toEqual(theirs);
    expect((await localAppsStore()).get("way/notes.api")).toBeUndefined();
  });

  it("takes along an app that waits too", async () => {
    await forgetApps();
    await writeApp({
      guide: "",
      manifest: AppManifestSchema.parse(TOOLS),
      name: "Notes",
      slug: NOTES,
    });
    await addWay();

    await shareConnectedApp(NOTES_API);

    const store = await appsStore();
    expect(store.get("app/notes")).toBeDefined();
    expect(store.get("way/notes.api")).toBeDefined();
  });
});

describe("a way of an app that was removed and set up again", () => {
  /** An earlier build takes the app out, which leaves its ways, and adds it again. */
  async function removeAndAdd(app = "notes", at = Date.now()) {
    await asAnother([{ at, key: `app/${app}`, t: "del" }]);
    await asAnother([{ key: `app/${app}`, t: "set", value: TOOLS_VALUE }]);
  }

  it("is not the new app's", async () => {
    await connectWay();
    await removeAndAdd();

    expect(await listed()).toEqual({ notes: [] });
    expect((await loadApp("notes.api")).isErr()).toBe(true);
    expect(await listWays()).toEqual([]);
  });

  // An app of its own: a removal stamped ahead outlasts the test that made it.
  it("is the new app's once added to it, the same setup included, after a removal by a clock that runs ahead", async () => {
    const api = AppSlugSchema.parse("ahead.api");
    await seedApp("ahead", TOOLS_VALUE);
    await connectWay(api);
    await removeAndAdd("ahead", AFTER);
    expect(await listed()).toEqual({ ahead: [], notes: [] });

    await connectWay(api);

    expect(await listed()).toEqual({ ahead: ["api"], notes: [] });
    expect(await wayKeys()).toEqual(["way/ahead.api"]);
  });

  it("is deleted, and one written since is left", async () => {
    await connectWay();
    await removeAndAdd();
    await connectWay(OTHER, AppManifestSchema.parse(OTHER_SETUP));

    await dropWaysLeftBehind();

    expect(await wayKeys()).toEqual(["way/notes.team"]);
  });

  it("is deleted as of when it was written, so a newer one from another computer stays", async () => {
    await seedApp("older", TOOLS_VALUE);
    await asAnother([
      { at: BEFORE, key: "way/older.api", t: "set", value: { setup: API } },
    ]);
    await removeAndAdd("older");
    await dropWaysLeftBehind();

    expect((await appsStore()).deletedAt("way/older.api")).toEqual(
      new Date(BEFORE + 1),
    );
  });
});

it("keeps a way whose app has not been read yet", async () => {
  await asAnother([{ key: "way/plans.api", t: "set", value: { setup: API } }]);
  await dropWaysLeftBehind();

  expect(await wayKeys()).toEqual(["way/plans.api"]);
  expect(await listWays()).toEqual([]);
});

describe("a way the app's own setup is on", () => {
  /** An earlier build puts the app itself on the API. */
  const move = () =>
    asAnother([
      { key: "app/notes", t: "set", value: { ...TOOLS_VALUE, setup: API } },
    ]);

  it("is the app, whatever is stored under the way's name", async () => {
    await connectWay();
    await move();

    expect(await listed()).toEqual({ notes: [] });
    expect((await loadApp("notes.api"))._unsafeUnwrap().slug).toBe("notes");
  });

  it("goes the next time the app is written", async () => {
    await connectWay();
    await move();
    await writeAppGuide(NOTES, "Changed.");

    expect(await wayKeys()).toEqual([]);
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
