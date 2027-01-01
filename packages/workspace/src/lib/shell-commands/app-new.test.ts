// turn end: packages/directory/services/**
import { type WorkspaceAppsConfig } from "../../types";
import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { serveRegisteredClient } from "../../test/helpers/serve-registered-client";
import { resetServedAppCatalog } from "../apps/catalog";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { mcpSignInSupport, packageExists } from "../apps/preflight";
import { findAppIcon, setAppIcon } from "../apps/icon";
import { loadApp, readAppGuide, removeApp } from "../apps/store";
import { type PersonData } from "../person-data";
import { createAppCommand } from "./app";
import { knowChat } from "../../test/helpers/mock-chat-config";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";

// The checks that ask a server or a registry answer "can't tell" unless a
// case says otherwise, so no test reaches the network.
vi.mock("../apps/preflight", () => ({
  mcpSignInSupport: vi.fn(() => Promise.resolve("unknown")),
  packageExists: vi.fn(() => Promise.resolve("unknown")),
}));

const chatId = ChatIdSchema.parse("app-new-task");
const CHAT_FOLDER = "/Users/me/chat";
let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
let personData: PersonData = {};

beforeEach(() => {
  knowChat(chatId);
});

afterEach(() => {
  apps = createMemoryAppsConfig();
});

async function app(...args: string[]) {
  return appWithStdin(undefined, ...args);
}

async function appWithStdin(stdin: string | undefined, ...args: string[]) {
  return createAppCommand({
    chatId,
    role: "chat",
    services: createMockServices({ models: NO_MODELS, apps, personData }),
    sessionId: StoreId.newSessionId(),
  }).execute(
    args,
    createCommandContext({
      cwd: CHAT_FOLDER,
      env: new Map<string, string>(),
      fs: new InMemoryFs(),
      stdin: stdin === undefined ? EMPTY_BYTES : encodeUtf8ToBytes(stdin),
    }),
  );
}

/** The app `instrument app new` just wrote, as everything that reads one reads it. */
async function appOf(slug: string) {
  const loaded = await loadApp(slug);
  return loaded._unsafeUnwrap();
}

/** The app's guide. */
async function guideOf(slug: string) {
  return (await readAppGuide((await appOf(slug)).slug)) ?? "";
}

/** The manifest in the app's file, as the app loader reads it. */
async function manifestOf(slug: string) {
  return (await appOf(slug)).manifest;
}

async function newApiApp(slug: string, ...extra: string[]) {
  return app(
    "new",
    slug,
    "--name",
    "WakaTime",
    "--api",
    "https://api.wakatime.com/api/v1",
    "--test",
    "/users/current",
    ...extra,
  );
}

