import { type WorkspaceAppsConfig } from "../../types";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp, seedApps } from "../../test/helpers/seed-app";
import {
  READ_THE_GUIDE_FIRST,
  WEB_APPS_UNCHECKED,
} from "../../model-text/commands/app-command";
import { type AppConnection, nameAppAccount } from "./connection";
import { AppSlugSchema } from "./manifest";
import { buildAppsContextText } from "./context";
import { createMemoryAppsConfig } from "./memory-config";
import { registerInstalledApps } from "./step-probes";
import { addServicesToSetUp, loadApp, publishSignIn } from "./store";
import { runningDevicesFolder } from "../local-records/held-copies";
import { writeDeviceFile } from "../records/device-file";
import { DeviceIdSchema } from "../records/device-id";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "../model-access/model-access";

let apps: WorkspaceAppsConfig;
let models: ModelAccess;

const OTHER_COMPUTER = DeviceIdSchema.parse("dev_7Q2M4K9X");

beforeEach(() => {
  apps = createMemoryAppsConfig();
  models = NO_MODELS;
});

afterEach(async () => {
  await forgetApps();
});

/** An app in the store, with the instructions as its guide. */
async function writeApp(name: string, id: string, instructions: string) {
  await seedApp(id, {
    guide: instructions,
    name,
    setup: {
      auth: { kind: "none" },
      type: "mcp",
      url: "https://mcp.example.com",
    },
  });
}

/** Records the app as connected on the manifest its file holds. */
async function connect(id: string) {
  const app = (await loadApp(id))._unsafeUnwrap();
  await apps.connections.change(id, () => ({
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  }));
}

