import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { DeviceIdSchema, newDeviceId } from "../records/device-id";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { createMemoryAppsConfig } from "./memory-config";
import { workspacePlaces } from "../workspace-places";
import {
  localDevicesDir,
  settleRecordsCopies,
} from "../local-records/held-copies";
import {
  disconnectApp,
  publishAppSignIns,
  recordConnection,
} from "./connection";
import { findAppIcon, setAppIcon } from "./icon";
import { AppManifestSchema, AppSlugSchema, setupHash } from "./manifest";
import {
  addAppToWorkspace,
  addServicesToSetUp,
  appFingerprint,
  appKey,
  appsStore,
  dropNumbersFromNames,
  dropServiceToSetUp,
  listApps,
  listServicesToSetUp,
  loadApp,
  publishSignIn,
  readAppGuide,
  readAppSetup,
  removeApp,
  removedApps,
  setAppAccount,
  signInsElsewhere,
  writeApp,
  writeAppGuide,
  writeAppSetup,
} from "./store";

const apps = createMemoryAppsConfig();

const svgIcon = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>',
);

const drafts = {
  auth: { kind: "none" },
  package: "@agiletortoise/drafts-mcp-server",
  runtime: "node",
  type: "mcp-local",
};

const slug = AppSlugSchema.parse("drafts");

afterEach(async () => {
  await forgetApps();
});

describe("a manifest's hash", () => {
  async function hashOf(manifest: Record<string, unknown>) {
    await seedApp("drafts", { name: "Drafts", setup: manifest });
    const loaded = await loadApp("drafts");
    return loaded._unsafeUnwrap().manifestHash;
  }

  it("leaves a local app's macApp out, so naming its icon keeps it connected", async () => {
    expect(
      await hashOf({ ...drafts, macApp: "com.agiletortoise.Drafts-OSX" }),
    ).toBe(await hashOf(drafts));
  });

  it("leaves the service out, so saying what an app is keeps it connected", async () => {
    expect(await hashOf({ ...drafts, service: "drafts" })).toBe(
      await hashOf(drafts),
    );
  });

  // The digest a connected local app's approval is pinned to. A change to
  // what goes into it disconnects every app in every workspace, so it is
  // pinned here rather than computed.
  it("is what this build's manifest keys come to", async () => {
    expect(await hashOf(drafts)).toMatchInlineSnapshot(
      `"4710b4fac77f8b3bbb46ccba4516816c"`,
    );
  });

  it("changes with what runs", async () => {
    expect(await hashOf({ ...drafts, package: "other-server" })).not.toBe(
      await hashOf(drafts),
    );
  });

  // A web app's sign-in is the browser's cookies for its site, which
  // another address on the site or another sign-in page leaves standing.
  it("takes a web app as its site alone", async () => {
    const inbox = { type: "web", url: "https://mail.google.com/mail/" };

    expect(
      await hashOf({
        ...inbox,
        signIn: "https://accounts.google.com/ServiceLogin",
        url: "https://mail.google.com/mail/?authuser=name%40example.com",
      }),
    ).toBe(await hashOf(inbox));
    expect(
      await hashOf({ ...inbox, url: "https://outlook.com/mail/" }),
    ).not.toBe(await hashOf(inbox));
  });
});

describe("a web app's connection at launch", () => {
  const inbox = AppSlugSchema.parse("inbox");
  const setup = { type: "web", url: "https://mail.example.com/" };

  async function connectedOn(manifestHash: string) {
    await seedApp(inbox, { name: "Inbox", setup });
    await apps.connections.change(inbox, () => ({
      manifestHash,
      status: "connected",
      updatedAt: 0,
    }));
    await publishAppSignIns(apps);
    const connection = await apps.connections.get(inbox);
    return connection?.manifestHash;
  }

  it("moves one pinned to its whole setup onto its site's digest", async () => {
    expect(await connectedOn(setupHash(setup))).toBe(
      (await loadApp(inbox))._unsafeUnwrap().manifestHash,
    );
  });

  it("leaves one pinned to a setup edited since stale", async () => {
    const edited = setupHash({ ...setup, url: "https://other.example.net/" });

    expect(await connectedOn(edited)).toBe(edited);
  });
});

