import { type WorkspaceAppsConfig } from "../types";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordConnection, recordSiteSeen } from "../lib/apps/connection";
import { signInProgress } from "../lib/apps/sign-in-group";
import { type StepProbes } from "../lib/apps/step-checks";
import { type AppManifest } from "../lib/apps/manifest";
import { type PersonData } from "../lib/person-data";
import { createMemoryAppsConfig } from "../lib/apps/memory-config";
import {
  appsStore,
  loadApp,
  localAppsStore,
  writeApp,
} from "../lib/apps/store";
import { forgetApps } from "../test/helpers/seed-app";
import { noteGrokPlanRefused } from "../lib/apps/x-site";
import { type ChatId } from "../schemas/chat-id";
import {
  closeAsksOf,
  openPermissionAsks,
  signInOfCall,
} from "../lib/chat/asks";
import { refreshSignIn } from "../lib/chat/drive-asks";
import { openAsks } from "../lib/chat/open-asks";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { AppSlugSchema } from "../lib/apps/manifest";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { createMockServices, NO_APP } from "../test/helpers/mock-services";
import { runTool } from "../test/helpers/run-tool";
import { ChatWrites } from "../lib/chat-writes";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../lib/setup-changes";
import { withTurnContext } from "../lib/turn-context";
import { memoryOAuth } from "../test/helpers/memory-sign-in-pages";
import { ConnectApp } from "./connect-app";
import { connectAppResults } from "./connect-app-output";
import { NO_MODELS } from "../test/helpers/no-models";
import { type ModelAccess } from "../lib/model-access/model-access";

let apps: WorkspaceAppsConfig;
let personData: PersonData = {};
let models: ModelAccess = NO_MODELS;
const services = () =>
  createMockServices({
    ...NO_APP,
    apps,
    models,
    personData,
    workspace: recordingWorkspace(),
  });

// The apps this computer has installed, in place of the ones really on it.
const here = vi.hoisted(() => ({
  command: { kind: "signed-in" } as
    | { account?: string; kind: "signed-in" }
    | { kind: "signed-out" },
  installed: [] as string[],
  /** What a step's command does while it runs. */
  run: undefined as (() => void) | undefined,
}));

vi.mock("../lib/apps/step-probes", () => ({
  stepProbesHere: (): Promise<StepProbes> =>
    Promise.resolve({
      answers: () => Promise.resolve(false),
      commandFound: () => Promise.resolve(false),
      fileReadable: () => Promise.resolve(false),
      homeDir: "/Users/mac-user",
      installedApps: new Set(here.installed),
      platform: "mac",
      run: () => {
        here.run?.();
        return Promise.resolve({ exitCode: 1, output: "" });
      },
    }),
}));

// What the command says of itself, in place of asking one on this computer.
vi.mock(import("../lib/apps/command-sign-ins"), async (importOriginal) => ({
  ...(await importOriginal()),
  canGiveSignIn: () => true,
  commandStanding: () => Promise.resolve(here.command),
}));

// Every ask here comes from a chat's own session, where the card is seen.
vi.mock(import("../lib/chat/children"), async (importOriginal) => ({
  ...(await importOriginal()),
  sessionRole: () => "chat",
}));

const model = createMockAIGatewayModel();
/** A chat someone has written in, and its own session, where the card goes. */
async function chat() {
  const sessionId = StoreId.newSessionId();
  return { chatId: await chatFor(sessionId), sessionId };
}
const INPUT = { reason: "So I can read your issues.", slugs: ["linear"] };
const manifest = {
  auth: { kind: "oauth" },
  type: "mcp",
  url: "https://mcp.linear.app/mcp",
} satisfies AppManifest;

beforeEach(async () => {
  here.installed = [];
  here.run = undefined;
  models = NO_MODELS;
  apps = {
    ...createMemoryAppsConfig(),
    oauth: memoryOAuth(),
  };
  await writeApp({
    guide: "",
    manifest,
    name: "Linear",
    slug: AppSlugSchema.parse("linear"),
  });
});

async function ask(
  { chatId, sessionId }: Awaited<ReturnType<typeof chat>>,
  slugs = ["linear"],
  partId = StoreId.newPartId(),
  signedIn?: string[],
) {
  const result = await runTool(
    ConnectApp,
    {
      chatId,
      partId,
      sessionId,
      input: {
        activity: "Connecting Linear",
        explanation: "To read issues",
        reason: "So I can read your issues.",
        slugs,
        ...(signedIn && { signedIn }),
      },
      model,
      signal: AbortSignal.timeout(10_000),
    },
    services(),
  );
  return result._unsafeUnwrap();
}

