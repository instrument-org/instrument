import { call } from "@orpc/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { type AppEvent } from "../../lib/apps/changed";
import {
  type ConnectionPatch,
  readConnection,
  recordConnection,
} from "../../lib/apps/connection";
import { askMacosForBundledApp } from "../../lib/apps/mac-app";
import { AppManifestSchema, AppSlugSchema } from "../../lib/apps/manifest";
import { describeLocalLaunch } from "../../lib/apps/mcp/local-server";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { setUpFromDirectory } from "../../lib/apps/set-up";
import { loadApp } from "../../lib/apps/store";
import { runAppTest } from "../../lib/apps/test-app";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { type WorkspaceRPCContext } from "../base";
import { publisher } from "../publisher";
import { apps } from "./apps";

// An app's own test, which goes to its service or starts its server.
vi.mock(import("../../lib/apps/test-app"), async (importOriginal) => ({
  ...(await importOriginal()),
  runAppTest: vi.fn(),
}));
// macOS's prompt, which a test never raises.
vi.mock(import("../../lib/apps/mac-app"), async (importOriginal) => ({
  ...(await importOriginal()),
  askMacosForBundledApp: vi.fn(),
}));
// The directory's set-up, whose own tests are its own.
vi.mock(import("../../lib/apps/set-up"), async (importOriginal) => ({
  ...(await importOriginal()),
  setUpFromDirectory: vi.fn(),
}));

const tested = vi.mocked(runAppTest);
const kept = getWorkspaceConfig().apps;

/** What the chats were told of the apps, in order. */
let said: { event: AppEvent; slug: string }[] = [];

function options() {
  return {
    context: {
      workspaceConfig: getWorkspaceConfig(),
      // Nothing here reads the actor, so the cast spares the test booting a
      // workspace machine it would not use.
      workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    },
  };
}

beforeEach(() => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps: createMemoryAppsConfig(),
  });
  tested.mockReset().mockResolvedValue({ checks: [], passed: true, slug: "" });
  said = [];
  onTestFinished(
    publisher.subscribe("app.event", ({ event, slug }) => {
      said.push({ event, slug });
    }),
  );
});

afterEach(async () => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps: kept });
  await forgetApps();
});

/** Puts an app in the store, standing as `standing` says where given; answers its setup's hash. */
async function seed(
  slug: string,
  setup: Record<string, unknown>,
  standing?: ConnectionPatch,
): Promise<string> {
  const name = slug.slice(0, 1).toUpperCase() + slug.slice(1);
  await seedApp(slug, { name, setup });
  const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
  if (standing) {
    await recordConnection(slug, standing);
  }
  return manifestHash;
}

describe("setUp", () => {
  const RUNS = "the server that comes with Stopwatch";
  const STOPWATCH = {
    auth: { kind: "none" },
    macApp: "com.example.stopwatch",
    package: "Contents/MacOS/stopwatch-mcp",
    runtime: "app",
    type: "mcp-local",
  } as const;
  const NOTES = {
    auth: { kind: "none" },
    macApp: "com.apple.Notes",
    package: "apple-notes",
    runtime: "bundled",
    type: "mcp-local",
  } as const;

  /** An app as Connect has just set it up, waiting where the test says; answers its setup's hash. */
  function setUpHere(
    setup: Record<string, unknown>,
    status: "needs-approval" | "needs-steps",
  ) {
    vi.mocked(setUpFromDirectory).mockResolvedValue({
      kind: "set-up",
      slug: AppSlugSchema.parse("stopwatch"),
    });
    return seed("stopwatch", setup, { status });
  }
  const press = (allowedToRun?: string) =>
    call(
      apps.setUp,
      { ...(allowedToRun && { allowedToRun }), slug: "stopwatch" },
      options(),
    );

  it("keeps the go-ahead a card's Connect gave for a server while its app waits on steps, running nothing", async () => {
    const approvedManifestHash = await setUpHere(STOPWATCH, "needs-steps");

    await press(RUNS);

    expect(await readConnection("stopwatch")).toMatchObject({
      approvedManifestHash,
      status: "needs-steps",
    });
    expect(tested).not.toHaveBeenCalled();
  });

  it("runs the server at once on that go-ahead when no step is left", async () => {
    const approvedManifestHash = await setUpHere(STOPWATCH, "needs-approval");

    await press(RUNS);

    expect(await readConnection("stopwatch")).toMatchObject({
      approvedManifestHash,
    });
    expect(tested).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a Connect that said nothing of what runs", undefined, STOPWATCH],
    ["words for another server", "the npm package stopwatch-mcp", STOPWATCH],
    [
      "words for one of the Mac's own apps, which macOS is asked about",
      describeLocalLaunch({ ...NOTES, auth: { kind: "none" } }, "Notes"),
      NOTES,
    ],
  ])("takes no go-ahead from %s", async (_from, allowedToRun, setup) => {
    await setUpHere(setup, "needs-steps");

    await press(allowedToRun);

    expect(
      (await readConnection("stopwatch"))?.approvedManifestHash,
    ).toBeUndefined();
    expect(tested).not.toHaveBeenCalled();
  });

  it("leaves one of the Mac's own apps failed where macOS keeps the app out of it", async () => {
    await setUpHere(NOTES, "needs-approval");
    vi.mocked(askMacosForBundledApp).mockResolvedValueOnce("denied");

    await press();

    expect(await readConnection("stopwatch")).toMatchObject({
      status: "failed",
    });
    expect(tested).not.toHaveBeenCalled();
    expect(said).toEqual([{ event: "failed", slug: "stopwatch" }]);
  });
});