describe("a command's connection at launch", () => {
  const obsidian = AppSlugSchema.parse("obsidian");

  it("moves one pinned to the digest with its Mac app onto the digest without", async () => {
    await seedApp(obsidian, {
      name: "Obsidian",
      setup: {
        command: "obsidian",
        macApp: "md.obsidian",
        service: "obsidian",
        type: "cli",
      },
    });
    // What builds before 3.0.8 recorded for this setup.
    await apps.connections.change(obsidian, () => ({
      manifestHash: "ba82dff5bd725e6b3e120041e9257a21",
      status: "connected",
      updatedAt: 0,
    }));
    await publishAppSignIns(apps);

    expect((await apps.connections.get(obsidian))?.manifestHash).toBe(
      (await loadApp(obsidian))._unsafeUnwrap().manifestHash,
    );
  });
});

describe("listing the apps", () => {
  it("lists them by name, and one whose setup cannot be read apart, saying why", async () => {
    await seedApp("linear", {
      name: "Linear",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.linear.app/mcp",
      },
    });
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await seedApp("broken", { name: "Broken", setup: { type: "telepathy" } });

    const { apps: present, invalid } = await listApps();

    expect(present.map((app) => `${app.slug} (${app.name})`)).toEqual([
      "drafts (Drafts)",
      "linear (Linear)",
    ]);
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.slug).toBe("broken");
    expect(invalid[0]?.message).toContain("broken's setup is invalid");
  });

  it("says no app is there by an id nothing was set up under", async () => {
    const loaded = await loadApp("nothing");
    expect(loaded.isErr() && loaded.error.reason).toBe("not-found");
  });
});

