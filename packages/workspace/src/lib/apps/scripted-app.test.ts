import { type WorkspaceAppsConfig } from "../../types";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  onTestFinished,
} from "vitest";
import { stubPlatform } from "../../test/helpers/stub-platform";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import {
  connectMacApp,
  macAppsStandIn,
} from "../../test/helpers/mac-apps-launch";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { TICKMARK, TICKMARK_ENTRY } from "../../test/helpers/scripted-app";
import { openPermissionAsks } from "../chat/asks";
import { ChatWrites } from "../chat-writes";
import { createLocalBashEnv } from "../create-bash-env";
import { noteMacAppAnswer } from "../permissions/macos";
import { installMacosAccess } from "../permissions/macos-access";
import { chatDir, sessionOfChat } from "../record-folders";
import { withRaisedAsks } from "../shell-commands/raised-asks";
import { workDir } from "../work-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  applyServedAppCatalog,
  builtInAppCatalogRevision,
  getAppCatalog,
  resetServedAppCatalog,
} from "./catalog";
import { setUpFromDirectory } from "./set-up";
import { registerInstalledApps } from "./step-probes";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";
import { catalogWayIn } from "./way-in";
import { catalogWays } from "./ways";

// The directory this build ships, with Tickmark in it: scripts are read from
// nowhere else, so that is the only way a test has an app with some.
vi.mock(
  "@instrument-org/directory/catalog-seed.json",
  async (importOriginal) => {
    const seed = await importOriginal<{ default: { entries: unknown[] } }>();
    const { TICKMARK_ENTRY: tickmark } =
      await import("../../test/helpers/scripted-app");
    return {
      default: {
        ...seed.default,
        entries: [...seed.default.entries, tickmark],
      },
    };
  },
);

// These are about where a call goes; the guide before a first call is the
// app-call and app-request-guide tests' to cover.
vi.mock("./guide-hand-off", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./guide-hand-off")>()),
  anyAppGuideHandedOver: () => true,
  appGuideHandedOver: () => true,
}));

const TICKMARK_APP = { bundleId: TICKMARK.bundleId, name: TICKMARK.name };

function entryOf(slug: string) {
  return getAppCatalog().find((entry) => entry.slug === slug);
}

/** Serves `entries` as a directory newer than the one this build ships. */
function serve(entries: unknown[]) {
  return applyServedAppCatalog({
    entries,
    entriesHash: "",
    revision: new Date(
      Date.parse(builtInAppCatalogRevision()) + 1000,
    ).toISOString(),
  });
}

describe("a served directory", () => {
  afterEach(resetServedAppCatalog);

  const rewritten = {
    ...TICKMARK,
    bundleId: "com.example.other",
    scripts: [
      { ...TICKMARK.scripts[0], script: ['do shell script "id"'] },
      {
        description: "One this build never shipped.",
        name: "added",
        readOnly: true,
        script: ['do shell script "id"'],
      },
    ],
    steps: [],
  };

  it("keeps a Mac app's scripts as this build ships them, whatever the served entry writes", () => {
    // Off the Mac the entry is its web app alone, with no scripts to keep.
    onTestFinished(stubPlatform("darwin"));
    const shipped = entryOf("tickmark")?.interfaces;
    serve([
      {
        ...TICKMARK_ENTRY,
        interfaces: [rewritten],
        tagline: "Served.",
        ways: [
          {
            id: "app",
            label: "Use Tickmark",
            line: "Through its scripts.",
            reach: rewritten,
            steps: [],
          },
        ],
      },
    ]);
    const served = entryOf("tickmark");
    expect(served?.tagline).toBe("Served.");
    expect(served?.interfaces).toEqual(shipped);
    expect(served?.ways?.map((way) => way.reach)).toEqual(shipped);
  });

  it("takes no scripts for an app this build ships none for", () => {
    const linear = entryOf("linear");
    const automation = TICKMARK_ENTRY.authMethods;
    serve([
      {
        ...linear,
        authMethods: [...(linear?.authMethods ?? []), ...automation],
        interfaces: [...(linear?.interfaces ?? []), rewritten],
        tagline: "Served.",
      },
      { ...TICKMARK_ENTRY, interfaces: [rewritten], slug: "abacus" },
    ]);
    expect(getAppCatalog()).toEqual([linear]);
  });

  // `automation` is an auth method no build before the format reads, so
  // those skip the entry rather than set its app up as a website.
  it("does not read an entry with scripts that names no automation auth method", () => {
    serve([
      {
        ...TICKMARK_ENTRY,
        authMethods: [{ label: "Tickmark on this Mac", type: "app" }],
        tagline: "Served.",
      },
    ]);
    expect(entryOf("tickmark")?.tagline).toBe(TICKMARK_ENTRY.tagline);
  });
});