describe("the apps a session starts with", () => {
  it("lists a connected app and says to read its guide, leaving the guide out", async () => {
    await writeApp("Linear", "linear", "Issues are `/issues`.\n\nTeams first.");
    await connect("linear");

    const text = await buildAppsContextText({ apps, models });
    expect(text).toContain("- linear (Linear, mcp): connected");
    expect(text).toContain(READ_THE_GUIDE_FIRST);
    expect(text).not.toContain("Issues are");
  });

  it("points at the directory's X for X's search until an X app is here", async () => {
    const hint = "Searching X and reading its threads is Instrument's own";
    expect(await buildAppsContextText({ apps, models })).toContain(hint);

    await seedApp("x", {
      name: "X",
      setup: { type: "web", url: "https://x.com" },
    });
    expect(await buildAppsContextText({ apps, models })).not.toContain(hint);
  });

  it("says where X's search and its site each stand", async () => {
    await seedApp("x", {
      name: "X",
      setup: { type: "web", url: "https://x.com" },
    });
    const row = async () =>
      (await buildAppsContextText({ apps, models }))
        .split("\n")
        .find((line) => line.startsWith("- x "));

    expect(await row()).toMatchInlineSnapshot(
      `"- x (X, web at https://x.com, with Instrument's X tools: \`instrument app tools x\`): search through the Grok subscription (not signed in on this computer) · x.com not checked on this computer yet"`,
    );

    models = {
      ...NO_MODELS,
      getAIProviderConfigs: () => [
        {
          apiKey: "grok-token",
          cacheIdentifier: "grok-account",
          id: AIProviderConfigIdSchema.parse("grok-account-1"),
          type: "grok-account",
        },
      ],
    };
    expect(await row()).toContain(
      "search through the Grok subscription (signed in) · x.com not checked on this computer yet",
    );
  });

  it("has a web app not checked here said to be maybe signed in already", async () => {
    await seedApp("shopify", {
      guide: "",
      name: "Shopify",
      setup: { type: "web", url: "https://admin.shopify.com" },
    });
    await apps.connections.change("shopify", () => ({
      status: "needs-sign-in",
      updatedAt: Date.now(),
    }));

    const lines = (await buildAppsContextText({ apps, models })).split("\n");
    expect(lines).toContain(
      "- shopify (Shopify, web at https://admin.shopify.com): not checked on this computer yet",
    );
    expect(lines).toContain(WEB_APPS_UNCHECKED);
  });

  it("says nothing of web apps not checked when every one is", async () => {
    await writeApp("Linear", "linear", "");
    await connect("linear");

    expect(await buildAppsContextText({ apps, models })).not.toContain(
      WEB_APPS_UNCHECKED,
    );
  });

  it("says the not-checked standing and the Google accounts once, however many rows they mark", async () => {
    const accounts = Array.from(
      { length: 5 },
      (_, index) => `user${index}@example.com`,
    );
    const seeds: Parameters<typeof seedApps>[0] = {};
    for (const [index, account] of accounts.entries()) {
      seeds[`gmail-${index}`] = {
        name: "Gmail",
        setup: {
          account,
          type: "web",
          url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}`,
        },
      };
    }
    for (let index = 0; index < 20; index++) {
      seeds[`youtube-music-${index}`] = {
        name: "YouTube Music",
        setup: { type: "web", url: "https://music.youtube.com" },
      };
    }
    for (let index = 0; index < 175; index++) {
      seeds[`site-${index}`] = {
        name: `Site ${index}`,
        setup: { type: "web", url: `https://site-${index}.example.com` },
      };
    }
    await seedApps(seeds);

    const text = await buildAppsContextText({ apps, models });
    const count = (part: string) => text.split(part).length - 1;
    expect(count("- ")).toBeGreaterThanOrEqual(200);
    expect(count("not checked on this computer yet")).toBe(201);
    expect(count("may already be signed in")).toBe(1);
    expect(count("user4@example.com")).toBe(2);
    expect(count(accounts.join(", "))).toBe(1);
    expect(count(", any Google account here")).toBe(20);
    expect(
      text.split("\n").find((line) => line.startsWith("- youtube-music-0 ")),
    ).toMatchInlineSnapshot(
      `"- youtube-music-0 (YouTube Music, web at https://music.youtube.com, any Google account here, its address picks no account): not checked on this computer yet"`,
    );
  });

  it("says where an app not connected here is connected on another computer", async () => {
    await seedApp("craft", {
      guide: "",
      name: "Craft",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.craft.do/mcp",
      },
    });
    const app = (await loadApp("craft"))._unsafeUnwrap();
    await publishSignIn(OTHER_COMPUTER, "craft", {
      account: "sam@example.com",
      manifestHash: app.manifestHash,
      status: "connected",
      updatedAt: 1,
    });

    expect(await buildAppsContextText({ apps, models })).toContain(
      "- craft (Craft, mcp): not connected; connected on another computer as sam@example.com",
    );
  });

  it("sets aside a computer that has not run the app for a month", async () => {
    await seedApp("craft", {
      guide: "",
      name: "Craft",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.craft.do/mcp",
      },
    });
    const app = (await loadApp("craft"))._unsafeUnwrap();
    await publishSignIn(OTHER_COMPUTER, "craft", {
      manifestHash: app.manifestHash,
      status: "connected",
      updatedAt: 1,
    });
    // In the local copy, as the copier takes it in.
    const { devicesDir } = runningDevicesFolder();
    await writeDeviceFile({
      device: OTHER_COMPUTER,
      devicesDir,
      file: { name: "Old MacBook", platform: "darwin" },
      now: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
    });

    try {
      expect(await buildAppsContextText({ apps, models })).not.toContain(
        "connected on",
      );
    } finally {
      await fs.rm(path.join(devicesDir, OTHER_COMPUTER), {
        force: true,
        recursive: true,
      });
    }
  });

  it("says nothing of another computer for an app connected here", async () => {
    await writeApp("Linear", "linear", "");
    await connect("linear");
    const app = (await loadApp("linear"))._unsafeUnwrap();
    await publishSignIn(OTHER_COMPUTER, "linear", {
      manifestHash: app.manifestHash,
      status: "connected",
      updatedAt: 1,
    });

    expect(await buildAppsContextText({ apps, models })).not.toContain(
      "another computer",
    );
  });

  it.each([
    ["external", "connected, signed in from the user's own browser, 202 tools"],
    ["app", "connected, signed in from Instrument's browser, 202 tools"],
    [undefined, "connected, 202 tools"],
  ] as const)(
    "states where a connected app signed in: %s",
    async (signedInFrom, standing) => {
      await seedApp("tella", {
        guide: "",
        name: "Tella",
        setup: {
          auth: { kind: "oauth" },
          type: "mcp",
          url: "https://api.tella.com/mcp",
        },
      });
      const app = (await loadApp("tella"))._unsafeUnwrap();
      await apps.connections.change("tella", () => ({
        manifestHash: app.manifestHash,
        ...(signedInFrom && { signedInFrom }),
        status: "connected",
        toolCount: 202,
        updatedAt: 0,
      }));

      expect(
        (await buildAppsContextText({ apps, models })).split("\n"),
      ).toContain(`- tella (Tella, mcp, account not named): ${standing}`);
    },
  );

  it.each([
    ["named by its sign-in", { account: "Staff Digital" }, {}],
    ["behind no sign-in", {}, { auth: { kind: "none" } }],
  ] as const)(
    "leaves out the unnamed mark for a connected app %s",
    async (_case, connection, setup) => {
      await seedApp("tella", {
        guide: "",
        name: "Tella",
        setup: {
          auth: { kind: "oauth" },
          type: "mcp",
          url: "https://api.tella.com/mcp",
          ...setup,
        },
      });
      const app = (await loadApp("tella"))._unsafeUnwrap();
      await apps.connections.change("tella", () => ({
        ...connection,
        manifestHash: app.manifestHash,
        status: "connected",
        updatedAt: 0,
      }));

      expect(await buildAppsContextText({ apps, models })).not.toContain(
        "account not named",
      );
    },
  );

  it("has connected web apps' unnamed accounts named only from a page that shows them, said once", async () => {
    const sites = {
      etsy: "https://www.etsy.com",
      shopify: "https://admin.shopify.com",
    };
    const seed = async (account?: string) => {
      for (const [slug, url] of Object.entries(sites)) {
        await seedApp(slug, {
          guide: "",
          name: slug,
          setup: { ...(account && { account }), type: "web", url },
        });
      }
    };
    await seed();
    for (const slug of Object.keys(sites)) {
      // Connected by the person's Connect on the site.
      const manifestHash = (await loadApp(slug))._unsafeUnwrap().manifestHash;
      await apps.connections.change(slug, () => ({
        manifestHash,
        site: { at: 0, by: "person", state: "signed-in" },
        status: "connected",
        updatedAt: 0,
      }));
    }
    const list = async () =>
      (await buildAppsContextText({ apps, models })).split(
        "\nThe directory",
      )[0];

    expect(await list()).toMatchInlineSnapshot(`
      "Apps in this workspace, by the id the \`instrument app\` command names each by (\`instrument app list\` for the current standing):
      - etsy (etsy, web at https://www.etsy.com, account not named): connected
      - shopify (shopify, web at https://admin.shopify.com, account not named): connected
      Before first using an app, read its guide: \`instrument app guide <app>\`, printed whole. It says how the app is worked and what earlier chats found out. A web app's guide comes before opening its site.
      A web app marked account not named: name it only once a page of it you are on shows the account plainly (a name or email in the header or account menu), before you reply, with \`instrument app account <app> '<account>'\`, which may move it to that account's own address, as it should. Never go looking for it."
    `);

    // A name another computer gave says nothing of the sign-in here.
    await seed("sam@example.com");
    expect((await list())?.split("\n").slice(1, 3)).toMatchInlineSnapshot(`
      [
        "- etsy (etsy, web at https://www.etsy.com, account not named on this computer, last named sam@example.com): connected",
        "- shopify (shopify, web at https://admin.shopify.com, account not named on this computer, last named sam@example.com): connected",
      ]
    `);

    for (const slug of Object.keys(sites)) {
      await nameAppAccount(apps, AppSlugSchema.parse(slug), "sam@example.com");
    }
    expect(await list()).toMatchInlineSnapshot(`
      "Apps in this workspace, by the id the \`instrument app\` command names each by (\`instrument app list\` for the current standing):
      - etsy (etsy, web at https://www.etsy.com): connected as sam@example.com
      - shopify (shopify, web at https://admin.shopify.com): connected as sam@example.com
      Before first using an app, read its guide: \`instrument app guide <app>\`, printed whole. It says how the app is worked and what earlier chats found out. A web app's guide comes before opening its site."
    `);
  });

  it("gives a Google web app the user's Google accounts once two are named here", async () => {
    const add = async (slug: string, url: string, account?: string) => {
      await seedApp(slug, {
        guide: "",
        name: slug,
        setup: { ...(account && { account }), type: "web", url },
      });
      const manifestHash = (await loadApp(slug))._unsafeUnwrap().manifestHash;
      await apps.connections.change(slug, () => ({
        manifestHash,
        site: { at: 0, by: "person", state: "signed-in" },
        status: "connected",
        updatedAt: 0,
      }));
    };
    const list = async () =>
      (await buildAppsContextText({ apps, models })).split(
        "\nThe directory",
      )[0];
    await add("youtube-music", "https://music.youtube.com");
    await add(
      "gmail",
      "https://mail.google.com/mail/?authuser=sam%40example.com",
      "sam@example.com",
    );
    // One Google account: nothing to choose between.
    expect(await list()).not.toContain("Google accounts");

    await add(
      "gmail-work",
      "https://mail.google.com/mail/?authuser=sam%40acme.example",
      "sam@acme.example",
    );
    expect(await list()).toMatchInlineSnapshot(`
      "Apps in this workspace, by the id the \`instrument app\` command names each by (\`instrument app list\` for the current standing):
      - gmail (gmail, web at https://mail.google.com/mail/?authuser=sam%40example.com): connected as sam@example.com
      - gmail-work (gmail-work, web at https://mail.google.com/mail/?authuser=sam%40acme.example): connected as sam@acme.example
      - youtube-music (youtube-music, web at https://music.youtube.com, account not named, any Google account here, its address picks no account): connected
      Before first using an app, read its guide: \`instrument app guide <app>\`, printed whole. It says how the app is worked and what earlier chats found out. A web app's guide comes before opening its site.
      A web app marked account not named: name it only once a page of it you are on shows the account plainly (a name or email in the header or account menu), before you reply, with \`instrument app account <app> '<account>'\`, which may move it to that account's own address, as it should. Never go looking for it.
      The user's Google accounts here: sam@example.com, sam@acme.example. A Google web app marked any Google account here may be signed in as any of them. Before a change in one whose account is not named, ask the user which, and name it with \`instrument app account <app> '<account>'\`. One whose address picks no account opens as whichever its account menu last picked: before a change, check the menu shows the named account and switch there if not (that switches it for the user too, so say so), and send a script's requests as that account, never a fixed one (on YouTube, \`x-goog-authuser\` is the page's \`ytcfg.get('SESSION_INDEX')\`)."
    `);
  });

  it("lists a lapsed sign-in with the site that stands in for it, until the site is seen signed out", async () => {
    await seedApp("slack", {
      guide: "",
      name: "Slack",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.slack.com/mcp",
      },
    });
    const lapsed = async (site?: "signed-in" | "signed-out") => {
      await apps.connections.change("slack", () => ({
        connectedAt: 1,
        error: "The service no longer accepts the sign-in.",
        ...(site && { site: { at: 2, by: "chat", state: site } }),
        status: "needs-sign-in",
        updatedAt: 3,
      }));
      return (await buildAppsContextText({ apps, models }))
        .split("\n")
        .find((line) => line.startsWith("- slack"));
    };

    expect(await lapsed()).toMatchInlineSnapshot(
      `"- slack (Slack, mcp): its sign-in needs the user again; https://app.slack.com may still be signed in in Instrument's browser"`,
    );
    expect(await lapsed("signed-in")).toMatchInlineSnapshot(
      `"- slack (Slack, mcp): its sign-in needs the user again; https://app.slack.com loaded signed in in Instrument's browser"`,
    );
    expect(await lapsed("signed-out")).toMatchInlineSnapshot(
      `"- slack (Slack, mcp): needs the user to sign in"`,
    );
  });

  it.each([
    undefined,
    "declined",
    "failed",
    "needs-approval",
    "needs-key",
    "needs-sign-in",
    "connected",
  ] as const)("gives no step to run for an app that is %s", async (status) => {
    await writeApp("Linear", "linear", "");
    if (status) {
      // Connected on another manifest than the app has, so it wants testing.
      await apps.connections.change("linear", () => ({
        manifestHash: "another",
        status,
        updatedAt: 0,
      }));
    }

    const row = (await buildAppsContextText({ apps, models }))
      .split("\n")
      .find((line) => line.startsWith("- linear"));
    expect(row).toBeDefined();
    expect(row).not.toMatch(/connect_app|instrument app|run `/);
  });

  it("states nowhere for an app whose sign-in is gone", async () => {
    await seedApp("tella", {
      guide: "",
      name: "Tella",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://api.tella.com/mcp",
      },
    });
    await apps.connections.change("tella", () => ({
      signedInFrom: "external",
      status: "needs-sign-in",
      updatedAt: 0,
    }));

    expect(await buildAppsContextText({ apps, models })).not.toContain(
      "signed in from",
    );
  });
});

/** Seeds an app, or a way of one, and has this computer's connection to it stand as given, on its manifest. */
async function seedConnection(
  slug: string,
  name: string,
  setup: Record<string, unknown>,
  connection?: Partial<AppConnection>,
) {
  await seedApp(slug, { name, setup });
  if (connection) {
    const app = (await loadApp(slug))._unsafeUnwrap();
    await apps.connections.change(slug, () => ({
      manifestHash: app.manifestHash,
      status: "connected",
      updatedAt: 0,
      ...connection,
    }));
  }
}

/** The list of apps, without the directory that follows it. */
const listed = async () =>
  (await buildAppsContextText({ apps, models })).split("\nThe directory")[0];

const OAUTH = { auth: { kind: "oauth" }, type: "mcp" };
const KEYED = {
  auth: { kind: "bearer" },
  test: { path: "/me" },
  type: "api",
};

describe("apps with one connection each", () => {
  // Kept whole: this text opens every chat's prompt, so a changed byte misses
  // each one's cache.
  it("reads as pinned", async () => {
    await seedConnection(
      "asana",
      "Asana",
      { ...OAUTH, url: "https://mcp.asana.com/v2/mcp" },
      { account: "sam@example.com", signedInFrom: "app", toolCount: 44 },
    );
    await seedConnection(
      "billing",
      "Billing",
      { ...KEYED, url: "https://api.billing.example" },
      {},
    );
    await seedConnection(
      "craft",
      "Craft",
      { ...OAUTH, account: "old@example.com", url: "https://mcp.craft.do/mcp" },
      { connectedAt: 1, status: "needs-sign-in" },
    );
    await seedConnection("etsy", "Etsy", {
      type: "web",
      url: "https://www.etsy.com",
    });
    await seedConnection(
      "github-cli",
      "GitHub CLI",
      { command: "gh", type: "cli" },
      {},
    );
    await seedConnection(
      "keyless",
      "Keyless",
      { ...KEYED, url: "https://api.keyless.example" },
      { status: "needs-key" },
    );
    await seedConnection("tella", "Tella", {
      ...OAUTH,
      url: "https://api.tella.com/mcp",
    });
    await publishSignIn(OTHER_COMPUTER, "tella", {
      account: "sam@example.com",
      manifestHash: (await loadApp("tella"))._unsafeUnwrap().manifestHash,
      status: "connected",
      updatedAt: 1,
    });

    expect(await listed()).toMatchInlineSnapshot(`
      "Apps in this workspace, by the id the \`instrument app\` command names each by (\`instrument app list\` for the current standing):
      - asana (Asana, mcp): connected as sam@example.com, signed in from Instrument's browser, 44 tools
      - billing (Billing, api, account not named): connected
      - craft (Craft, mcp, named old@example.com): its sign-in needs the user again; https://docs.craft.do may still be signed in in Instrument's browser
      - etsy (Etsy, web at https://www.etsy.com): not checked on this computer yet
      - github-cli (GitHub CLI, the \`gh\` command on this computer): connected
      - keyless (Keyless, api): needs a key from the user
      - tella (Tella, mcp): not connected; connected on another computer as sam@example.com
      Before first using an app, read its guide: \`instrument app guide <app>\`, printed whole. It says how the app is worked and what earlier chats found out. A web app's guide comes before opening its site.
      For a web app marked not checked on this computer yet, the user may already be signed in on its site in Instrument's browser."
    `);
  });
});