describe("writing an app", () => {
  it("lands in this computer's own file until it connects, then in the workspace's", async () => {
    await writeApp({
      guide: "Mine.",
      manifest: AppManifestSchema.parse(drafts),
      name: "Drafts",
      slug,
    });
    const { deviceId, workspaceMachineDir } = workspacePlaces();
    // The last line naming the app: an icon can follow it.
    const lastLine = async (file: string) =>
      (await fs.readFile(file, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { key?: string })
        .findLast((line) => line.key === "app/drafts");
    const local = path.join(
      workspaceMachineDir,
      WORKSPACE_MACHINE_ENTRIES.localApps,
      deviceId,
      "apps.jsonl",
    );
    const shared = path.join(
      localDevicesDir(workspaceMachineDir),
      deviceId,
      "apps.jsonl",
    );
    const line = {
      key: "app/drafts",
      t: "set",
      value: { guide: "Mine.", name: "Drafts", setup: drafts },
    };
    expect(await lastLine(local)).toMatchObject(line);
    expect((await appsStore()).get(appKey(slug))).toBeUndefined();
    expect((await loadApp(slug))._unsafeUnwrap().local).toBe(true);

    await recordConnection(apps, slug, { status: "connected" });

    expect(await lastLine(shared)).toMatchObject(line);
    expect(await lastLine(local)).toMatchObject({
      key: "app/drafts",
      t: "del",
    });
    expect((await loadApp(slug))._unsafeUnwrap().local).toBeUndefined();
  });

  it("lists an app the person added from its site, with no connection recorded", async () => {
    const web = AppSlugSchema.parse("costco");
    await writeApp({
      guide: "Orders.",
      manifest: AppManifestSchema.parse({
        type: "web",
        url: "https://www.costco.com",
      }),
      name: "Costco",
      slug: web,
    });
    expect((await loadApp(web))._unsafeUnwrap().neverConnected).toBe(true);

    await addAppToWorkspace(web);

    const added = (await loadApp(web))._unsafeUnwrap();
    expect(added.local).toBeUndefined();
    expect(added.neverConnected).toBeUndefined();
    expect(await apps.connections.get(web)).toBe(undefined);
  });

  it("tells an app shared before it ever connected from one whose sign-in lapsed", async () => {
    // Shared by a build before apps waited here, never connected.
    await seedApp("draft", {
      name: "Draft",
      setup: { type: "web", url: "https://draft.example.com" },
    });
    // Connected under a build before the mark, as its standing says.
    await seedApp("older", {
      name: "Older",
      setup: { type: "web", url: "https://older.example.com" },
    });
    await publishSignIn(newDeviceId(), "older", {
      status: "connected",
      updatedAt: 1,
    });
    // Connected here, then lost its sign-in.
    await seedApp("lapsed", {
      name: "Lapsed",
      setup: { type: "web", url: "https://lapsed.example.com" },
    });
    await recordConnection(apps, "lapsed", { status: "connected" });
    await recordConnection(apps, "lapsed", { status: "needs-sign-in" });

    const never = (await listApps()).apps
      .filter((app) => app.neverConnected === true)
      .map((app) => app.slug);
    expect(never).toEqual(["draft"]);
    expect((await loadApp("lapsed"))._unsafeUnwrap().neverConnected).toBe(
      undefined,
    );
  });

  it("keeps the services to set up in order, dropping one once its app connects", async () => {
    await addServicesToSetUp(["linear", "notion"]);
    await addServicesToSetUp(["figma"]);
    expect(await listServicesToSetUp()).toEqual(["linear", "notion", "figma"]);

    await seedApp("notion", {
      name: "Notion",
      setup: { type: "web", url: "https://www.notion.so" },
    });
    await recordConnection(apps, "notion", { status: "connected" });
    await dropServiceToSetUp("figma");

    expect(await listServicesToSetUp()).toEqual(["linear"]);
  });

  it("gives each account of a service the service's own name", async () => {
    await seedApp("gmail", {
      name: "Gmail",
      setup: { type: "web", url: "https://mail.google.com" },
    });
    const named = await writeApp({
      guide: "",
      manifest: AppManifestSchema.parse({
        service: "gmail",
        type: "web",
        url: "https://mail.google.com/mail/u/1/",
      }),
      name: "Gmail",
      slug: AppSlugSchema.parse("gmail-2"),
    });
    expect(named).toBe("Gmail");
  });

  it("numbers the name of an app with no account when another has it", async () => {
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    const named = await writeApp({
      guide: "",
      manifest: AppManifestSchema.parse({ ...drafts, package: "other-server" }),
      name: "Drafts",
      slug: AppSlugSchema.parse("drafts-2"),
    });
    expect(named).toBe("Drafts 2");
  });

  it("reads and rewrites a numbered account as the service's name, and leaves a chosen one", async () => {
    const setup = {
      service: "gmail",
      type: "web",
      url: "https://mail.google.com/mail/u/1/",
    };
    await seedApp("gmail-2", { name: "Gmail 2", setup });
    await seedApp("gmail-3", { name: "Gmail (personal)", setup });
    await seedApp("drafts-2", { name: "Drafts 2", setup: drafts });
    const store = await appsStore();
    const storedName = (key: string) =>
      store.get(appKey(AppSlugSchema.parse(key)));

    const names = async () =>
      Object.fromEntries(
        (await listApps()).apps.map(({ name, slug: at }) => [at, name]),
      );
    const plain = {
      "drafts-2": "Drafts 2",
      "gmail-2": "Gmail",
      "gmail-3": "Gmail (personal)",
    };
    expect(await names()).toEqual(plain);
    expect(storedName("gmail-2")).toMatchObject({ name: "Gmail 2" });

    expect(await dropNumbersFromNames()).toEqual(["gmail-2"]);

    expect(storedName("gmail-2")).toEqual({ guide: "", name: "Gmail", setup });
    expect(await names()).toEqual(plain);
    expect(await dropNumbersFromNames()).toEqual([]);
  });

  it("keeps the name the person gave it, the guide, and keys this build does not read", async () => {
    await seedApp("drafts", {
      guide: "Mine.",
      name: "My Drafts",
      setup: { ...drafts, note: "kept by hand" },
    });

    const named = await writeApp({
      guide: "A new guide.",
      manifest: AppManifestSchema.parse({ ...drafts, package: "other-server" }),
      name: "Drafts",
      slug,
    });

    expect(named).toBe("My Drafts");
    expect(await readAppGuide(slug)).toBe("Mine.\n");
    expect(await readAppSetup(slug)).toEqual({
      ...drafts,
      note: "kept by hand",
      package: "other-server",
    });
  });

  it("writes the guide over the one it had when the app is reached another way", async () => {
    await seedApp("drafts", { guide: "Old.", name: "Drafts", setup: drafts });
    await writeApp({
      guide: "New.",
      manifest: AppManifestSchema.parse(drafts),
      name: "Drafts",
      replacesGuide: true,
      slug,
    });
    expect(await readAppGuide(slug)).toBe("New.\n");
  });

  it("is seen by another device once it reads the store again", async () => {
    const { rootDir } = workspacePlaces();
    // The other device reads only what this one has sent to the workspace
    // folder. Unsent, the delete the last test's cleanup wrote here can be
    // stamped no earlier than the other device's write a millisecond later,
    // and wins over it.
    await settleRecordsCopies();
    const other = {
      device: newDeviceId(),
      rootDir,
    };
    await (
      await appsStore(other)
    ).apply([
      {
        key: appKey(slug),
        t: "set",
        value: { guide: "", name: "Drafts", setup: drafts },
      },
    ]);

    await (await appsStore()).look();

    expect((await loadApp("drafts"))._unsafeUnwrap().name).toBe("Drafts");
  });
});

describe("an app's guide and setup", () => {
  it("writes the guide, keeping the setup", async () => {
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await writeAppGuide(slug, "  Notes live in the inbox.  \n");
    expect(await readAppGuide(slug)).toBe("Notes live in the inbox.\n");
    expect(await readAppSetup(slug)).toEqual(drafts);
  });

  it("reads no guide where the app has none", async () => {
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    expect(await readAppGuide(slug)).toBeNull();
  });

  it("writes the setup whole, keeping the name, the guide and a key this build does not read", async () => {
    await seedApp("drafts", { guide: "Mine.", name: "Drafts", setup: drafts });
    await writeAppSetup(slug, { ...drafts, args: ["--verbose"], note: "x" });
    expect(await readAppSetup(slug)).toEqual({
      ...drafts,
      args: ["--verbose"],
      note: "x",
    });
    expect(await readAppGuide(slug)).toBe("Mine.\n");
    expect((await loadApp(slug))._unsafeUnwrap().name).toBe("Drafts");
  });

  it("refuses a setup that is not a manifest, writing nothing", async () => {
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await expect(writeAppSetup(slug, { type: "telepathy" })).rejects.toThrow(
      /The setup is invalid/,
    );
    expect(await readAppSetup(slug)).toEqual(drafts);
  });

  it("refuses to write the guide of an app that is not there", async () => {
    await expect(writeAppGuide(slug, "x")).rejects.toThrow(/No app is/);
  });
});

describe("an app's icon", () => {
  it("is kept apart from the app, changes its fingerprint, and goes when the app does", async () => {
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    const before = await appFingerprint(slug);

    await setAppIcon(slug, svgIcon, "icon.svg");

    expect(await findAppIcon(slug)).toEqual({
      bytes: Buffer.from(svgIcon),
      fileName: "icon.svg",
    });
    expect(await appFingerprint(slug)).not.toBe(before);

    await removeApp(slug);

    expect(await findAppIcon(slug)).toBeUndefined();
    expect((await loadApp(slug)).isErr()).toBe(true);
  });
});

describe("removedApps", () => {
  it("says whose account an app was until it is set up again", async () => {
    const setup = { type: "web", url: "https://mail.google.com" };
    const gmail = AppSlugSchema.parse("gmail");
    const was = { account: "sam@example.com", name: "Gmail" };
    await seedApp(gmail, { name: "Gmail", setup });

    await removeApp(gmail, was);
    expect([...(await removedApps())]).toEqual([["gmail", was]]);

    await seedApp(gmail, { name: "Gmail", setup });
    expect([...(await removedApps())]).toEqual([]);

    // Removed again with nothing known of its account.
    await removeApp(gmail);
    expect([...(await removedApps())]).toEqual([]);
  });
});

describe("setAppAccount", () => {
  const gmail = AppSlugSchema.parse("gmail-2");

  async function gmailApp() {
    await seedApp(gmail, {
      name: "Gmail 2",
      setup: {
        service: "gmail",
        type: "web",
        url: "https://mail.google.com/mail/u/1/",
      },
    });
  }

  it("names the account and moves a Gmail app to that account's own address", async () => {
    await gmailApp();

    expect(await setAppAccount(gmail, "name@example.com"))
      .toMatchInlineSnapshot(`
      {
        "account": "name@example.com",
        "service": "gmail",
        "type": "web",
        "url": "https://mail.google.com/mail/?authuser=name%40example.com",
      }
    `);
  });

  it("moves the app again when the account is renamed, and leaves it when the name is cleared", async () => {
    await gmailApp();
    await setAppAccount(gmail, "name@example.com");

    const renamed = await setAppAccount(gmail, "ada@example.com");
    const cleared = await setAppAccount(gmail, undefined);

    expect(renamed.type === "web" && renamed.url).toBe(
      "https://mail.google.com/mail/?authuser=ada%40example.com",
    );
    expect(cleared).toMatchInlineSnapshot(`
      {
        "service": "gmail",
        "type": "web",
        "url": "https://mail.google.com/mail/?authuser=ada%40example.com",
      }
    `);
  });

  it("refuses a short name where the account's address takes an email, and keeps the app as it was", async () => {
    await gmailApp();
    await setAppAccount(gmail, "name@example.com");

    await expect(setAppAccount(gmail, "name")).rejects.toThrow(
      "“name” isn’t an email address. Gmail opens an account by its full email, such as name@example.com.",
    );
    expect((await loadApp(gmail))._unsafeUnwrap().manifest).toMatchObject({
      account: "name@example.com",
      url: "https://mail.google.com/mail/?authuser=name%40example.com",
    });
  });

  it("keeps the address of a web app the directory has no account address for", async () => {
    await seedApp("inbox", {
      name: "Inbox",
      setup: { type: "web", url: "https://inbox.example/" },
    });
    const inbox = AppSlugSchema.parse("inbox");
    const before = (await loadApp(inbox))._unsafeUnwrap().manifestHash;

    const manifest = await setAppAccount(inbox, "name@example.com");

    expect(manifest.type === "web" && manifest.url).toBe(
      "https://inbox.example/",
    );
    expect((await loadApp(inbox))._unsafeUnwrap().manifestHash).toBe(before);
  });
});

describe("each computer's sign-ins", () => {
  const here = DeviceIdSchema.parse("dev_HERE2345");
  const other = DeviceIdSchema.parse("dev_7Q2M4K9X");
  const standing = { status: "connected", updatedAt: 0 };

  async function publishedOn(device: typeof here) {
    const store = await appsStore();
    return store.get(`sign-in/${device}/drafts`);
  }

  it("leave out this computer's own", async () => {
    await publishSignIn(here, "drafts", standing);
    await publishSignIn(other, "drafts", standing);

    expect((await signInsElsewhere(here)).get("drafts")).toMatchObject([
      { device: other },
    ]);
  });

  it("go when the app does", async () => {
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await publishSignIn(here, "drafts", standing);
    await publishSignIn(other, "drafts", standing);
    await publishSignIn(other, "drafts-2", standing);

    await removeApp(slug);

    expect(await publishedOn(here)).toBeUndefined();
    expect(await publishedOn(other)).toBeUndefined();
    expect((await signInsElsewhere(here)).has("drafts-2")).toBe(true);
  });

  it("go from this computer when it disconnects the app, leaving the others'", async () => {
    const { deviceId } = workspacePlaces();
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await recordConnection(apps, "drafts", { status: "connected" });
    await publishSignIn(other, "drafts", standing);
    expect(await publishedOn(deviceId)).toMatchObject({ status: "connected" });

    await disconnectApp(apps, "drafts");

    expect(await publishedOn(deviceId)).toBeUndefined();
    expect(await publishedOn(other)).toMatchObject({ status: "connected" });
  });

  it("are taken back at launch where an earlier build's disconnect left them, keeping the app listed", async () => {
    const { deviceId } = workspacePlaces();
    // Connected under a build before the `connected/` mark.
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await publishSignIn(deviceId, "drafts", standing);
    await publishSignIn(other, "drafts", { ...standing, status: "failed" });
    // One this computer still has a record for.
    await publishSignIn(deviceId, "held", standing);
    await apps.connections.change("held", () => ({
      ...standing,
      status: "connected",
    }));

    await publishAppSignIns(apps);
    await apps.connections.remove("held");

    expect([...(await appsStore()).entries(`sign-in/`).keys()]).toEqual([
      `sign-in/${other}/drafts`,
      `sign-in/${deviceId}/held`,
    ]);
    const app = (await loadApp("drafts"))._unsafeUnwrap();
    expect(app.neverConnected).toBeUndefined();
  });

  it("are written at launch for each of an app's connections", async () => {
    const { deviceId } = workspacePlaces();
    await seedApp("drafts", { name: "Drafts", setup: drafts });
    await seedApp("drafts.api", {
      name: "Drafts",
      setup: {
        auth: { kind: "none" },
        test: { path: "/me" },
        type: "api",
        url: "https://api.drafts.example",
      },
    });
    // Recorded by a build that published neither.
    for (const name of ["drafts", "drafts.api"]) {
      await apps.connections.change(name, () => ({
        ...standing,
        status: "connected",
      }));
    }

    await publishAppSignIns(apps);

    expect([...(await appsStore()).entries(`sign-in/`).keys()]).toEqual([
      `sign-in/${deviceId}/drafts`,
      `sign-in/${deviceId}/drafts.api`,
    ]);
  });
});