describe("allow", () => {
  const SERVER = AppManifestSchema.parse({
    auth: { kind: "none" },
    package: "timer-mcp",
    runtime: "node",
    type: "mcp-local",
  });
  const RUNS =
    SERVER.type === "mcp-local" ? describeLocalLaunch(SERVER, "Timer") : "";

  it("runs the server the card named, and tells the chat how it went", async () => {
    const approvedManifestHash = await seed("timer", SERVER);

    await call(apps.allow, { allowedToRun: RUNS, slug: "timer" }, options());

    expect(await readConnection("timer")).toMatchObject({
      approvedManifestHash,
    });
    expect(tested).toHaveBeenCalledTimes(1);
    expect(said).toEqual([{ event: "connected", slug: "timer" }]);
  });

  it("tells the chat nothing while the server still waits on a key", async () => {
    await seed("timer", SERVER);
    tested.mockResolvedValue({
      checks: [{ detail: "No key.", name: "credential", status: "fail" }],
      passed: false,
      slug: "timer",
    });

    await call(apps.allow, { allowedToRun: RUNS, slug: "timer" }, options());

    expect(said).toEqual([]);
  });

  it.each([
    ["the card named another server", RUNS],
    ["the card named none", undefined],
  ])("approves and runs nothing when %s", async (_what, allowedToRun) => {
    await seed("timer", { ...SERVER, package: "clock-mcp" });

    await expect(
      call(
        apps.allow,
        { ...(allowedToRun && { allowedToRun }), slug: "timer" },
        options(),
      ),
    ).rejects.toThrow(/clock-mcp/);

    expect(await readConnection("timer")).toBeUndefined();
    expect(tested).not.toHaveBeenCalled();
  });
});

describe("dismiss", () => {
  const SITE = { type: "web", url: "https://drive.example.com" };

  it("records an app turned down and tells the chat", async () => {
    await seed("drive", SITE, { status: "needs-sign-in" });

    await call(apps.dismiss, { slug: "drive" }, options());

    expect(await readConnection("drive")).toMatchObject({ status: "declined" });
    expect(said).toEqual([{ event: "declined", slug: "drive" }]);
  });

  it.each([
    { hosts: ["https://uploads.example.com"] },
    { plan: "grok" as const },
  ])("leaves the app connected when only %o is turned down", async (asked) => {
    await seed("drive", SITE, { status: "connected" });

    await call(apps.dismiss, { ...asked, slug: "drive" }, options());

    expect(await readConnection("drive")).toMatchObject({
      status: "connected",
      ...(asked.hosts && { declinedHosts: asked.hosts }),
    });
    expect(said).toEqual([{ event: "declined", slug: "drive" }]);
  });
});
