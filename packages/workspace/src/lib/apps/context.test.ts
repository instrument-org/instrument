import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { buildAppsContextText } from "./context";
import { createMemoryAppsConfig } from "./memory-config";
import { registerInstalledApps } from "./step-probes";
import { addServicesToSetUp, loadApp, publishSignIn } from "./store";
import { runningDevicesFolder } from "../local-records/held-copies";
import { writeDeviceFile } from "../records/device-file";
import { DeviceIdSchema } from "../records/device-id";

const OTHER_COMPUTER = DeviceIdSchema.parse("dev_7Q2M4K9X");

const previous = getWorkspaceConfig();

beforeEach(() => {
  setWorkspaceConfig({ ...previous, apps: createMemoryAppsConfig() });
});

afterEach(async () => {
  setWorkspaceConfig(previous);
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
  await getWorkspaceConfig().apps.connections.set(id, {
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  });
}

describe("the apps a session starts with", () => {
  it("gives a connected app's instructions, as its guide", async () => {
    await writeApp("Linear", "linear", "Issues are `/issues`.\n\nTeams first.");
    await connect("linear");

    expect(await buildAppsContextText()).toContain(
      [
        'The instructions for "Linear" (linear), its guide:',
        "<app_instructions>",
        "Issues are `/issues`.",
        "",
        "Teams first.",
        "</app_instructions>",
      ].join("\n"),
    );
  });

  it("gives an app that is not connected its row and none of its instructions", async () => {
    await writeApp("Linear", "linear", "Issues are `/issues`.");

    const text = await buildAppsContextText();
    expect(text).toContain("- linear (Linear, mcp): not connected");
    expect(text).not.toContain("app_instructions");
  });

  it("points at the directory's X for X's search until an X app is here", async () => {
    const hint = "Searching X and reading its threads is Instrument's own";
    expect(await buildAppsContextText()).toContain(hint);

    await seedApp("x", {
      name: "X",
      setup: { type: "web", url: "https://x.com" },
    });
    expect(await buildAppsContextText()).not.toContain(hint);
  });

  it("says where X's search and its site each stand", async () => {
    await seedApp("x", {
      name: "X",
      setup: { type: "web", url: "https://x.com" },
    });
    const row = async () =>
      (await buildAppsContextText())
        .split("\n")
        .find((line) => line.startsWith("- x "));

    expect(await row()).toMatchInlineSnapshot(
      `"- x (X, web at https://x.com, with Instrument's X tools: \`instrument app tools x\`): search through the Grok plan (not signed in on this computer) · x.com not checked on this computer yet: the user may already be signed in on the site in Instrument's browser"`,
    );

    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      getAIProviderConfigs: () => [
        {
          apiKey: "grok-token",
          cacheIdentifier: "grok-account",
          id: AIProviderConfigIdSchema.parse("grok-account-1"),
          type: "grok-account",
        },
      ],
    });
    expect(await row()).toContain(
      "search through the Grok plan (signed in) · x.com not checked on this computer yet",
    );
  });

  it("has a web app not checked here said to be maybe signed in already", async () => {
    await seedApp("shopify", {
      guide: "",
      name: "Shopify",
      setup: { type: "web", url: "https://admin.shopify.com" },
    });
    await getWorkspaceConfig().apps.connections.set("shopify", {
      status: "needs-sign-in",
      updatedAt: Date.now(),
    });

    expect(await buildAppsContextText()).toContain(
      "- shopify (Shopify, web at https://admin.shopify.com): not checked on this computer yet: the user may already be signed in on the site in Instrument's browser",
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

    expect(await buildAppsContextText()).toContain(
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
      expect(await buildAppsContextText()).not.toContain("connected on");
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

    expect(await buildAppsContextText()).not.toContain("another computer");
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
      await getWorkspaceConfig().apps.connections.set("tella", {
        manifestHash: app.manifestHash,
        ...(signedInFrom && { signedInFrom }),
        status: "connected",
        toolCount: 202,
        updatedAt: 0,
      });

      expect((await buildAppsContextText()).split("\n")).toContain(
        `- tella (Tella, mcp, account not named): ${standing}`,
      );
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
      await getWorkspaceConfig().apps.connections.set("tella", {
        ...connection,
        manifestHash: app.manifestHash,
        status: "connected",
        updatedAt: 0,
      });

      expect(await buildAppsContextText()).not.toContain("account not named");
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
      await getWorkspaceConfig().apps.connections.set(slug, {
        manifestHash: (await loadApp(slug))._unsafeUnwrap().manifestHash,
        site: { at: 0, by: "person", state: "signed-in" },
        status: "connected",
        updatedAt: 0,
      });
    }
    const list = async () =>
      (await buildAppsContextText()).split("\nThe directory")[0];

    expect(await list()).toMatchInlineSnapshot(`
      "Apps in this workspace, by the id the \`instrument app\` command names each by (\`instrument app list\` for the current standing):
      - etsy (etsy, web at https://www.etsy.com, account not named): connected
      - shopify (shopify, web at https://admin.shopify.com, account not named): connected
      A web app marked account not named: name it only once a page of it you are on shows the account plainly (a name or email in the header or account menu), before you reply, with \`instrument app account <app> '<account>'\`, which may move it to that account's own address, as it should. Never go looking for it."
    `);

    await seed("sam@example.com");
    expect(await list()).toMatchInlineSnapshot(`
      "Apps in this workspace, by the id the \`instrument app\` command names each by (\`instrument app list\` for the current standing):
      - etsy (etsy, signed in as sam@example.com, web at https://www.etsy.com): connected
      - shopify (shopify, signed in as sam@example.com, web at https://admin.shopify.com): connected"
    `);
  });

  it("gives a Google web app the user's Google accounts once two are named here", async () => {
    const add = async (slug: string, url: string, account?: string) => {
      await seedApp(slug, {
        guide: "",
        name: slug,
        setup: { ...(account && { account }), type: "web", url },
      });
      await getWorkspaceConfig().apps.connections.set(slug, {
        manifestHash: (await loadApp(slug))._unsafeUnwrap().manifestHash,
        site: { at: 0, by: "person", state: "signed-in" },
        status: "connected",
        updatedAt: 0,
      });
    };
    const list = async () =>
      (await buildAppsContextText()).split("\nThe directory")[0];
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
      - gmail (gmail, signed in as sam@example.com, web at https://mail.google.com/mail/?authuser=sam%40example.com): connected
      - gmail-work (gmail-work, signed in as sam@acme.example, web at https://mail.google.com/mail/?authuser=sam%40acme.example): connected
      - youtube-music (youtube-music, web at https://music.youtube.com, account not named, the user's Google accounts here: sam@example.com, sam@acme.example, its address picks no account): connected
      A web app marked account not named: name it only once a page of it you are on shows the account plainly (a name or email in the header or account menu), before you reply, with \`instrument app account <app> '<account>'\`, which may move it to that account's own address, as it should. Never go looking for it.
      A Google web app listed with the user's Google accounts may be signed in as any of them. Before a change in one whose account is not named, ask which with choose and name it with \`instrument app account <app> '<account>'\`. One whose address picks no account opens as whichever its account menu last picked: before a change, check the menu shows the named account and switch there if not (that switches it for the user too, so say so), and send a script's requests as that account, never a fixed one (on YouTube, \`x-goog-authuser\` is the page's \`ytcfg.get('SESSION_INDEX')\`)."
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
      await getWorkspaceConfig().apps.connections.set("slack", {
        connectedAt: 1,
        error: "The service no longer accepts the sign-in.",
        ...(site && { site: { at: 2, by: "chat", state: site } }),
        status: "needs-sign-in",
        updatedAt: 3,
      });
      return (await buildAppsContextText())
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
      await getWorkspaceConfig().apps.connections.set("linear", {
        manifestHash: "another",
        status,
        updatedAt: 0,
      });
    }

    const row = (await buildAppsContextText())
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
    await getWorkspaceConfig().apps.connections.set("tella", {
      signedInFrom: "external",
      status: "needs-sign-in",
      updatedAt: 0,
    });

    expect(await buildAppsContextText()).not.toContain("signed in from");
  });

  it("says nothing for a connected app whose file holds a manifest and no words", async () => {
    await writeApp("Linear", "linear", "");
    await connect("linear");

    expect(await buildAppsContextText()).not.toContain("app_instructions");
  });

  it("cuts long instructions on a paragraph break, naming the command that reads the rest", async () => {
    await writeApp(
      "Linear",
      "linear",
      `${"a".repeat(19_990)}\n\n${"ZZZ ".repeat(30)}`,
    );
    await connect("linear");

    const text = await buildAppsContextText();
    expect(text).not.toContain("ZZZ");
    expect(text).toContain(
      "[Cut off here: the rest is in `instrument app guide linear`.]",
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
    expect(await buildAppsContextText()).toContain(
      "Installed on this computer and not connected: Obsidian (obsidian).",
    );
    await seedApp("obsidian", {
      name: "Obsidian",
      setup: { command: "obsidian", service: "obsidian", type: "cli" },
    });
    expect(await buildAppsContextText()).not.toContain(
      "Installed on this computer",
    );
  });

  it("names none where nothing says what is installed", async () => {
    expect(await buildAppsContextText()).not.toContain(
      "Installed on this computer",
    );
  });
});

describe("apps to set up on this computer", () => {
  it("names each by the directory's name and slug, and an extension apart", async () => {
    await addServicesToSetUp(["gmail", "slack", "1password"]);
    const line = (await buildAppsContextText())
      .split("\n")
      .find((each) => each.startsWith("The user picked these"));
    expect(line).toMatchInlineSnapshot(
      `"The user picked these to set up on this computer, not connected yet: Gmail (gmail), Slack (slack), 1Password (1password, a browser extension). When they ask to set up their apps, these are the ones. Set each up from the directory, then open the site of every web app among them in a tab (one tab, visiting each in turn), and only then call connect_app once, covering every app, with those whose site loaded signed in in \`signedIn\`. No chat sets up a browser extension: in your first reply, name each and link its page, where the user adds it (\`[1Password](instrument://app/1password)\`)."`,
    );
  });

  it("says nothing when none is waiting", async () => {
    expect(await buildAppsContextText()).not.toContain("The user picked these");
  });
});