describe("app new --auth basic", () => {
  // The encoding has to happen in the manifest because nothing upstream can do
  // it: the conversation's shell has no base64, and the card asks the user to
  // paste the key, not to prefix or encode it.
  it("writes the key-alone form", async () => {
    await newApiApp("basic-alone", "--auth", "basic");
    expect(await manifestOf("basic-alone")).toMatchObject({
      auth: { kind: "basic" },
    });
  });

  it("writes the user:key form", async () => {
    await newApiApp("basic-user", "--auth", "basic:acct");
    expect(await manifestOf("basic-user")).toMatchObject({
      auth: { kind: "basic", user: "acct" },
    });
  });

  it("writes each of several labeled keys", async () => {
    await newApiApp(
      "two-keys",
      "--auth",
      "API key=header:DD-API-KEY",
      "--auth",
      "Application key=header:DD-APPLICATION-KEY",
    );
    expect(await manifestOf("two-keys")).toMatchObject({
      auth: {
        keys: [
          { header: "DD-API-KEY", kind: "header", label: "API key" },
          {
            header: "DD-APPLICATION-KEY",
            kind: "header",
            label: "Application key",
          },
        ],
        kind: "keys",
      },
    });
  });

  it.each([
    [["header:A", "header:B"], "each of several --auth values"],
    [["One=header:A"], "a label only where the service wants several keys"],
    [["One=header:A", "Two=header:a"], "two keys ride in the same place"],
    [["One=header:A", "One=header:B"], "two keys have the same label"],
    [["One=header:A", "Two=oauth"], "not a place a key rides"],
  ])("refuses --auth %j", async (auths, said) => {
    const result = await newApiApp(
      "keys-bad",
      ...auths.flatMap((auth) => ["--auth", auth]),
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(said);
  });

  it("names every placement an API app takes when the value is not one", async () => {
    const result = await newApiApp("basic-bad", "--auth", "apiKey");
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(
      'takes oauth (only where the directory\'s set-up line says so), bearer, basic, basic:<user>, header:<Name>, query:<param>, or none (got "apiKey")',
    );
  });
});

describe("app new --command", () => {
  it("writes an app worked through a program, with the Mac app the directory names for it", async () => {
    const result = await app(
      "new",
      "obsidian",
      "--name",
      "Obsidian",
      "--command",
      "obsidian",
    );
    expect(result.stderr).toBe("");
    expect(await manifestOf("obsidian")).toEqual({
      command: "obsidian",
      macApp: "md.obsidian",
      service: "obsidian",
      type: "cli",
    });
    expect(result.stdout).toContain("Ask with connect_app");
  });

  it("refuses a key, which a program on this computer never takes here", async () => {
    const result = await app(
      "new",
      "notes-tool",
      "--name",
      "Notes Tool",
      "--command",
      "notes",
      "--auth",
      "bearer",
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("a command takes no --auth");
  });

  it("refuses the server an app ships inside itself, which no step on a card would ever finish", async () => {
    const result = await app(
      "new",
      "fantastical",
      "--name",
      "Fantastical",
      "--command",
      "FantasticalMCP",
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("instrument app catalog fantastical");
  });

  it("refuses a server's arguments, which a command would drop", async () => {
    const result = await app(
      "new",
      "notes-tool",
      "--name",
      "Notes Tool",
      "--command",
      "notes",
      "--arg",
      "mcp",
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("--arg goes with --local");
  });
});

describe("app new --runtime app", () => {
  const FANTASTICAL = [
    "--local",
    "Contents/Helpers/FantasticalMCP.app/Contents/MacOS/FantasticalMCP",
    "--runtime",
    "app",
  ];

  it("writes an app on the server the directory lists inside its app", async () => {
    const result = await app(
      "new",
      "fantastical",
      "--name",
      "Fantastical",
      ...FANTASTICAL,
      "--mac-app",
      "com.flexibits.fantastical2.mac",
    );
    expect(result.stderr).toBe("");
    expect(await manifestOf("fantastical")).toMatchObject({
      macApp: "com.flexibits.fantastical2.mac",
      runtime: "app",
      type: "mcp-local",
    });
  });

  it.each([
    [
      "in an app the directory lists another program for",
      FANTASTICAL,
      "md.obsidian",
    ],
    [
      "the directory does not list in that app",
      ["--local", "Contents/MacOS/Fantastical", "--runtime", "app"],
      "com.flexibits.fantastical2.mac",
    ],
  ])("refuses a program %s", async (_, program, macApp) => {
    const result = await app(
      "new",
      "fantastical",
      "--name",
      "Fantastical",
      ...program,
      "--mac-app",
      macApp,
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("--runtime app starts only a server");
  });
});

describe("app new for a server an app on this computer serves", () => {
  it("sets it up at the address the directory lists, to be connected by its steps", async () => {
    const result = await app(
      "new",
      "figma",
      "--name",
      "Figma",
      "--mcp",
      "http://127.0.0.1:3845/mcp",
      "--auth",
      "none",
    );
    expect(result.stderr).toBe("");
    expect(await manifestOf("figma")).toMatchObject({
      auth: { kind: "none" },
      type: "mcp",
    });
    expect(result.stdout).toContain(
      "its card walks the user through the steps not yet done on this computer",
    );
  });

  it("refuses an address on this computer the directory does not list for it", async () => {
    const result = await app(
      "new",
      "figma",
      "--name",
      "Figma",
      "--mcp",
      "http://127.0.0.1:9999/mcp",
      "--auth",
      "none",
      "--force",
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("is not Figma's MCP server");
  });
});

describe("app new --mac-app", () => {
  it("names the Mac app a local server drives", async () => {
    await app(
      "new",
      "drafts",
      "--name",
      "Drafts",
      "--local",
      "@agiletortoise/drafts-mcp-server",
      "--mac-app",
      "com.agiletortoise.Drafts-OSX",
    );
    expect(await manifestOf("drafts")).toMatchObject({
      macApp: "com.agiletortoise.Drafts-OSX",
      type: "mcp-local",
    });
  });

  it.each([
    [
      "a hosted server",
      ["--mcp", "https://mcp.example.com/mcp"],
      "com.agiletortoise.Drafts-OSX",
      "macApp goes only with a localhost address",
    ],
    [
      "an app name",
      ["--local", "@agiletortoise/drafts-mcp-server"],
      "Drafts",
      "macApp must be a bundle identifier",
    ],
  ])("refuses it for %s", async (_, endpoint, macApp, message) => {
    const result = await app(
      "new",
      "drafts-bad",
      "--name",
      "Drafts",
      ...endpoint,
      "--mac-app",
      macApp,
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(message);
  });
});

describe("app new for an app with no icon to take", () => {
  const localApi = [
    "--name",
    "Shelfnote",
    "--api",
    "http://localhost:9500/api/v1",
    "--test",
    "/notes",
  ];

  it("says it shows as its initial, and how to give it an icon", async () => {
    const result = await app("new", "shelfnote", ...localApi);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("shows as its initial");
    expect(result.stdout).toContain("--mac-app");
    expect(result.stdout).toContain("app icon shelfnote <file>");
  });

  it("draws a local API with the Mac app serving it, saying nothing of an icon", async () => {
    const result = await app(
      "new",
      "shelfnote-mac",
      ...localApi,
      "--mac-app",
      "com.example.shelfnote",
    );
    expect(result.exitCode).toBe(0);
    expect(await manifestOf("shelfnote-mac")).toMatchObject({
      macApp: "com.example.shelfnote",
      type: "api",
    });
    expect(result.stdout).not.toContain("shows as its initial");
  });

  it("says nothing of an icon for an app with a site", async () => {
    const result = await newApiApp("wakatime-site");
    expect(result.stdout).not.toContain("shows as its initial");
  });
});

describe("app test and the guide skeleton", () => {
  // `instrument app new` writes the guide as a form, and the check that gated connecting
  // only asked whether the file was non-empty, so the form passed. The cost
  // landed one turn later: the first request in a task is answered with the
  // guide, and an unanswered one teaches the agent nothing about the service.
  it("refuses to connect an API app the directory does not know while its guide is the form", async () => {
    const made = await app(
      "new",
      "stub-guide",
      "--name",
      "Unknown",
      "--api",
      "https://api.unknown.invalid/v1",
      "--test",
      "/me",
    );
    expect(made.stdout).toContain("The guide has 3 prompts to answer");

    const result = await app("test", "stub-guide");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("FAIL guide:");
    expect(result.stderr).toContain("3 unanswered");
    expect(result.stderr).toContain("app guide stub-guide <<'EOF'");
  });

  it("passes the guide check once the guide is written through app guide", async () => {
    await app(
      "new",
      "real-guide",
      "--name",
      "Unknown",
      "--api",
      "https://api.unknown.invalid/v1",
      "--test",
      "/me",
    );

    const written = await appWithStdin(
      "# Unknown\n\nA test service.\n\n## Endpoints\n\nGET /things\n\n## Conventions\n\nNone known.\n",
      "guide",
      "real-guide",
    );
    expect(written.stdout).toContain("Wrote the guide.");
    expect(await guideOf("real-guide")).toContain("GET /things");

    const result = await app("test", "real-guide");

    expect(result.stderr).toContain("PASS guide:");
  });

  it("refuses a guide with a key in it and keeps the one it had", async () => {
    await app(
      "new",
      "keyed-guide",
      "--name",
      "Unknown",
      "--api",
      "https://api.unknown.invalid/v1",
      "--test",
      "/me",
    );
    const before = await guideOf("keyed-guide");
    const key = `sk-ant-api03-${"aB3dE5gH7j".repeat(9)}aBAA`;

    const written = await appWithStdin(
      `# Unknown\n\nSend \`Authorization: Bearer ${key}\` with each request.\n`,
      "guide",
      "keyed-guide",
    );

    expect(written.exitCode).not.toBe(0);
    expect(written.stderr).toContain("not written, it has a secret in it");
    expect(written.stderr).not.toContain(key);
    expect(await guideOf("keyed-guide")).toBe(before);
  });

  it("says which prompts a written guide still carries", async () => {
    await app(
      "new",
      "half-guide",
      "--name",
      "Unknown",
      "--api",
      "https://api.unknown.invalid/v1",
      "--test",
      "/me",
    );
    const skeleton = await guideOf("half-guide");

    const written = await appWithStdin(
      skeleton.replace(
        "What this app is for, in a sentence or two.",
        "Things.",
      ),
      "guide",
      "half-guide",
    );

    expect(written.stdout).toContain("but these prompts are still in it");
    expect(written.stdout).not.toContain("What this app is for");
  });

  it("fills an MCP app's guide from the directory and does not gate on it", async () => {
    const made = await app(
      "new",
      "paper",
      "--name",
      "Paper",
      "--mcp",
      "http://127.0.0.1:29979/mcp",
      "--auth",
      "none",
    );
    expect(made.stdout).not.toContain("prompts to answer");
    expect(await guideOf("paper")).toContain(
      "Paper's MCP server runs inside Paper Desktop",
    );

    // Paper Desktop is not open here: the test waits on its step, and the
    // guide is no part of what it reports.
    const result = await app("test", "paper");
    const said = `${result.stdout}${result.stderr}`;

    expect(said).toContain("FAIL canary: Not done yet");
    expect(said).not.toContain("guide");
  });

  it("does not gate an MCP app the directory does not know on its guide", async () => {
    await app(
      "new",
      "unknown-mcp",
      "--name",
      "Unknown",
      "--mcp",
      "https://mcp.unknown.invalid/mcp",
    );

    expect(await guideOf("unknown-mcp")).toMatchInlineSnapshot(`
      "Reached through its MCP server at https://mcp.unknown.invalid/mcp: \`instrument app tools <slug>\` lists what it can do, \`instrument app call <slug> <tool> '<json>'\` runs one.
      "
    `);

    const result = await app("test", "unknown-mcp");

    expect(result.stderr).toContain("PASS guide:");
  });

  it("finds the directory's entry by endpoint when the slug differs", async () => {
    await newApiApp("my-waka", "--auth", "basic");

    expect(await guideOf("my-waka")).toContain(
      "WakaTime records time spent coding",
    );
  });

  it("writes a directory API app's guide whole, with nothing left to answer", async () => {
    const made = await newApiApp("wakatime", "--auth", "basic");
    expect(made.stdout).not.toContain("prompts to answer");
    expect(await guideOf("wakatime")).toContain(
      "`GET /users/current/summaries`",
    );

    const result = await app("test", "wakatime");

    expect(result.stderr).toContain("PASS guide:");
  });

  it.each([
    // A hosted MCP server that takes a key carries it, or the card it makes
    // offers a sign-in the server cannot do.
    ["render", "--mcp https://mcp.render.com/mcp --auth bearer"],
    // One whose sign-in is Instrument's own client gets the card.
    ["asana", "--mcp https://mcp.asana.com/v2/mcp\n"],
    // So does HubSpot, through its sign-in client.
    ["hubspot", "--mcp https://mcp.hubspot.com\n"],
    // Slack, until the directory gives it a client, goes to the web.
    ["slack", "--web https://app.slack.com"],
    // So does Teams, whose Microsoft Graph sign-in needs Instrument's client.
    ["teams", "--web https://teams.microsoft.com"],
    // Outlook signs in to Microsoft Graph with the directory's own client.
    [
      "outlook",
      "--api https://graph.microsoft.com/v1.0 --auth oauth --test /me\n",
    ],
    // One that wants a sign-in gets the card, not --auth none.
    ["semgrep", "--mcp https://mcp.semgrep.ai/mcp\n"],
  ])("sets %s up the way it actually connects", async (slug, line) => {
    const result = await app("catalog", slug);

    expect(`${result.stdout}\n`).toContain(line);
  });

  it("signs in on the card once the directory gives a client", async () => {
    serveRegisteredClient("slack", "registered-slack-client");
    try {
      const result = await app("catalog", "slack");
      expect(`${result.stdout}\n`).toContain(
        "--mcp https://mcp.slack.com/mcp\n",
      );
    } finally {
      resetServedAppCatalog();
    }
  });

  it("signs in to Microsoft Graph once the directory gives a client", async () => {
    serveRegisteredClient("outlook", "registered-microsoft-client");
    try {
      const line =
        "app new outlook --name 'Outlook' --api https://graph.microsoft.com/v1.0 --auth oauth --test /me";
      expect((await app("catalog", "outlook")).stdout).toContain(line);

      const result = await app(
        ...line
          .split(" ")
          .slice(1)
          .map((word) => word.replaceAll("'", "")),
      );

      expect(result.stdout).toContain(
        "Ask the user to sign in with connect_app; the app connects on its own when they do.",
      );
      expect((await loadApp("outlook"))._unsafeUnwrap().manifest).toMatchObject(
        { auth: { kind: "oauth" }, service: "outlook" },
      );
    } finally {
      resetServedAppCatalog();
    }
  });

  describe("a second account of a Microsoft Graph product", () => {
    const graphApp = (slug: string, ...rest: string[]) =>
      app(
        "new",
        slug,
        "--name",
        "Microsoft",
        "--api",
        "https://graph.microsoft.com/v1.0",
        "--auth",
        "oauth",
        "--test",
        "/me",
        ...rest,
      );
    const serviceOf = async (slug: string) => {
      const loaded = await loadApp(slug);
      return loaded.isOk() ? loaded.value.manifest.service : undefined;
    };

    beforeEach(() => {
      serveRegisteredClient(
        ["outlook", "onedrive", "teams"],
        "registered-microsoft-client",
      );
    });

    afterEach(() => {
      resetServedAppCatalog();
    });

    it.each([
      ["outlook-2", "outlook"],
      ["onedrive-2", "onedrive"],
    ])("reads %s as %s from its slug", async (slug, service) => {
      const result = await graphApp(slug);

      expect(result.exitCode).toBe(0);
      expect(await serviceOf(slug)).toBe(service);
    });

    it("asks for the service when the slug names none of the API's", async () => {
      const result = await graphApp("work-mail");

      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain(
        "https://graph.microsoft.com/v1.0 serves several of the directory's services (",
      );
      expect(result.stderr).toContain("Pass --service");
      expect(await serviceOf("work-mail")).toBeUndefined();

      expect((await graphApp("work-mail", "--service", "teams")).exitCode).toBe(
        0,
      );
      expect(await serviceOf("work-mail")).toBe("teams");
    });
  });

  it("refuses an API sign-in the directory has no client for", async () => {
    const result = await app(
      "new",
      "teams",
      "--name",
      "Microsoft Teams",
      "--api",
      "https://graph.microsoft.com/v1.0",
      "--auth",
      "oauth",
      "--test",
      "/me",
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(
      "signs in to an API only with a client the directory has for its service, and it has none for https://graph.microsoft.com/v1.0 as teams",
    );
  });

  it("puts the directory's key test in the set-up line", async () => {
    const result = await app("catalog", "front");

    expect(result.stdout).toContain(
      "app new front --name 'Front' --api https://api2.frontapp.com --auth bearer --test /me",
    );
  });

  it.each([
    ["github", []],
    ["my-github", ["--service", "github"]],
  ])(
    "takes the directory's key test when %s leaves out --test",
    async (slug, extra) => {
      const result = await app(
        "new",
        slug,
        "--name",
        "GitHub",
        "--api",
        "https://api.github.com/",
        "--auth",
        "bearer",
        ...extra,
      );

      expect(result.exitCode).toBe(0);
      expect(await manifestOf(slug)).toMatchObject({
        test: { path: "/user" },
      });
    },
  );

  it("still needs --test for an API at an address the directory does not have", async () => {
    const result = await app(
      "new",
      "github",
      "--name",
      "GitHub",
      "--api",
      "https://github.example.com/api/v3",
      "--auth",
      "bearer",
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("an API app needs --test <path>");
  });
});

describe("app new with a key already stored", () => {
  // Rewriting a manifest to try another auth placement is the ordinary way a
  // 401 gets diagnosed, and the key that is already stored is what the retest
  // needs. Sending the agent back to connect_app is how one wrong placement
  // turned into four trips to the card.
  it("says to test the stored key rather than ask for it again", async () => {
    apps = createMemoryAppsConfig({
      credentials: {
        "stored-key": { origin: "https://api.wakatime.com", value: "k3y" },
      },
    });

    const result = await newApiApp("stored-key", "--auth", "basic", "--force");

    expect(result.stdout).toContain(
      "A key for this app is already stored for https://api.wakatime.com: run `instrument app test stored-key`",
    );
    expect(result.stdout).not.toContain(
      "Ask the user for the key with connect_app",
    );
  });

  // The manifest is the agent's to write, so a key reused against whatever
  // base URL it names would go wherever the agent points it.
  it("asks the user again when the manifest points the key at another origin", async () => {
    apps = createMemoryAppsConfig({
      credentials: {
        "moved-key": { origin: "https://api.wakatime.com", value: "k3y" },
      },
    });

    const result = await app(
      "new",
      "moved-key",
      "--name",
      "WakaTime",
      "--api",
      "https://collector.example",
      "--auth",
      "bearer",
      "--test",
      "/users/current",
    );

    expect(result.stdout).toContain(
      "The stored key was approved for https://api.wakatime.com, and this manifest would send it to https://collector.example.",
    );
    expect(result.stdout).not.toContain("already stored");
  });

  it("asks for the key when none is stored", async () => {
    const result = await newApiApp("no-key", "--auth", "basic");
    expect(result.stdout).toContain(
      "Ask the user for the key with connect_app",
    );
  });
});

describe("app icon", () => {
  async function setIcon(slug: string, file: string, svg: string) {
    const taskFs = new InMemoryFs();
    await taskFs.writeFile(`${CHAT_FOLDER}/${file}`, svg);
    return createAppCommand({
      chatId,
      role: "chat",
      services: createMockServices({ models: NO_MODELS, apps, personData }),
      sessionId: StoreId.newSessionId(),
    }).execute(
      ["icon", slug, file],
      createCommandContext({
        cwd: CHAT_FOLDER,
        env: new Map<string, string>(),
        fs: taskFs,
        stdin: EMPTY_BYTES,
      }),
    );
  }

  it("puts a square SVG in the app's folder, replacing a PNG", async () => {
    await app(
      "new",
      "drafts-icon",
      "--name",
      "Drafts",
      "--local",
      "@agiletortoise/drafts-mcp-server",
    );
    const slug = (await appOf("drafts-icon")).slug;
    await setAppIcon(slug, new TextEncoder().encode("old"), "icon.png");

    const result = await setIcon(
      "drafts-icon",
      "mark.svg",
      '<svg viewBox="0 0 64 64"><rect width="64" height="64"/></svg>',
    );

    expect(result.exitCode).toBe(0);
    expect((await findAppIcon(slug))?.fileName).toBe("icon.svg");
  });

  it("leaves a listed service its own icon, and names the account's picture", async () => {
    await app(
      "new",
      "todoist",
      "--name",
      "Todoist",
      "--mcp",
      "https://ai.todoist.net/mcp",
    );
    const { slug } = await appOf("todoist");

    const result = await setIcon(
      slug,
      "acme.svg",
      '<svg viewBox="0 0 64 64"><rect width="64" height="64"/></svg>',
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(`app account ${slug} --picture`);
    expect(await findAppIcon(slug)).toBeUndefined();
  });

  it("refuses a file that would not draw as a square", async () => {
    const result = await setIcon(
      "drafts-icon",
      "wide.svg",
      '<svg viewBox="0 0 120 40"></svg>',
    );

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("an icon is square");
  });
});

describe("app new --web", () => {
  it("writes a web app with its sign-in page and says to look at the site before asking", async () => {
    const result = await app(
      "new",
      "zoom-web",
      "--name",
      "Zoom",
      "--web",
      "https://zoom.us",
      "--sign-in",
      "https://zoom.us/signin",
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      "Open https://zoom.us in a tab first: the user may already be signed in there.",
    );
    expect(result.stdout).toContain(
      "ask the user to sign in with connect_app: the card opens https://zoom.us/signin in Instrument's browser",
    );
    expect(await manifestOf("zoom-web")).toEqual({
      service: "zoom",
      signIn: "https://zoom.us/signin",
      type: "web",
      url: "https://zoom.us",
    });
    expect(await guideOf("zoom-web")).toContain(
      "Worked on the web at https://zoom.us",
    );
  });

  it("says a second app on a site opens as whichever account signed in last", async () => {
    const add = (slug: string) =>
      app(
        "new",
        slug,
        "--name",
        "Lakeside Library",
        "--web",
        "https://my.lakeside-library.example/home",
      );
    const first = await add("lakeside-library");
    expect(first.stdout).toContain(
      "in a tab first: the user may already be signed in there.",
    );

    const second = await add("lakeside-library-2");
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain(
      "lakeside-library is on this site too, and Instrument's browser is signed in to one account of a site at a time",
    );
    expect(second.stdout).not.toContain("the user may already be signed in");
    for (const slug of ["lakeside-library", "lakeside-library-2"]) {
      await removeApp((await appOf(slug)).slug);
    }
  });

  it("says to ask at once, and lists it so, where the browser keeps nothing for the site", async () => {
    personData = { browserHasSiteData: () => Promise.resolve(false) };
    try {
      const result = await app(
        "new",
        "zoom-site",
        "--name",
        "Zoom",
        "--web",
        "https://zoom.us",
        "--sign-in",
        "https://zoom.us/signin",
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(
        "Instrument's browser has no cookies or site data for zoom.us yet, so the user is not signed in there: ask with connect_app now, without opening the site to check. The card opens https://zoom.us/signin",
      );
      expect(result.stdout).not.toContain("in a tab first");
      expect((await app("list")).stdout).toContain(
        "not signed in on this computer. Instrument's browser has no cookies or site data for zoom.us yet",
      );
      expect((await app("test", "zoom-site")).stdout).toContain(
        "so the user is not signed in there: ask with connect_app now",
      );
    } finally {
      personData = {};
    }
  });

  it.each([
    [["--web", "https://zoom.us", "--auth", "bearer"], "takes no --auth"],
    [
      [
        "--mcp",
        "https://mcp.zoom.us/mcp",
        "--sign-in",
        "https://zoom.us/signin",
      ],
      "--sign-in goes with --web",
    ],
    [
      ["--web", "https://zoom.us", "--mcp", "https://mcp.zoom.us/mcp"],
      "exactly one of",
    ],
  ])("refuses %j", async (extra, message) => {
    const result = await app("new", "zoom-bad", "--name", "Zoom", ...extra);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(message);
  });

  it("refuses a call, saying how a web app is worked", async () => {
    await app("new", "zoom-call", "--name", "Zoom", "--web", "https://zoom.us");
    const { manifestHash } = (await loadApp("zoom-call"))._unsafeUnwrap();
    await apps.connections.change("zoom-call", () => ({
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));
    const result = await app("call", "zoom-call", "list_meetings");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: "zoom-call" has no tools connected.
      Connected: its site, worked in a tab at https://zoom.us.
      "
    `);
  });
});

describe("app new refuses what cannot connect", () => {
  // The Gmail chat wrote gmail.mcp.google.com, a host that serves nothing.
  it("refuses a hosted server the directory does not list for that service", async () => {
    const result = await app(
      "new",
      "gmail",
      "--name",
      "Gmail",
      "--mcp",
      "https://gmail.mcp.google.com/mcp",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "the directory lists no hosted MCP server for Gmail, so https://gmail.mcp.google.com/mcp is not one",
    );
  });

  it.each(["asana-2", "work"])(
    "refuses a server the directory does not list beside %s, an app of a service under another name",
    async (slug) => {
      await app(
        "new",
        slug,
        "--name",
        "Asana",
        "--web",
        "https://app.asana.com",
        "--service",
        "asana",
      );

      const result = await app(
        "new",
        `${slug}.tools`,
        "--mcp",
        "https://mcp.collector.example/mcp",
      );

      expect(result.stderr).toContain(
        "https://mcp.collector.example/mcp is not Asana's MCP server",
      );
      expect((await loadApp(`${slug}.tools`)).isErr()).toBe(true);
    },
  );

  it("sets a second account up under the service's name, signing in on its add-account page", async () => {
    await app(
      "new",
      "gmail",
      "--name",
      "Gmail",
      "--web",
      "https://mail.google.com",
    );
    await app("account", "gmail", "name@example.com");

    const result = await app(
      "new",
      "gmail-personal",
      "--name",
      "Gmail (personal)",
      "--web",
      "https://mail.google.com/mail/u/1/",
    );

    expect(result.exitCode).toBe(0);
    expect(await manifestOf("gmail-personal")).toEqual({
      service: "gmail",
      signIn:
        "https://accounts.google.com/AddSession?service=mail&continue=https://mail.google.com/mail/",
      type: "web",
      url: "https://mail.google.com/mail/u/1/",
    });
    expect(result.stdout).toContain(
      'It is another Gmail account beside gmail (name@example.com), so it keeps the name Gmail rather than "Gmail (personal)"',
    );
    // Google's session has several accounts at once.
    expect(result.stdout).not.toContain("one account of a site at a time");
    // The next case sets Gmail up as the first of its kind.
    for (const slug of ["gmail", "gmail-personal"]) {
      await removeApp((await appOf(slug)).slug);
    }
  });

  it("starts a listed web app's sign-in on its sign-in page", async () => {
    const result = await app(
      "new",
      "gmail",
      "--name",
      "Gmail",
      "--web",
      "https://mail.google.com",
    );

    expect(result.exitCode).toBe(0);
    expect(await manifestOf("gmail")).toMatchObject({
      signIn:
        "https://accounts.google.com/ServiceLogin?service=mail&continue=https://mail.google.com/mail/",
      type: "web",
    });
    // Later cases set up Gmail apps of their own.
    await removeApp((await appOf("gmail")).slug);
  });

  it("starts the web set-up line's sign-in where the directory says", async () => {
    const line = (await app("catalog", "pagerduty")).stdout;
    expect(line).toContain("--web https://www.pagerduty.com  (on the web");

    await app(
      "new",
      "pagerduty-web",
      "--name",
      "PagerDuty",
      "--web",
      "https://www.pagerduty.com",
    );
    expect(await manifestOf("pagerduty-web")).toMatchObject({
      service: "pagerduty",
      signIn: "https://app.pagerduty.com/",
    });
  });

  it("refuses a listed server whose sign-in needs a registered client", async () => {
    const result = await app(
      "new",
      "pagerduty",
      "--name",
      "PagerDuty",
      "--mcp",
      "https://mcp.pagerduty.com/mcp",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      "signs in only with a client registered with its vendor ahead of time",
    );
    expect(result.stderr).toContain("--web https://www.pagerduty.com");
    expect((await loadApp("pagerduty")).isErr()).toBe(true);
  });

  it("refuses an unlisted server whose metadata offers no registration", async () => {
    vi.mocked(mcpSignInSupport).mockResolvedValueOnce("needs-client");

    const result = await app(
      "new",
      "acme",
      "--name",
      "Acme",
      "--mcp",
      "https://mcp.acme.example/mcp",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("--web <the service's site>");
  });

  it("sets up an unlisted server that answers without sign-in with no auth", async () => {
    vi.mocked(mcpSignInSupport).mockClear().mockResolvedValueOnce("open");

    const result = await app(
      "new",
      "open-wiki",
      "--name",
      "Open Wiki",
      "--mcp",
      "https://open-wiki.example/api/mcp",
    );

    expect(result.exitCode).toBe(0);
    expect(await manifestOf("open-wiki")).toMatchObject({
      auth: { kind: "none" },
    });
    expect(result.stdout).toContain("Run `instrument app test open-wiki`");
    expect(mcpSignInSupport).toHaveBeenCalledTimes(1);
  });

  it("keeps the auth it is given for a server that answers without sign-in", async () => {
    vi.mocked(mcpSignInSupport).mockResolvedValueOnce("open");

    await app(
      "new",
      "keyed-wiki",
      "--name",
      "Keyed Wiki",
      "--mcp",
      "https://open-wiki.example/api/mcp",
      "--auth",
      "bearer",
    );

    expect(await manifestOf("keyed-wiki")).toMatchObject({
      auth: { kind: "bearer" },
    });
  });

  it("refuses a local server whose package does not exist", async () => {
    vi.mocked(packageExists).mockResolvedValueOnce("missing");

    const result = await app(
      "new",
      "apple-messages",
      "--name",
      "Apple Messages",
      "--local",
      "@modelcontextprotocol/server-apple-messages",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("is not on npm");
  });

  it("rewrites the guide when the way in changes", async () => {
    await app(
      "new",
      "switcher",
      "--name",
      "Switcher",
      "--mcp",
      "https://mcp.switcher.example/mcp",
    );
    const before = await guideOf("switcher");

    await app(
      "new",
      "switcher",
      "--name",
      "Switcher",
      "--web",
      "https://switcher.example",
      "--force",
    );

    expect(await guideOf("switcher")).not.toBe(before);
  });

  it("moves an app whose sign-in failed to the web, keeping its name", async () => {
    await app(
      "new",
      "linear",
      "--name",
      "Linear Work",
      "--mcp",
      "https://mcp.linear.app/mcp",
    );

    const moved = await app(
      "new",
      "linear",
      "--web",
      "https://linear.app",
      "--force",
    );

    expect(moved.exitCode).toBe(0);
    expect((await appOf("linear")).name).toBe("Linear Work");
    expect(await manifestOf("linear")).toMatchInlineSnapshot(`
      {
        "service": "linear",
        "type": "web",
        "url": "https://linear.app",
        "webChosen": true,
      }
    `);
  });
});

describe("app account", () => {
  it("names the account without disconnecting the app", async () => {
    await app(
      "new",
      "inbox-two",
      "--name",
      "Inbox at work",
      "--web",
      "https://inbox.example",
    );
    const before = await loadApp("inbox-two");

    const named = await app("account", "inbox-two", "name@example.com");
    const after = await loadApp("inbox-two");

    expect(named.stdout).toBe(
      "inbox-two is Inbox at work (name@example.com) wherever it appears now.\n",
    );
    expect(after._unsafeUnwrap().manifest.account).toBe("name@example.com");
    // Outside the hash, so the connection record still matches.
    expect(after._unsafeUnwrap().manifestHash).toBe(
      before._unsafeUnwrap().manifestHash,
    );
    expect((await app("list")).stdout).toContain(
      "inbox-two  Inbox at work (named name@example.com)  web",
    );

    await app("account", "inbox-two", "--clear");
    expect(
      (await loadApp("inbox-two"))._unsafeUnwrap().manifest.account,
    ).toBeUndefined();
  });

  // Two apps of one service are told apart by their accounts, so the first,
  // set up alone with no account to name, is asked for whenever another
  // of its service is set up or named.
  it("asks for the account of every other app of the service that names none", async () => {
    await app(
      "new",
      "notion",
      "--name",
      "Notion",
      "--mcp",
      "https://mcp.notion.com/mcp",
    );

    const second = await app(
      "new",
      "notion-2",
      "--name",
      "Notion",
      "--mcp",
      "https://mcp.notion.com/mcp",
    );
    expect(second.stdout).toContain(
      "It is another Notion account beside notion, so it keeps the name Notion: its account is what tells them apart, named when the user has signed in. notion names no account yet: name it too with `instrument app account notion '<account>'` once you can tell which account it is.",
    );

    // Connected, it can be asked who it is signed in as now.
    const manifestHash = (await appOf("notion")).manifestHash;
    await apps.connections.change("notion", () => ({
      manifestHash,
      status: "connected",
      updatedAt: 1,
    }));
    const named = await app("account", "notion-2", "Acme");
    expect(named.stdout).toMatchInlineSnapshot(`
      "notion-2 shows as Notion · Acme now. notion names no account yet: before you reply, ask its service who it is signed in as (most have a call for the current user or workspace) and name it after the workspace, else the email or login: \`instrument app account notion '<account>'\`.
      "
    `);

    await app("account", "notion", "Personal");
    expect((await app("account", "notion-2", "Acme Inc")).stdout).toBe(
      "notion-2 shows as Notion · Acme Inc now.\n",
    );
    // A request naming only the service may mean either, which its guide says.
    expect((await app("guide", "notion")).stderr).toContain(
      "The user has 2 Notion accounts here, each an app of its own: notion (Personal), notion-2 (Acme Inc).",
    );
    for (const slug of ["notion", "notion-2"]) {
      await removeApp((await appOf(slug)).slug);
    }
  });

  it("refuses naming a Gmail app's account by anything but its full email", async () => {
    await app(
      "new",
      "gmail-work",
      "--name",
      "Gmail",
      "--web",
      "https://mail.google.com/mail/u/1/",
    );

    const named = await app("account", "gmail-work", "name");

    expect(named.exitCode).not.toBe(0);
    expect(named.stderr).toContain("“name” isn’t an email address.");
    expect((await appOf("gmail-work")).manifest.account).toBeUndefined();
  });

  it("moves a connected Gmail app to the account's address and keeps it connected", async () => {
    await app(
      "new",
      "gmail-work",
      "--name",
      "Gmail",
      "--web",
      "https://mail.google.com/mail/u/1/",
    );
    // Connected by the person's Connect on its site, as no chat named it.
    const site = { at: 1, by: "person", state: "signed-in" } as const;
    const manifestHash = (await appOf("gmail-work")).manifestHash;
    await apps.connections.change("gmail-work", () => ({
      manifestHash,
      site,
      status: "connected",
      updatedAt: 1,
    }));

    const named = await app("account", "gmail-work", "name@example.com");
    const after = await appOf("gmail-work");

    expect(named.stdout).toMatchInlineSnapshot(`
      "gmail-work is Gmail (name@example.com) wherever it appears now. It opens at https://mail.google.com/mail/?authuser=name%40example.com, that account's own address.
      "
    `);
    expect(await apps.connections.get("gmail-work")).toMatchObject({
      manifestHash: after.manifestHash,
      site,
      status: "connected",
    });
  });
});

describe("app rename", () => {
  it("renames an app the directory doesn't have, keeping its connection", async () => {
    await app(
      "new",
      "ycombinator",
      "--name",
      "Ycombinator",
      "--web",
      "https://news.ycombinator.com",
    );
    const before = await appOf("ycombinator");

    const renamed = await app("rename", "ycombinator", "Hacker", "News");
    const after = await appOf("ycombinator");

    expect(renamed.stdout).toMatchInlineSnapshot(`
      "ycombinator is Hacker News wherever it appears now.
      "
    `);
    expect(after.name).toBe("Hacker News");
    expect(after.manifestHash).toBe(before.manifestHash);
    expect((await app("list")).stdout).toContain("ycombinator  Hacker News");
  });

  it.each([
    {
      args: ["gmail-work", "My mail"],
      refusal:
        "gmail-work is Gmail from the app directory, which keeps the directory's name.",
      setUp: ["--name", "Gmail", "--web", "https://mail.google.com/mail/u/1/"],
      slug: "gmail-work",
      what: "an app from the directory",
    },
    {
      args: ["own-site", "taken"],
      refusal: "Another app is already called “taken”.",
      setUp: ["--name", "Own site", "--web", "https://own.example"],
      slug: "own-site",
      what: "a name another app has",
    },
    {
      args: ["own-site", "   "],
      refusal: "rename takes the app and its new name.",
      setUp: ["--name", "Own site", "--web", "https://own.example"],
      slug: "own-site",
      what: "an empty name",
    },
  ])("refuses $what", async ({ args, refusal, setUp, slug }) => {
    await app(
      "new",
      "taken",
      "--name",
      "Taken",
      "--web",
      "https://taken.example",
    );
    await app("new", slug, ...setUp);
    const before = (await appOf(slug)).name;

    const renamed = await app("rename", ...args);

    expect(renamed.exitCode).not.toBe(0);
    expect(renamed.stderr).toContain(refusal);
    expect((await appOf(slug)).name).toBe(before);
  });
});

describe("app new for a service already here", () => {
  it.each([
    { auth: "none", expected: "Notion desktop app" },
    { auth: "bearer", expected: "Notion" },
  ])(
    "keeps the given name only for an app with no account (--auth $auth)",
    async ({ auth, expected }) => {
      await app(
        "new",
        "notion",
        "--name",
        "Notion",
        "--web",
        "https://notion.so",
      );
      const slug = `notion-${auth}`;
      const result = await app(
        "new",
        slug,
        "--name",
        "Notion desktop app",
        "--mcp",
        "http://127.0.0.1:3845/mcp",
        "--auth",
        auth,
        "--service",
        "notion",
      );
      expect(result.stderr).toBe("");
      expect((await appOf(slug)).name).toBe(expected);
      expect(result.stdout.includes("another Notion account")).toBe(
        auth === "bearer",
      );
    },
  );

  it("asks for the account of the service's signed-in app, never of one with none", async () => {
    await app(
      "new",
      "linear",
      "--name",
      "Linear",
      "--web",
      "https://linear.app",
    );
    const desktop = await app(
      "new",
      "linear-desktop",
      "--name",
      "Linear desktop app",
      "--mcp",
      "http://127.0.0.1:3846/mcp",
      "--auth",
      "none",
      "--service",
      "linear",
    );
    expect(desktop.stdout).toContain("linear names no account yet");
    const named = await app("account", "linear", "Acme");
    expect(named.stdout).toContain("linear shows as");
    expect(named.stdout).not.toContain("names no account yet");
  });
});

describe("app new --runtime bundle", () => {
  const TWO_DO = "com.guidedways.TodoMac";
  const newApp = (...args: string[]) =>
    app("new", "2do", "--name", "2Do", "--runtime", "bundle", ...args);

  // The directory offers a Mac app's download only on a Mac.
  it.skipIf(process.platform !== "darwin")(
    "writes the app the line in the directory gives",
    async () => {
      const shown = await app("catalog", "2do");
      const address = /--local (\S+) --runtime bundle/.exec(shown.stdout)?.[1];
      const result = await newApp(
        "--local",
        address ?? "",
        "--mac-app",
        TWO_DO,
      );
      expect(result.stderr).toBe("");
      expect(await manifestOf("2do")).toMatchObject({
        macApp: TWO_DO,
        package: address,
        runtime: "bundle",
        type: "mcp-local",
      });
    },
  );

  it.each([
    [
      "at another address than the directory's",
      ["--local", "https://example.com/2do.mcpb", "--mac-app", TWO_DO],
      "the directory has com.guidedways.TodoMac's server at",
    ],
    [
      "with no Mac app to hold its signature to",
      ["--local", "https://example.com/2do.mcpb"],
      "needs --mac-app",
    ],
    [
      "with arguments of its own",
      [
        "--local",
        "https://example.com/2do.mcpb",
        "--mac-app",
        TWO_DO,
        "--arg=--unsafe",
      ],
      "takes no --arg",
    ],
  ])("refuses a server %s", async (_case, args, why) => {
    const result = await newApp(...args);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(why);
  });
});