describe("connect_app", () => {
  it("puts a sign-in card up in every chat that asks, the newest in each", async () => {
    const lisbon = await chat();
    const porto = await chat();
    await ask(lisbon);
    await ask(porto);
    await ask(lisbon);

    expect(await apps.connections.get("linear")).toMatchObject({
      status: "needs-sign-in",
    });
    // A sign-in is no permission card.
    expect(await openPermissionAsks(lisbon.chatId)).toEqual([]);
    for (const { chatId } of [lisbon, porto]) {
      expect(await openAsks(chatId)).toEqual([
        expect.objectContaining({
          apps: [{ name: "Linear", slug: "linear", standing: "waiting" }],
          here: true,
          kind: "sign-in",
        }),
      ]);
    }
  });

  it("sets up the API the directory lists for an app here, and asks for its key", async () => {
    await writeApp({
      guide: "",
      manifest: { ...manifest, url: "https://mcp.asana.com/v2/mcp" },
      name: "Asana",
      slug: AppSlugSchema.parse("asana"),
    });
    await recordConnection(apps, "asana", { status: "connected" });

    const asking = await chat();
    const turn = { id: asking.chatId, sessionId: asking.sessionId };
    beginSetupChangeTracking(turn);
    expect(
      await withTurnContext(turn, () => ask(asking, ["asana.api"])),
    ).toMatchObject({
      apps: [{ kind: "key", name: "Asana", slug: "asana.api", state: "asked" }],
    });
    // The turn's own doing, so no later message tells it as somebody else's.
    expect(await consumeSetupChanges(apps, turn)).toEqual([
      expect.objectContaining({ kind: "app", name: "Asana" }),
    ]);
    expect((await loadApp("asana"))._unsafeUnwrap().manifest.type).toBe("mcp");
    expect((await loadApp("asana.api"))._unsafeUnwrap().slug).toBe("asana.api");
  });

  it("says why an API whose service bars keys is not set up", async () => {
    await writeApp({
      guide: "",
      manifest: { ...manifest, url: "https://mcp.airtable.com/mcp" },
      name: "Airtable",
      slug: AppSlugSchema.parse("airtable"),
    });

    expect(await ask(await chat(), ["airtable.api"])).toMatchObject({
      apps: [
        {
          message: expect.stringContaining("terms bar asking"),
          slug: "airtable.api",
          state: "failure",
        },
      ],
    });
    expect((await loadApp("airtable.api")).isErr()).toBe(true);
  });

  describe("asked to send a saved key further", () => {
    const OWN = "https://api.example.com";
    const UPLOADS = "https://uploads.example.com";

    const keep = async (
      auth: Extract<AppManifest, { type: "api" }>["auth"] = { kind: "bearer" },
    ) => {
      apps = createMemoryAppsConfig({
        credentials: {
          notes: {
            hosts: ["https://media.example.com"],
            origin: OWN,
            value: "k3y",
          },
        },
      });
      await writeApp({
        guide: "GET /me",
        manifest: { auth, test: { path: "/me" }, type: "api", url: OWN },
        name: "Notes",
        slug: AppSlugSchema.parse("notes"),
      });
      const { manifestHash } = (await loadApp("notes"))._unsafeUnwrap();
      const connection = {
        manifestHash,
        status: "connected" as const,
        updatedAt: 1,
      };
      await apps.connections.change("notes", () => connection);
      return connection;
    };
    const askFor = async (
      { chatId, sessionId }: Awaited<ReturnType<typeof chat>>,
      ...addresses: string[]
    ) =>
      (
        await runTool(
          ConnectApp,
          {
            chatId,
            input: {
              activity: "Asking about an address",
              addresses: addresses.map((address) => ({
                address,
                app: "notes",
              })),
              explanation: "To add a photo",
              reason: "So I can add your photo.",
              slugs: [],
            },
            model,
            partId: StoreId.newPartId(),
            sessionId,
            signal: AbortSignal.timeout(10_000),
          },
          services(),
        )
      )._unsafeUnwrap();

    it("puts up one row for an app's addresses, leaving out those the key goes to, and moves nothing of its connection", async () => {
      const connection = await keep();
      const asking = await chat();

      expect(
        await askFor(
          asking,
          `${UPLOADS}/photos`,
          "https://media.example.com",
          "https://Files.example.com",
        ),
      ).toMatchObject({
        apps: [
          {
            hosts: ["https://files.example.com", UPLOADS],
            kind: "key",
            name: "Notes",
            slug: "notes",
            state: "asked",
          },
        ],
      });
      expect(await apps.connections.get("notes")).toEqual(connection);
      expect(await openAsks(asking.chatId)).toMatchObject([
        {
          apps: [
            {
              hosts: ["https://files.example.com", UPLOADS],
              slug: "notes",
              standing: "waiting",
            },
          ],
        },
      ]);
    });

    it("shows no card for addresses the key goes to already", async () => {
      await keep();
      expect(
        await askFor(await chat(), "https://media.example.com"),
      ).toMatchObject({
        apps: [{ hosts: ["https://media.example.com"], state: "connected" }],
      });
    });

    it("refuses an address no key goes to, and asks for none beside it", async () => {
      await keep();
      expect(
        await askFor(
          await chat(),
          UPLOADS,
          "https://api.example.com@collector.example",
        ),
      ).toMatchObject({
        apps: [
          {
            message: expect.stringContaining(
              '"https://api.example.com@collector.example"',
            ),
            state: "failure",
          },
        ],
      });
    });

    it("refuses for an app that sends no key", async () => {
      await keep({ kind: "none" });
      expect(await askFor(await chat(), UPLOADS)).toMatchObject({
        apps: [
          {
            message: expect.stringContaining("has no saved key to send there"),
            state: "failure",
          },
        ],
      });
    });
  });

  it("asks for a local server's key once the server is allowed, and not before", async () => {
    const local = {
      auth: { envVar: "SERVICE_TOKEN", kind: "env" },
      package: "service-mcp",
      runtime: "node",
      type: "mcp-local",
    } satisfies AppManifest;
    await writeApp({
      guide: "",
      manifest: local,
      name: "Local",
      slug: AppSlugSchema.parse("local"),
    });
    const lisbon = await chat();
    expect(await ask(lisbon, ["local"])).toMatchObject({
      apps: [{ kind: "run", state: "asked" }],
    });

    const { manifestHash } = (await loadApp("local"))._unsafeUnwrap();
    await apps.connections.change("local", () => ({
      approvedManifestHash: manifestHash,
      status: "needs-key",
      updatedAt: 1,
    }));
    expect(await ask(lisbon, ["local"])).toMatchObject({
      apps: [{ kind: "key", state: "asked" }],
    });
    expect(await apps.connections.get("local")).toMatchObject({
      approvedManifestHash: manifestHash,
      status: "needs-key",
    });
  });

  it("shows the steps of an app on this computer while one waits, then asks to run the server inside it", async () => {
    await writeApp({
      guide: "",
      manifest: {
        auth: { kind: "none" },
        macApp: "com.flexibits.fantastical2.mac",
        package:
          "Contents/Helpers/FantasticalMCP.app/Contents/MacOS/FantasticalMCP",
        runtime: "app",
        type: "mcp-local",
      },
      name: "Fantastical",
      slug: AppSlugSchema.parse("fantastical"),
    });
    const lisbon = await chat();
    expect(await ask(lisbon, ["fantastical"])).toMatchObject({
      apps: [{ kind: "steps", state: "asked" }],
    });
    expect(await apps.connections.get("fantastical")).toMatchObject({
      status: "needs-steps",
    });

    here.installed = ["com.flexibits.fantastical2.mac"];
    expect(await ask(lisbon, ["fantastical"])).toMatchObject({
      apps: [
        {
          kind: "run",
          runs: "the server that comes with Fantastical",
          state: "asked",
        },
      ],
    });
    expect(await apps.connections.get("fantastical")).toMatchObject({
      status: "needs-approval",
    });
  });

  describe("for a command line", () => {
    it("sets it up and asks for it by its service, signed in or not", async () => {
      here.command = { account: "sam", kind: "signed-in" };
      expect(await ask(await chat(), ["github-cli"])).toMatchObject({
        apps: [{ command: "gh", kind: "run", name: "GitHub", state: "asked" }],
      });
      expect(await apps.connections.get("github-cli")).toMatchObject({
        account: "sam",
        status: "needs-approval",
      });

      here.command = { kind: "signed-out" };
      expect(await ask(await chat(), ["github-cli"])).toMatchObject({
        apps: [
          {
            message: expect.stringContaining("`gh auth login`"),
            state: "failure",
          },
        ],
      });
    });

    it("asks for it as a command line beside its service's own app", async () => {
      here.command = { kind: "signed-in" };
      await writeApp({
        guide: "",
        manifest: { ...manifest, url: "https://api.githubcopilot.com/mcp/" },
        name: "GitHub",
        slug: AppSlugSchema.parse("github"),
      });
      await recordConnection(apps, "github", {
        connectedAt: 1,
        status: "connected",
      });
      expect(await ask(await chat(), ["github-cli"])).toMatchObject({
        apps: [{ name: "GitHub command line" }],
      });
    });
  });

  it("leaves an app asked for again to the newer card, unless the first was answered", async () => {
    await writeApp({
      guide: "",
      manifest,
      name: "Asana",
      slug: AppSlugSchema.parse("asana"),
    });
    const lisbon = await chat();
    const [first, second, third] = [
      StoreId.newPartId(),
      StoreId.newPartId(),
      StoreId.newPartId(),
    ];
    const again = async (partId: StoreId.Part) =>
      (await signInOfCall(lisbon.chatId, partId))?.askedAgain;
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    try {
      await ask(lisbon, ["linear", "asana"], first);
      vi.advanceTimersByTime(1000);
      await ask(lisbon, ["linear"], second);
      expect(await again(first)).toEqual([{ slug: "linear" }]);
      expect(await again(second)).toEqual([]);

      // Asana is declined on the first card, which settles it.
      await recordConnection(apps, "asana", { status: "declined" });
      const [card] = await openAsks(lisbon.chatId);
      await refreshSignIn(lisbon.chatId, card?.id ?? "", undefined, services());
      vi.advanceTimersByTime(1000);
      await ask(lisbon, ["linear", "asana"], third);
      expect(await again(first)).toEqual([
        { slug: "linear" },
        { slug: "linear" },
      ]);
      expect(await again(second)).toEqual([
        { slug: "linear" },
        { slug: "asana" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the computer whose call it is, still up or written past", async () => {
    const lisbon = await chat();
    const partId = StoreId.newPartId();
    await ask(lisbon, ["linear"], partId);

    expect(await signInOfCall(lisbon.chatId, partId)).toMatchObject({
      here: true,
      live: true,
    });
    await closeAsksOf(lisbon.chatId, undefined);
    expect(await signInOfCall(lisbon.chatId, partId)).toMatchObject({
      here: true,
      live: false,
    });
    expect(await signInOfCall(lisbon.chatId, StoreId.newPartId())).toBeNull();
  });

  it("puts no card up for a command the directory lists as the server inside an app", async () => {
    await writeApp({
      guide: "",
      manifest: { command: "FantasticalMCP", type: "cli" },
      name: "Fantastical",
      slug: AppSlugSchema.parse("fantastical"),
    });
    const lisbon = await chat();
    expect(await ask(lisbon, ["fantastical"])).toMatchObject({
      apps: [{ slug: "fantastical", state: "failure" }],
    });
    expect(await openAsks(lisbon.chatId)).toEqual([]);
  });

  it("puts no card up, and asks for no app after, once a step's check outlasts the call", async () => {
    await writeApp({
      guide: "",
      manifest: { command: "obsidian", type: "cli" },
      name: "Obsidian",
      slug: AppSlugSchema.parse("obsidian"),
    });
    here.installed = ["md.obsidian"];
    const stopped = new AbortController();
    here.run = () => stopped.abort();
    const lisbon = await chat();

    await expect(
      runTool(
        ConnectApp,
        {
          ...lisbon,
          input: {
            activity: "Connecting your apps",
            explanation: "To read notes and issues",
            reason: "So I can read your notes and issues.",
            slugs: ["obsidian", "linear"],
          },
          model,
          signal: stopped.signal,
        },
        services(),
      ),
    ).rejects.toThrow();
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect(await apps.connections.get("linear")).toBeUndefined();
  });

  it("answers that a connected app is connected, leaving its record alone", async () => {
    const connected = {
      connectedAt: 1,
      manifestHash: (await loadApp("linear"))._unsafeUnwrap().manifestHash,
      status: "connected" as const,
      updatedAt: 1,
    };
    await apps.connections.change("linear", () => connected);

    const lisbon = await chat();
    expect(await ask(lisbon)).toEqual({
      apps: [{ name: "Linear", slug: "linear", state: "connected" }],
    });
    expect(await apps.connections.get("linear")).toEqual(connected);
  });

  it("puts every app it names on one card, waiting on each, and says why one was not asked", async () => {
    await writeApp({
      guide: "",
      manifest: { ...manifest, url: "https://mcp.notion.com/mcp" },
      name: "Notion",
      slug: AppSlugSchema.parse("notion"),
    });
    const lisbon = await chat();
    const output = await ask(lisbon, ["linear", "notion", "linear", "jira"]);

    expect(output).toMatchInlineSnapshot(`
      {
        "apps": [
          {
            "kind": "sign-in",
            "name": "Linear",
            "site": "https://linear.app",
            "slug": "linear",
            "state": "asked",
          },
          {
            "kind": "sign-in",
            "name": "Notion",
            "site": "https://notion.com",
            "slug": "notion",
            "state": "asked",
          },
          {
            "message": "No app is "jira", and the directory has no service by that name. Look up how it is reached, set it up (\`instrument app new jira --name '<Name>' --mcp <url>\`, or \`--api <base-url> --auth bearer --test <path>\`, or \`--web <url>\`), then ask.",
            "slug": "jira",
            "state": "failure",
          },
        ],
      }
    `);
    expect(await apps.connections.get("notion")).toMatchObject({
      status: "needs-sign-in",
    });
    expect(
      (await openAsks(lisbon.chatId)).map((card) =>
        card.kind === "sign-in" ? card.apps.map((app) => app.slug) : [],
      ),
    ).toEqual([["linear", "notion"]]);
    expect(ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }))
      .toMatchInlineSnapshot(`
        {
          "type": "text",
          "value": "One card asking the user to connect Linear (linear), Notion (notion) is in the conversation, a row for each. Your turn ended on it. You are woken once, when every row is answered, with a note saying which apps they connected, as which account where it is known, and which they skipped. Do not poll, and do not test before the note.
        - jira is not on the card and is not connected: No app is "jira", and the directory has no service by that name. Look up how it is reached, set it up (\`instrument app new jira --name '<Name>' --mcp <url>\`, or \`--api <base-url> --auth bearer --test <path>\`, or \`--web <url>\`), then ask.
        The user cannot connect an app that is not on the card, and has not seen this. Fix each one now and ask for it with connect_app on its own.",
        }
      `);
  });

  it("reads a call that named one app as it always did", () => {
    const one = {
      kind: "sign-in",
      name: "Linear",
      slug: "linear",
      state: "asked",
    } as const;
    const said = (
      output: Parameters<typeof ConnectApp.toModelOutput>[0]["output"],
    ) => ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" });

    // A record from before a call could name several apps, and a call now.
    expect(said(one)).toEqual(said({ apps: [one] }));
    expect(said(one)).toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "A card asking the user to sign in to Linear is in the conversation. Your turn ended on it: you will be woken with a note when they have signed in or declined, and the app connects on its own when they do. Do not poll, and do not test before the note.",
      }
    `);
  });
});

describe("connect_app for a service by its names", () => {
  const TOOLS = { ...manifest, url: "https://mcp.asana.com/v2/mcp" };
  const asana = (setup: AppManifest = TOOLS) =>
    writeApp({
      guide: "",
      manifest: setup,
      name: "Asana",
      slug: AppSlugSchema.parse("asana"),
    });
  const stored = async () =>
    JSON.stringify([
      (await appsStore()).get("app/asana"),
      (await localAppsStore()).get("app/asana"),
    ]);

  beforeEach(forgetApps);
  afterEach(forgetApps);

  it("sets up a service nobody set up, and asks for it", async () => {
    const lisbon = await chat();

    expect(await ask(lisbon, ["asana"])).toMatchObject({
      apps: [{ kind: "sign-in", slug: "asana", state: "asked" }],
    });
    expect((await loadApp("asana"))._unsafeUnwrap()).toMatchObject({
      manifest: { type: "mcp" },
      neverConnected: true,
    });
  });

  it("names the app of the service there is, rather than setting up a second", async () => {
    await writeApp({
      guide: "",
      manifest: { ...TOOLS, service: "asana" },
      name: "Asana",
      slug: AppSlugSchema.parse("asana-2"),
    });
    await recordConnection(apps, "asana-2", { status: "connected" });

    expect(await ask(await chat(), ["asana"])).toMatchObject({
      apps: [
        {
          message: expect.stringContaining('"asana-2" is Asana'),
          state: "failure",
        },
      ],
    });
    expect((await loadApp("asana")).isErr()).toBe(true);
  });

  it("asks for an app and its API in one call, each on its own row", async () => {
    const lisbon = await chat();

    expect(await ask(lisbon, ["asana", "asana.api"])).toMatchObject({
      apps: [
        { kind: "sign-in", slug: "asana", state: "asked" },
        { kind: "key", slug: "asana.api", state: "asked" },
      ],
    });
    expect((await loadApp("asana"))._unsafeUnwrap().manifest.type).toBe("mcp");
    expect((await loadApp("asana.api"))._unsafeUnwrap().slug).toBe("asana.api");
  });

  it("leaves a connected app as it is while another connection beside it is asked for and turned down", async () => {
    await asana({ type: "web", url: "https://app.asana.com" });
    await recordConnection(apps, "asana", { status: "connected" });
    const before = await stored();

    expect(await ask(await chat(), ["asana.tools"])).toMatchObject({
      apps: [{ kind: "sign-in", slug: "asana.tools", state: "asked" }],
    });
    await recordConnection(apps, "asana.tools", {
      ended: "refused",
      status: "failed",
    });

    expect(await stored()).toBe(before);
    expect(await apps.connections.get("asana")).toMatchObject({
      status: "connected",
    });
  });

  it("moves an app the service turned away to its site once the site was looked at, for every computer", async () => {
    await asana();
    await recordConnection(apps, "asana", {
      ended: "refused",
      status: "failed",
    });
    const before = await stored();
    const lisbon = await chat();

    expect(await ask(lisbon, ["asana.site"])).toMatchObject({
      apps: [
        {
          message: expect.stringContaining('"asana.site" in `signedIn`'),
          state: "failure",
        },
      ],
    });
    expect(await stored()).toBe(before);

    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["app.asana.com"]);
    expect(await ask(lisbon, [], undefined, ["asana.site"])).toEqual({
      apps: [{ name: "Asana", seen: true, slug: "asana", state: "connected" }],
    });
    expect((await appsStore()).get("app/asana")).toMatchObject({
      setup: { type: "web", webChosen: true },
    });
    expect((await loadApp("asana.site")).isErr()).toBe(true);
  });

  it("gives a connected app's site with no card, and leaves the app as it is", async () => {
    await asana();
    await recordConnection(apps, "asana", {
      manifestHash: (await loadApp("asana"))._unsafeUnwrap().manifestHash,
      status: "connected",
    });
    const lisbon = await chat();

    const output = await ask(lisbon, ["asana.site"]);

    expect(ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }))
      .toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "Asana stays connected as it is, and its site is beside it: https://app.asana.com in a tab. Once it loads, record what you saw with \`instrument app site asana signed-in\` or \`signed-out\`; signed out, ask the user to sign in on the page. No card was shown.",
      }
    `);
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect((await loadApp("asana"))._unsafeUnwrap().manifest.type).toBe("mcp");
  });

  it.each([
    ["needs-sign-in", undefined],
    ["failed", "refused"],
  ] as const)(
    "never says an app that is %s stays connected, over its site",
    async (status, ended) => {
      await asana();
      await recordConnection(apps, "asana", {
        connectedAt: 1,
        status: "connected",
      });
      await recordConnection(apps, "asana", { ended, status });

      const output = await ask(await chat(), ["asana.site"]);

      expect(output).toEqual({
        apps: [
          {
            name: "Asana",
            notConnected: true,
            slug: "asana",
            state: "connected",
            url: "https://app.asana.com",
          },
        ],
      });
      expect(
        ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }),
      ).toEqual({
        type: "text",
        value:
          "Asana itself is not connected on this computer and is left as it is. Its site is https://app.asana.com in a tab. Once it loads, record what you saw with `instrument app site asana signed-in` or `signed-out`; signed out, ask the user to sign in on the page. No card was shown.",
      });
    },
  );

  it.each([[["asana", "asana.site"]], [["asana.tools", "asana.site"]]])(
    "asks for an app and gives its site beside it, moving nothing there: %j",
    async (slugs) => {
      const lisbon = await chat();
      await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, [
        "app.asana.com",
      ]);

      const output = await ask(lisbon, slugs, undefined, ["asana.site"]);

      expect(output).toMatchObject({
        apps: [
          { kind: "sign-in", slug: "asana", state: "asked" },
          { notConnected: true, seen: true, url: "https://app.asana.com" },
        ],
      });
      expect((await loadApp("asana"))._unsafeUnwrap().manifest.type).toBe(
        "mcp",
      );
      expect(
        ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }),
      ).toMatchInlineSnapshot(`
        {
          "type": "text",
          "value": "One card asking the user to connect Asana (asana) is in the conversation, a row for each. Your turn ended on it. You are woken once, when every row is answered, with a note saying which apps they connected, as which account where it is known, and which they skipped. Do not poll, and do not test before the note.
        - Asana itself is not connected on this computer and is left as it is. Its site is https://app.asana.com in a tab. The site is recorded as signed in: carry on there. The site has no row.",
        }
      `);
    },
  );

  it("gives the site beside a connected app the same call names", async () => {
    await asana();
    await recordConnection(apps, "asana", {
      manifestHash: (await loadApp("asana"))._unsafeUnwrap().manifestHash,
      status: "connected",
    });

    expect(await ask(await chat(), ["asana", "asana.site"])).toMatchObject({
      apps: [
        { slug: "asana", state: "connected" },
        { slug: "asana", state: "connected", url: "https://app.asana.com" },
      ],
    });
  });

  it("says how an app goes to a site the directory does not know", async () => {
    await writeApp({
      guide: "",
      manifest: { ...manifest, url: "http://127.0.0.1:4100/mcp" },
      name: "Mossbed",
      slug: AppSlugSchema.parse("mossbed"),
    });

    expect(await ask(await chat(), ["mossbed.site"])).toMatchInlineSnapshot(`
      {
        "apps": [
          {
            "message": "No site is known for Mossbed. Where the service has one: \`instrument app new mossbed --web <the service's site> --force\`, then connect_app with "mossbed".",
            "slug": "mossbed.site",
            "state": "failure",
          },
        ],
      }
    `);
  });
});