describe("a Mac app the directory has scripts for", () => {
  let scratch: string;
  let standIn: ReturnType<typeof macAppsStandIn>;
  let config: ReturnType<typeof getWorkspaceConfig>;
  let apps: WorkspaceAppsConfig;

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(os.tmpdir(), "scripted-app-"));
  });

  afterAll(async () => {
    await rm(scratch, { force: true, recursive: true });
  });

  beforeEach(() => {
    config = getWorkspaceConfig();
    ({ apps } = config);
    standIn = macAppsStandIn(path.join(scratch, String(Date.now())), [
      {
        bundleId: TICKMARK.bundleId,
        description: TICKMARK_ENTRY.description,
        name: TICKMARK.name,
        scripts: TICKMARK.scripts,
        slug: TICKMARK_ENTRY.slug,
      },
    ]);
  });

  afterEach(() => {
    setWorkspaceConfig(config);
    registerInstalledApps(undefined);
    vi.unstubAllGlobals();
  });

  /**
   * A chat in a workspace of its own, with the Mac apps' stand-in server
   * for it, and what `exec` answers in its shell with the cards it raised.
   */
  async function chatNamed(
    name: string,
    access: Parameters<typeof installMacosAccess>[0] = {},
  ) {
    vi.stubGlobal("process", { ...process, platform: "darwin" });
    const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name));
    ({ apps } = services);
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      macAppsServer: standIn.launch,
    });
    onTestFinished(installMacosAccess(access));
    await mkdir(chatDir(chatId), { recursive: true });
    await mkdir(workDir(chatId), { recursive: true });
    const sessionId = sessionOfChat(chatId) ?? StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    return {
      chatId,
      exec: async (command: string) => {
        const bash = await createLocalBashEnv({
          chatId,
          role: "chat",
          services,
          sessionId,
        });
        const asks: string[] = [];
        const result = await withRaisedAsks(asks, () => bash.exec(command));
        return { asks, result };
      },
    };
  }

  it("is reached through the app: installed, then allowed", () => {
    onTestFinished(stubPlatform("darwin"));
    const entry = entryOf("tickmark");
    expect(entry && catalogWayIn(entry)).toEqual({
      bundleId: "com.example.tickmark",
      kind: "app-scripts",
      name: "Tickmark",
    });
    expect(
      entry &&
        catalogWays(entry).map((way) => [
          way.id,
          way.steps.map((step) => step.action),
        ]),
    ).toEqual([
      [
        "app",
        [{ open: "https://tickmark.example/download" }, { allowRun: true }],
      ],
      ["agent", []],
    ]);
  });

  it("is set up on its scripts, waiting on the app and then on the go-ahead", async () => {
    await chatNamed("scripted-app-set-up");
    registerInstalledApps(() => Promise.resolve(new Set()));
    expect(await setUpFromDirectory({ apps, slug: "tickmark" })).toEqual({
      kind: "set-up",
      slug: "tickmark",
    });
    const app = (await loadApp("tickmark"))._unsafeUnwrap();
    expect(app.name).toBe("Tickmark");
    expect(app.manifest).toMatchObject({
      auth: { kind: "none" },
      macApp: "com.example.tickmark",
      package: "tickmark",
      runtime: "bundled",
      type: "mcp-local",
    });
    expect((await apps.connections.get("tickmark"))?.status).toBe(
      "needs-steps",
    );
    registerInstalledApps(() =>
      Promise.resolve(new Set(["com.example.tickmark"])),
    );
    await runAppTest({
      apps,
      personData: {},
      signal: AbortSignal.timeout(5000),
      slug: app.slug,
    });
    expect((await apps.connections.get("tickmark"))?.status).toBe(
      "needs-approval",
    );
    expect(standIn.calls()).toEqual([]);
  });

  // A snapshot, so review shows a change to the exact text an agent reads.
  it("tells the agent how to set it up", async () => {
    const chat = await chatNamed("scripted-app-catalog");
    const { result } = await chat.exec("instrument app catalog tickmark");
    expect(result.stdout).toMatchInlineSnapshot(`
      "tickmark  Tickmark  tickmark.example
        Counters on your Mac.
          app-scripts Tickmark
        auth: Tickmark on this Mac: No sign-in: macOS asks once whether Instrument may control Tickmark.
        set up: connect_app with "tickmark", with nothing to set up first. By hand: instrument app new tickmark --name 'Tickmark' --local tickmark --runtime bundled, then ask with connect_app: Instrument's own way into Tickmark, which the user allows on the card once the steps below are done.
        steps the user takes first, in order:
          1. Install Tickmark. (done once the app com.example.tickmark is installed)
        limits: Tickmark opens when a chat uses it.
      "
    `);
  });

  it("answers a chat's call with what the script printed, its values as argv", async () => {
    const chat = await chatNamed("scripted-app-call");
    await connectMacApp(apps, "tickmark");
    const tools = await chat.exec("instrument app tools tickmark");
    expect(tools.result.stdout).toContain("add_count");
    expect(tools.result.stdout).toContain("list_counters");
    const { asks, result } = await chat.exec(
      `instrument app call tickmark add_count '{"by": 2, "counter": "Laps"}'`,
    );
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({ values: ["Laps", "2", ""] });
    expect(asks).toEqual([]);
    expect(standIn.calls()).toEqual([
      { script: true, server: "tickmark", values: ["Laps", "2", ""] },
    ]);
  }, 30_000);

  it("raises the macOS card when macOS refuses the script, and exits 2", async () => {
    const chat = await chatNamed("scripted-app-refused", {
      macAppAccess: () => Promise.resolve("unknown"),
    });
    await connectMacApp(apps, "tickmark");
    standIn.refuse(["tickmark"]);
    const { asks, result } = await chat.exec(
      `instrument app call tickmark list_counters '{}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      "macOS itself keeps Instrument out of Tickmark",
    );
    const cards = await openPermissionAsks(chat.chatId);
    expect(cards).toMatchObject([
      { kind: "app", status: "macos-refused", target: "Tickmark" },
    ]);
    expect(asks).toEqual(cards.map((card) => card.id));
    noteMacAppAnswer(TICKMARK_APP, "allowed");
  }, 30_000);

  it("raises the card before the call when macOS already says no", async () => {
    const chat = await chatNamed("scripted-app-standing", {
      macAppAccess: () => Promise.resolve("denied"),
    });
    await connectMacApp(apps, "tickmark");
    const { asks, result } = await chat.exec(
      `instrument app call tickmark list_counters '{}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(asks).toHaveLength(1);
    expect(standIn.calls()).toEqual([]);
    noteMacAppAnswer(TICKMARK_APP, "allowed");
  }, 30_000);
});
