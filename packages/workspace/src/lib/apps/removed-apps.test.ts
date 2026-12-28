import { type WorkspaceAppsConfig } from "../../types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { settleRecordsCopies } from "../local-records/held-copies";
import { newDeviceId } from "../records/device-id";
import { SyncedStoreBehindError } from "../synced-store/synced-store";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import {
  type AppConnection,
  forgetAppsAsRemoved,
  forgetRemovedApps,
} from "./connection";
import { AppManifestSchema, AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { type StoredAppKey } from "./origin-bound";
import {
  appKey,
  appsStore,
  localAppsStore,
  publishSignIn,
  writeApp,
} from "./store";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
const SETUP = {
  auth: { kind: "bearer" },
  test: { path: "/me" },
  type: "api",
  url: "https://api.example.com/v1",
};
/** Before and after any removal a test makes. */
const BEFORE = Date.now() - 3_600_000;
const AFTER = Date.now() + 3_600_000;

const key = (savedAt?: number): StoredAppKey => ({
  origin: "https://api.example.com",
  ...(savedAt !== undefined && { savedAt }),
  value: "k3y",
});
const connected = (connectedAt?: number): AppConnection => ({
  ...(connectedAt !== undefined && { connectedAt }),
  status: "connected",
  updatedAt: AFTER,
});

beforeEach(async () => {
  await forgetApps();
  // The removals the tests before this one made are dealt with.
  await forgetRemovedApps(apps);
});

afterEach(async () => {
  vi.restoreAllMocks();
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

/** What this computer stores, by slug. */
async function storing({
  connections = {},
  credentials = {},
}: {
  connections?: Record<string, AppConnection>;
  credentials?: Record<string, StoredAppKey | StoredAppKey[]>;
}) {
  apps = createMemoryAppsConfig({ credentials });
  for (const [slug, connection] of Object.entries(connections)) {
    await apps.connections.change(slug, () => connection);
  }
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
}

const storedFor = async () => (await apps.storedFor()).toSorted();

const add = (slug: string) => seedApp(slug, { name: slug, setup: SETUP });

/** Another computer takes the app out of the workspace. */
async function remove(slug: string) {
  await (
    await appsStore()
  ).apply([{ key: appKey(AppSlugSchema.parse(slug)), t: "del" }]);
}

/** As a computer that has never looked for removed apps. */
async function neverLooked() {
  const local = await localAppsStore();
  await local.apply(
    [...local.entries().keys()].map((each) => ({ key: each, t: "del" })),
  );
}

describe("what a computer stores for an app another one removed", () => {
  it("goes with the app, dated or not, leaving every other app's", async () => {
    await add("notes");
    await add("notes-2");
    await storing({
      connections: { notes: connected(), "notes-2": connected() },
      credentials: {
        notes: [key(), { ...key(AFTER), label: "Second" }],
        "notes-2": key(BEFORE),
      },
    });
    const { deviceId } = workspacePlaces();
    await publishSignIn(deviceId, "notes", connected());
    await remove("notes");

    expect(await forgetRemovedApps(apps)).toEqual([
      { count: 1, slug: "notes" },
    ]);

    expect(await storedFor()).toEqual(["notes-2"]);
    expect(
      (await appsStore()).get(`sign-in/${deviceId}/notes`),
    ).toBeUndefined();
  });

  it("goes on a computer's first look, for a removal made before it", async () => {
    await add("notes");
    await storing({ credentials: { notes: key(BEFORE) } });
    await remove("notes");
    await neverLooked();

    await forgetRemovedApps(apps);

    expect(await storedFor()).toEqual([]);
  });

  it("goes where it is older than the removal, once the app is set up again", async () => {
    await add("notes");
    await storing({
      connections: { notes: connected(BEFORE) },
      credentials: { notes: key(BEFORE) },
    });
    await remove("notes");
    await add("notes");

    await forgetRemovedApps(apps);

    expect(await storedFor()).toEqual([]);
  });
});

describe("what a computer stores for an app's further ways", () => {
  const addWay = async (name: string) =>
    (await appsStore()).apply([
      { key: appKey(name), t: "set", value: { setup: SETUP } },
    ]);
  const addTools = () =>
    seedApp("notes", {
      name: "Notes",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.example.com/mcp",
      },
    });

  it("goes with the app, said once, where an earlier build left the ways there", async () => {
    await addTools();
    await addWay("notes.api");
    await storing({
      connections: { notes: connected() },
      credentials: { "notes.api": key(), "notes-2.api": key() },
    });
    await remove("notes");

    expect(await forgetRemovedApps(apps)).toEqual([
      { count: 2, slug: "notes" },
    ]);

    expect(await storedFor()).toEqual(["notes-2.api"]);
    expect((await appsStore()).get("way/notes.api")).toBeUndefined();
  });

  it("goes with one way, and leaves the app's own and the others'", async () => {
    await addTools();
    await addWay("notes.api");
    await addWay("notes.team");
    await storing({
      connections: { notes: connected() },
      credentials: { "notes.api": key(AFTER), "notes.team": key(BEFORE) },
    });
    await remove("notes.api");

    expect(await forgetRemovedApps(apps)).toEqual([
      { count: 1, slug: "notes.api" },
    ]);

    expect(await storedFor()).toEqual(["notes", "notes.team"]);
  });

  it("stays when given since the app was removed, for the way added again", async () => {
    await addTools();
    await addWay("notes.api");
    await remove("notes");
    await addTools();
    await storing({ credentials: { "notes.api": key(AFTER) } });
    await writeApp({
      guide: "",
      manifest: AppManifestSchema.parse(SETUP),
      name: "Notes",
      slug: AppSlugSchema.parse("notes.api"),
    });

    await forgetRemovedApps(apps);
    await forgetRemovedApps(apps);

    expect(await storedFor()).toEqual(["notes.api"]);
  });
});

describe("what a computer keeps", () => {
  it.each<[string, Parameters<typeof storing>[0]]>([
    ["a key saved since", { credentials: { notes: key(AFTER) } }],
    ["a key with no date", { credentials: { notes: key() } }],
    [
      "several keys, one with no date",
      {
        credentials: {
          notes: [key(BEFORE), { ...key(), label: "Second" }],
        },
      },
    ],
    [
      "a sign-in made since beside an older key",
      {
        connections: { notes: connected(AFTER) },
        credentials: { notes: key(BEFORE) },
      },
    ],
    ["a sign-in with no date", { connections: { notes: connected() } }],
  ])("is %s, for an app set up again", async (_name, stored) => {
    await add("notes");
    await storing(stored);
    await remove("notes");
    await add("notes");

    expect(await forgetRemovedApps(apps)).toEqual([]);

    expect(await storedFor()).toEqual(["notes"]);
  });

  it("is what an app waiting on this computer alone was given", async () => {
    await add("notes");
    await remove("notes");
    await writeApp({
      guide: "",
      manifest: AppManifestSchema.parse(SETUP),
      name: "Notes",
      slug: AppSlugSchema.parse("notes"),
    });
    await storing({ credentials: { notes: key(AFTER) } });

    await forgetRemovedApps(apps);

    expect(await storedFor()).toEqual(["notes"]);
  });

  it("is everything an app it has holds, on its first look", async () => {
    await add("notes");
    await storing({ credentials: { notes: key(BEFORE) } });
    await remove("notes");
    await add("notes");
    await neverLooked();

    await forgetRemovedApps(apps);
    expect(await storedFor()).toEqual(["notes"]);

    // Dealt with then, so the next look leaves it too.
    await forgetRemovedApps(apps);
    expect(await storedFor()).toEqual(["notes"]);
  });

  it("is a key for an app that is not there, with no removal read", async () => {
    await storing({ credentials: { elsewhere: key(BEFORE) } });

    await forgetRemovedApps(apps);
    await neverLooked();
    await forgetRemovedApps(apps);

    expect(await storedFor()).toEqual(["elsewhere"]);
  });

  it("is everything while the store is behind, and the removal is dealt with after", async () => {
    await add("notes");
    await storing({ credentials: { notes: key(BEFORE) } });
    await remove("notes");
    const behind = vi
      .spyOn(await appsStore(), "caughtUp")
      .mockRejectedValue(new SyncedStoreBehindError());

    expect(await forgetRemovedApps(apps)).toEqual([]);
    expect(await storedFor()).toEqual(["notes"]);

    behind.mockRestore();
    await forgetRemovedApps(apps);
    expect(await storedFor()).toEqual([]);
  });

  it("is a key given after a removal it dealt with, one stamped by a clock that runs ahead included", async () => {
    const store = await appsStore();
    await add("notes");
    await store.apply([
      {
        at: AFTER,
        key: appKey(AppSlugSchema.parse("notes")),
        t: "del",
      },
    ]);
    await forgetRemovedApps(apps);
    await add("notes");
    await storing({ credentials: { notes: key(Date.now()) } });

    await forgetRemovedApps(apps);

    expect(await storedFor()).toEqual(["notes"]);
  });

  it("is another app's when one cannot be cleared, which is tried again", async () => {
    await add("notes");
    await add("plans");
    await storing({
      credentials: { notes: key(BEFORE), plans: key(BEFORE) },
    });
    const { forget } = apps;
    vi.spyOn(apps, "forget").mockImplementationOnce(() =>
      Promise.reject(new Error("locked")),
    );
    await remove("notes");
    await remove("plans");

    await expect(forgetRemovedApps(apps)).rejects.toThrow("locked");
    expect(await storedFor()).toEqual(["notes"]);

    apps.forget = forget;
    await forgetRemovedApps(apps);
    expect(await storedFor()).toEqual([]);
  });
});

it("looks again when another computer's removal arrives", async () => {
  await add("notes");
  await storing({ credentials: { notes: key(BEFORE) } });
  const forgotten = new Promise<unknown>((resolve, reject) => {
    void forgetAppsAsRemoved({ apps, onError: reject, onForgot: resolve });
  });
  // The other computer reads only what this one sent to the workspace folder.
  await settleRecordsCopies();
  const other = await appsStore({
    device: newDeviceId(),
    rootDir: workspacePlaces().rootDir,
  });
  await other.apply([{ key: appKey(AppSlugSchema.parse("notes")), t: "del" }]);
  await (await appsStore()).look();

  expect(await forgotten).toEqual([{ count: 1, slug: "notes" }]);
  expect(await storedFor()).toEqual([]);
});