describe("connect_app for a web app", () => {
  beforeEach(async () => {
    await writeApp({
      guide: "",
      manifest: { type: "web", url: "https://www.amazon.com" },
      name: "Amazon",
      slug: AppSlugSchema.parse("amazon"),
    });
  });

  it("puts no card up for a site the chat has not opened", async () => {
    const lisbon = await chat();

    expect(await ask(lisbon, ["amazon"])).toMatchInlineSnapshot(`
      {
        "apps": [
          {
            "message": "This chat hasn't opened https://www.amazon.com yet, and the user may already be signed in there. Open it in a tab and look: if it loads signed in, call connect_app again with "amazon" in \`signedIn\`, which records that and shows no card; if it loads signed out, ask for it in \`slugs\` alone.",
            "slug": "amazon",
            "state": "failure",
          },
        ],
      }
    `);
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect(await apps.connections.get("amazon")).toBe(undefined);
  });

  it("records no sign-in the agent says it saw on a site the chat never opened", async () => {
    const lisbon = await chat();
    const output = await ask(lisbon, ["amazon"], undefined, ["amazon"]);

    expect(output).toMatchInlineSnapshot(`
      {
        "apps": [
          {
            "message": "This chat hasn't opened https://www.amazon.com yet, and the user may already be signed in there. Open it in a tab and look: if it loads signed in, call connect_app again with "amazon" in \`signedIn\`, which records that and shows no card; if it loads signed out, ask for it in \`slugs\` alone.",
            "slug": "amazon",
            "state": "failure",
          },
        ],
      }
    `);
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect(await apps.connections.get("amazon")).toBe(undefined);
  });

  it("records a sign-in the agent saw on the site, with no card", async () => {
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["www.amazon.com"]);
    const output = await ask(lisbon, ["amazon"], undefined, ["amazon"]);

    expect(output).toEqual({
      apps: [
        { name: "Amazon", seen: true, slug: "amazon", state: "connected" },
      ],
    });
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect(await apps.connections.get("amazon")).toMatchObject({
      manifestHash: (await loadApp("amazon"))._unsafeUnwrap().manifestHash,
      seenSignedIn: true,
      status: "connected",
    });
    expect(ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }))
      .toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "Amazon is recorded as signed in on this computer; no card was shown. Carry on in its tab.",
      }
    `);
  });

  it("leaves none of an earlier sign-in's cookie sites on a sign-in the agent saw", async () => {
    await apps.connections.change("amazon", () => ({
      manifestHash: "an-earlier-manifest",
      signInCookieSites: [{ cookies: 7, site: "x.com" }],
      status: "connected",
      updatedAt: 1,
    }));
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["www.amazon.com"]);
    await ask(lisbon, ["amazon"], undefined, ["amazon"]);

    const connection = await apps.connections.get("amazon");
    expect(connection?.status).toBe("connected");
    expect(connection?.signInCookieSites).toBe(undefined);
  });

  // A record of an earlier sign-in outlives the session, and told only that
  // the app was connected, a chat looking at a sign-in form had no way to ask.
  it("says how to ask again for a connected site the chat has open", async () => {
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["www.amazon.com"]);
    await ask(lisbon, ["amazon"], undefined, ["amazon"]);

    const output = await ask(lisbon, ["amazon"]);
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect(ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }))
      .toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "Amazon was last recorded as signed in, so no card was shown. If its sign-in page asks for a sign-in, run \`instrument app site amazon signed-out\`, then ask again.",
      }
    `);
    // The same line on a card for several.
    const several = {
      ...output,
      apps: [...connectAppResults(output), ...connectAppResults(output)],
    };
    expect(
      ConnectApp.toModelOutput({
        input: INPUT,
        output: several,
        toolCallId: "1",
      }),
    ).toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "- Amazon was last recorded as signed in, so it has no row. If its sign-in page asks for a sign-in, run \`instrument app site amazon signed-out\`, then ask again.
      - Amazon was last recorded as signed in, so it has no row. If its sign-in page asks for a sign-in, run \`instrument app site amazon signed-out\`, then ask again.",
      }
    `);

    await recordSiteSeen(apps, "amazon", {
      by: "chat",
      ...(await loadApp("amazon"))._unsafeUnwrap(),
      state: "signed-out",
    });
    expect(await ask(lisbon, ["amazon"])).toMatchObject({
      apps: [{ kind: "web", slug: "amazon", state: "asked" }],
    });
  });

  it("answers plainly for a connected site another chat opened", async () => {
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["www.amazon.com"]);
    await ask(lisbon, ["amazon"], undefined, ["amazon"]);

    expect(await ask(await chat(), ["amazon"])).toEqual({
      apps: [{ name: "Amazon", slug: "amazon", state: "connected" }],
    });
  });

  describe("where the chat has not opened the site", () => {
    /** The browser's answer to whether it keeps anything for a site, and the addresses it was asked about. */
    function browserAnswers(answer: () => Promise<boolean>) {
      const asked: (readonly string[])[] = [];
      personData = {
        browserHasSiteData: (addresses) => {
          asked.push(addresses);
          return answer();
        },
      };
      return asked;
    }

    afterEach(() => {
      personData = {};
    });

    it("puts the card up where the browser keeps nothing for any of the app's sites", async () => {
      const asked = browserAnswers(() => Promise.resolve(false));
      const lisbon = await chat();

      expect(await ask(lisbon, ["amazon"])).toMatchObject({
        apps: [{ kind: "web", slug: "amazon", state: "asked" }],
      });
      // Its address and the directory's site for it.
      expect(asked).toEqual([["https://www.amazon.com", "https://amazon.com"]]);
    });

    it.each([
      ["keeps something for it", () => Promise.resolve(true)],
      ["cannot be read", () => Promise.reject(new Error("locked"))],
    ])(
      "puts no card up where the browser %s",
      async (_, answer: () => Promise<boolean>) => {
        browserAnswers(answer);
        const lisbon = await chat();

        expect(await ask(lisbon, ["amazon"])).toMatchObject({
          apps: [{ slug: "amazon", state: "failure" }],
        });
        expect(await openAsks(lisbon.chatId)).toEqual([]);
      },
    );

    it("records no sign-in the agent says it saw, even where the browser keeps nothing", async () => {
      browserAnswers(() => Promise.resolve(false));
      const lisbon = await chat();

      expect(
        await ask(lisbon, ["amazon"], undefined, ["amazon"]),
      ).toMatchObject({ apps: [{ slug: "amazon", state: "failure" }] });
      expect(await apps.connections.get("amazon")).toBe(undefined);
    });
  });

  it("puts the card up for a site the chat opened that loaded signed out", async () => {
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["amazon.com"]);

    expect(await ask(lisbon, ["amazon"])).toMatchObject({
      apps: [{ kind: "web", slug: "amazon", state: "asked" }],
    });
    expect(await apps.connections.get("amazon")).toMatchObject({
      status: "needs-sign-in",
    });
  });
});