describe("an app with several connections", () => {
  const TOOLS = { ...OAUTH, url: "https://mcp.asana.com/v2/mcp" };
  const API = { ...KEYED, url: "https://app.asana.com/api/1.0" };
  const row = async () =>
    (await listed())?.split("\n").find((line) => line.startsWith("- "));

  it.each([
    [
      "one account",
      { account: "sam@example.com" },
      { account: "Sam@example.com" },
      "- asana (Asana): tools, connected as sam@example.com; API, connected as Sam@example.com",
    ],
    [
      "two accounts",
      { account: "sam@example.com" },
      { account: "club@example.com" },
      "- asana (Asana): tools, connected as sam@example.com; API, connected as club@example.com; different accounts",
    ],
    // One account, as each side names it.
    [
      "an email and a workspace's name",
      { account: "sam@example.com" },
      { account: "Garden Club" },
      "- asana (Asana): tools, connected as sam@example.com; API, connected as Garden Club",
    ],
    [
      "an account on a connection that lapsed",
      { account: "sam@example.com", status: "needs-sign-in" as const },
      { account: "club@example.com" },
      "- asana (Asana): tools, needs the user to sign in, named sam@example.com; API, connected as club@example.com",
    ],
    [
      "an account not named",
      {},
      { account: "sam@example.com" },
      "- asana (Asana): tools, connected, account not named; API, connected as sam@example.com",
    ],
  ])(
    "says each one's standing and account: %s",
    async (_, tools, api, line) => {
      await seedConnection("asana", "Asana", TOOLS, tools);
      await seedConnection("asana.api", "Asana", API, api);

      expect(await row()).toBe(line);
    },
  );

  it("says a site by its address, a way of an unusual id by its name, and another computer's per connection", async () => {
    await seedConnection("asana", "Asana", {
      type: "web",
      url: "https://app.asana.com",
    });
    await seedConnection("asana.api", "Asana", API);
    // Lapsed, with the site to work on already named as the app's own.
    await seedConnection(
      "asana.reports",
      "Asana",
      { ...TOOLS, service: "asana" },
      { connectedAt: 1, status: "needs-sign-in" },
    );
    await publishSignIn(OTHER_COMPUTER, "asana.api", {
      account: "sam@example.com",
      manifestHash: (await loadApp("asana.api"))._unsafeUnwrap().manifestHash,
      status: "connected",
      updatedAt: 1,
    });

    expect(await row()).toMatchInlineSnapshot(
      `"- asana (Asana): site at https://app.asana.com, not checked on this computer yet; API, not connected, connected on another computer as sam@example.com; tools (asana.reports), needs the user to sign in"`,
    );
  });
});