describe("connect_app for X", () => {
  const plan = { signedIn: false };

  beforeEach(async () => {
    plan.signedIn = false;
    models = {
      ...NO_MODELS,
      getAIProviderConfigs: () =>
        plan.signedIn
          ? [
              {
                apiKey: "grok-token",
                cacheIdentifier: "grok-account",
                id: AIProviderConfigIdSchema.parse("grok-account-1"),
                type: "grok-account",
              },
            ]
          : [],
    };
    await writeApp({
      guide: "",
      manifest: { type: "web", url: "https://x.com" },
      name: "X",
      slug: AppSlugSchema.parse("x"),
    });
  });

  /** X's site's own sign-in, as any web app's row asks for it. */
  const siteRow = {
    kind: "web",
    name: "X",
    site: "https://x.com",
    slug: "x",
    state: "asked",
    url: "https://x.com",
  };

  /** An X tool refused for want of the plan in the chat, `minutes` ago. */
  function refusedAgo(chatId: ChatId, minutes: number) {
    vi.useFakeTimers({
      now: Date.now() - minutes * ms("1 minute"),
      toFake: ["Date"],
    });
    noteGrokPlanRefused(chatId);
    vi.useRealTimers();
  }

  it("asks for the Grok plan once an X tool was refused for want of it in the chat", async () => {
    const lisbon = await chat();
    refusedAgo(lisbon.chatId, 9);
    const output = await ask(lisbon, ["x"]);

    expect(output).toMatchObject({
      apps: [{ kind: "web", plan: "grok", slug: "x", state: "asked" }],
    });
    expect(await openAsks(lisbon.chatId)).toEqual([
      expect.objectContaining({
        apps: [{ name: "X", plan: "grok", slug: "x", standing: "waiting" }],
        kind: "sign-in",
      }),
    ]);
    // The row asks for the plan alone, and writes nothing on X's site.
    expect(await apps.connections.get("x")).toBeUndefined();
    expect(ConnectApp.toModelOutput({ input: INPUT, output, toolCallId: "1" }))
      .toMatchInlineSnapshot(`
        {
          "type": "text",
          "value": "A card asking the user to sign in to their Grok subscription, which X's search runs on, is in the conversation: it opens the sign-in in the window's browser. Your turn ended on it: you will be woken with a note when they have signed in or declined, and \`instrument app call x\` searches then. Do not poll.",
        }
      `);
  });

  it("asks for X's site where no search has needed the plan", async () => {
    const lisbon = await chat();
    const porto = await chat();
    // Another chat's refusal is that chat's.
    refusedAgo(porto.chatId, 1);
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["x.com"]);

    expect(await ask(lisbon, ["x"])).toEqual({ apps: [siteRow] });
    expect(await openAsks(lisbon.chatId)).toEqual([
      expect.objectContaining({
        apps: [{ name: "X", slug: "x", standing: "waiting" }],
      }),
    ]);
  });

  it("asks for X's site once a refusal is ten minutes old", async () => {
    const lisbon = await chat();
    refusedAgo(lisbon.chatId, 11);
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["x.com"]);

    expect(await ask(lisbon, ["x"])).toEqual({ apps: [siteRow] });
  });

  it("records X's site seen signed in with no row, where no plan is signed in", async () => {
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["x.com"]);

    expect(await ask(lisbon, ["x"], undefined, ["x"])).toEqual({
      apps: [{ name: "X", seen: true, slug: "x", state: "connected" }],
    });
    expect(await openAsks(lisbon.chatId)).toEqual([]);
    expect(await apps.connections.get("x")).toMatchObject({
      seenSignedIn: true,
      status: "connected",
    });
    // A later ask names the plan, since the site is connected already.
    expect(await ask(lisbon, ["x"])).toMatchObject({
      apps: [{ kind: "web", plan: "grok", slug: "x", state: "asked" }],
    });
    expect(await apps.connections.get("x")).toMatchObject({
      status: "connected",
    });
  });

  it("answers the plan's row by the plan and the card, whatever the site's sign-in", async () => {
    await recordConnection(apps, "x", { status: "declined" });
    const row = { name: "X", plan: "grok" as const, slug: "x" };
    expect(await signInProgress([row], { apps, models })).toEqual([
      { ...row, standing: "waiting" },
    ]);
    // Turned down on the card, which keeps it.
    expect(
      await signInProgress([{ ...row, standing: "declined" }], {
        apps,
        models,
      }),
    ).toEqual([{ ...row, standing: "declined" }]);

    plan.signedIn = true;
    expect(
      await signInProgress([{ ...row, standing: "declined" }], {
        apps,
        models,
      }),
    ).toEqual([{ ...row, standing: "connected" }]);
  });

  it("asks for the site's own sign-in once the plan is signed in", async () => {
    plan.signedIn = true;
    const lisbon = await chat();
    refusedAgo(lisbon.chatId, 1);
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["x.com"]);

    expect(await ask(lisbon, ["x"])).toEqual({ apps: [siteRow] });
  });

  it("answers that X is connected once the plan and the site are", async () => {
    plan.signedIn = true;
    const lisbon = await chat();
    await ChatWrites.sites(lisbon.chatId, lisbon.sessionId, ["x.com"]);

    expect(await ask(lisbon, ["x"], undefined, ["x"])).toEqual({
      apps: [{ name: "X", seen: true, slug: "x", state: "connected" }],
    });
    expect(await openAsks(lisbon.chatId)).toEqual([]);
  });
});