describe("apps installed on this computer", () => {
  afterEach(() => {
    registerInstalledApps(undefined);
  });

  it("names one the directory reaches by its command until an app is set up for it", async () => {
    registerInstalledApps((bundleIds) =>
      Promise.resolve(new Set(bundleIds.filter((id) => id === "md.obsidian"))),
    );
    expect(await buildAppsContextText({ apps, models })).toContain(
      "Installed on this computer and not connected: Obsidian (obsidian).",
    );
    await seedApp("obsidian", {
      name: "Obsidian",
      setup: { command: "obsidian", service: "obsidian", type: "cli" },
    });
    expect(await buildAppsContextText({ apps, models })).not.toContain(
      "Installed on this computer",
    );
  });

  it("names none where nothing says what is installed", async () => {
    expect(await buildAppsContextText({ apps, models })).not.toContain(
      "Installed on this computer",
    );
  });
});

describe("apps to set up on this computer", () => {
  it("names each by the directory's name and slug, and an extension apart", async () => {
    await addServicesToSetUp(["gmail", "slack", "1password"]);
    const line = (await buildAppsContextText({ apps, models }))
      .split("\n")
      .find((each) => each.startsWith("The user picked these"));
    expect(line).toMatchInlineSnapshot(
      `"The user picked these to set up on this computer, not connected yet: Gmail (gmail), Slack (slack), 1Password (1password, a browser extension). When they ask to set up their apps, these are the ones. Set each up from the directory, then open the site of every web app among them in a tab (one tab, visiting each in turn), and only then call connect_app once, covering every app, with those whose site loaded signed in in \`signedIn\`. No chat sets up a browser extension: in your first reply, name each and link its page, where the user adds it (\`[1Password](instrument://app/1password)\`)."`,
    );
  });

  it("says nothing when none is waiting", async () => {
    expect(await buildAppsContextText({ apps, models })).not.toContain(
      "The user picked these",
    );
  });
});
