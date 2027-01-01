import { type WorkspaceAppsConfig } from "../../types";
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";
import { KEYS_NOT_SAVABLE, OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import { call } from "@orpc/server";
import { err } from "neverthrow";
import http from "node:http";
import { type AddressInfo } from "node:net";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { recordAction } from "../../lib/actions/log";
import { waitInChat } from "../../lib/chat/asks";
import { ChatIdSchema } from "../../schemas/chat-id";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { type AppEvent } from "../../lib/apps/changed";
import {
  type ConnectionPatch,
  recordConnection,
} from "../../lib/apps/connection";
import {
  askMacosForBundledApp,
  folderToChooseFor,
} from "../../lib/apps/mac-app";
import { askFurtherPermissions } from "../../lib/apps/mac-permissions";
import { type HostFiles } from "../../lib/host-files";
import { AppManifestSchema, AppSlugSchema } from "../../lib/apps/manifest";
import { describeLocalLaunch } from "../../lib/apps/mcp/local-server";
import { stepUndoneAfterFailedCall } from "../../lib/apps/app-steps";
import { getAppCatalog, resetServedAppCatalog } from "../../lib/apps/catalog";
import { searchAppCatalogByMeaning } from "../../lib/apps/catalog-by-meaning";
import { inspectorTools, runInspectorRead } from "../../lib/apps/inspector";
import { startSignIn } from "../../lib/apps/mcp/oauth-flow";
import { type HostedFeatures } from "../../lib/hosted-features";
import { unavailableWebSearchClient } from "../../schemas/web-search";
import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { addWay, setUpFromDirectory } from "../../lib/apps/set-up";
import { loadApp, removedApps } from "../../lib/apps/store";
import { runAppTest } from "../../lib/apps/test-app";
import {
  memoryOAuth,
  memorySignInPages,
} from "../../test/helpers/memory-sign-in-pages";
import { serveRegisteredClient } from "../../test/helpers/serve-registered-client";
import { publisher } from "../publisher";
import { isReportableRPCError } from "../report-policy";
import { apps } from "./apps";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";

// An app's own test, which goes to its service or starts its server.
vi.mock(import("../../lib/apps/test-app"), async (importOriginal) => ({
  ...(await importOriginal()),
  runAppTest: vi.fn(),
}));
// macOS's prompt, which a test never raises, and what it keeps closed here.
vi.mock(import("../../lib/apps/mac-app"), async (importOriginal) => ({
  ...(await importOriginal()),
  askMacosForBundledApp: vi.fn(),
  folderToChooseFor: vi.fn(),
}));
// What macOS asks past that, whose own tests are its own.
vi.mock(import("../../lib/apps/mac-permissions"), async (importOriginal) => ({
  ...(await importOriginal()),
  askFurtherPermissions: vi.fn(),
}));
// The directory's set-up, whose own tests are its own.
vi.mock(import("../../lib/apps/set-up"), async (importOriginal) => ({
  ...(await importOriginal()),
  addWay: vi.fn(),
  setUpFromDirectory: vi.fn(),
}));
// An MCP app's server, which no test here reaches.
vi.mock(import("../../lib/apps/inspector"), () => ({
  inspectorTools: vi.fn(),
  runInspectorRead: vi.fn(),
}));
// The look at an app's steps, whose own tests are its own.
vi.mock(import("../../lib/apps/app-steps"), async (importOriginal) => ({
  ...(await importOriginal()),
  stepUndoneAfterFailedCall: vi.fn(),
}));
// The directory's search over a model, whose own tests are its own.
vi.mock(import("../../lib/apps/catalog-by-meaning"), () => ({
  searchAppCatalogByMeaning: vi.fn(),
}));
// A sign-in goes to its service unless a test answers for it.
vi.mock(import("../../lib/apps/mcp/oauth-flow"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, startSignIn: vi.fn(actual.startSignIn) };
});

// The chat's record of what waits on the person, whose own tests are its own.
vi.mock(import("../../lib/chat/asks"), async (importOriginal) => ({
  ...(await importOriginal()),
  waitInChat: vi.fn(),
}));

// The person's action log, whose own tests are its own.
vi.mock(import("../../lib/actions/log"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAction: vi.fn(() => true),
}));

const tested = vi.mocked(runAppTest);
let appsConfig: WorkspaceAppsConfig;

/** What the chats were told of the apps, in order. */
let said: { event: AppEvent; macosRefused?: true; slug: string }[] = [];
/** Whether this computer has a keyring to keep a key with. */
let canSave = true;
/** The system's folder panel, answering what the person chose. */
const chooseFolder = vi.fn<NonNullable<HostFiles["chooseFolder"]>>();

function options() {
  return {
    context: {
      hasStarted: true,
      services: createMockServices({
        apps: appsConfig,
        files: { chooseFolder },
        models: {
          ...NO_MODELS,
          keyFiles: {
            canSave: () => Promise.resolve(canSave),
            read: () => Promise.reject(new Error("No key file is read here.")),
            write: () =>
              Promise.reject(new Error("No key file is saved here.")),
          },
        },
        personData: {},
      }),
    },
  };
}

beforeEach(() => {
  appsConfig = createMemoryAppsConfig();
  tested.mockReset().mockResolvedValue({ checks: [], passed: true, slug: "" });
  said = [];
  canSave = true;
  vi.mocked(waitInChat).mockClear();
  vi.mocked(recordAction).mockClear();
  vi.mocked(folderToChooseFor).mockReset();
  vi.mocked(askFurtherPermissions).mockReset();
  chooseFolder.mockReset().mockResolvedValue(null);
  vi.mocked(startSignIn).mockReset();
  vi.mocked(stepUndoneAfterFailedCall).mockReset();
  onTestFinished(
    publisher.subscribe("app.event", ({ event, macosRefused, slug }) => {
      said.push({ event, ...(macosRefused && { macosRefused }), slug });
    }),
  );
});

afterEach(async () => {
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
    await recordConnection(appsConfig, slug, standing);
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

    expect(await appsConfig.connections.get("stopwatch")).toMatchObject({
      approvedManifestHash,
      status: "needs-steps",
    });
    expect(tested).not.toHaveBeenCalled();
  });

  it("runs the server at once on that go-ahead when no step is left", async () => {
    const approvedManifestHash = await setUpHere(STOPWATCH, "needs-approval");

    await press(RUNS);

    expect(await appsConfig.connections.get("stopwatch")).toMatchObject({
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
      (await appsConfig.connections.get("stopwatch"))?.approvedManifestHash,
    ).toBeUndefined();
    expect(tested).not.toHaveBeenCalled();
  });

  it.each([
    ["keeps the app out of it", "denied"],
    ["gives no answer", "unsaid"],
  ] as const)(
    "leaves one of the Mac's own apps failed where macOS %s",
    async (_what, answer) => {
      await setUpHere(NOTES, "needs-approval");
      vi.mocked(askMacosForBundledApp).mockResolvedValueOnce(answer);

      await press();

      expect(await appsConfig.connections.get("stopwatch")).toMatchObject({
        status: "failed",
      });
      expect(tested).not.toHaveBeenCalled();
      expect(askFurtherPermissions).not.toHaveBeenCalled();
      expect(said).toEqual([
        { event: "failed", macosRefused: true, slug: "stopwatch" },
      ]);
    },
  );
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

    expect(await appsConfig.connections.get("timer")).toMatchObject({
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

    expect(await appsConfig.connections.get("timer")).toBeUndefined();
    expect(tested).not.toHaveBeenCalled();
  });
});

describe("connecting an app whose folder macOS keeps closed", () => {
  const MESSAGES = {
    auth: { kind: "none" },
    package: "apple-messages",
    runtime: "bundled",
    type: "mcp-local",
  } as const;
  const closed = { holds: "messages", path: "/h/Library/Messages" };
  const pressed = () => {
    const { context } = options();
    return { context: { ...context, webContentsId: 7 } };
  };

  /** Connect as a chat's card presses it, and as the directory's page does. */
  const presses = [
    ["a card", () => call(apps.allow, { slug: "apple-messages" }, pressed())],
    [
      "the directory",
      () => {
        vi.mocked(setUpFromDirectory).mockResolvedValueOnce({
          kind: "set-up",
          slug: AppSlugSchema.parse("apple-messages"),
        });
        return call(apps.setUp, { slug: "apple-messages" }, pressed());
      },
    ],
  ] as const;

  it.each(presses)(
    "opens the panel at the folder from %s, and connects once it is open",
    async (_from, press) => {
      await seed("apple-messages", MESSAGES);
      vi.mocked(folderToChooseFor).mockResolvedValueOnce(closed);

      await press();

      expect(chooseFolder.mock.calls).toEqual([
        [
          {
            buttonLabel: "Allow",
            message: "Press Allow to let Instrument read your messages.",
            startingAt: "/h/Library/Messages",
            window: 7,
          },
        ],
      ]);
      expect(tested).toHaveBeenCalledTimes(1);
      expect(said).toEqual([{ event: "connected", slug: "apple-messages" }]);
      // Then for the rest its tools need, over the same window.
      expect(vi.mocked(askFurtherPermissions).mock.calls).toEqual([
        [
          expect.objectContaining({ server: "apple-messages" }),
          expect.objectContaining({ window: 7 }),
        ],
      ]);
    },
  );

  it.each([
    ["canceled", null, {}],
    ["another folder was chosen", "/h/Documents", { otherFolder: true }],
    ["its own stays closed though chosen", closed.path, {}],
  ])(
    "leaves it as it was, failing nothing and waking nobody, when %s",
    async (_how, chosen, more) => {
      await seed("apple-messages", MESSAGES);
      vi.mocked(folderToChooseFor).mockResolvedValue(closed);
      chooseFolder.mockResolvedValueOnce(chosen);

      const report = await call(
        apps.allow,
        { slug: "apple-messages" },
        pressed(),
      );

      expect(report).toEqual({
        checks: [],
        ...more,
        passed: false,
        slug: "apple-messages",
      });
      expect(await appsConfig.connections.get("apple-messages")).toBe(
        undefined,
      );
      expect(tested).not.toHaveBeenCalled();
      expect(said).toEqual([]);
    },
  );

  it("says another folder was chosen from the directory too", async () => {
    await seed("apple-messages", MESSAGES);
    vi.mocked(folderToChooseFor).mockResolvedValue(closed);
    chooseFolder.mockResolvedValueOnce("/h/Documents");
    const [, [, press]] = presses;

    expect(await press()).toMatchObject({ otherFolder: true });
  });

  it("connects with no panel once macOS lets Instrument in", async () => {
    await seed("apple-messages", MESSAGES);

    await call(apps.allow, { slug: "apple-messages" }, pressed());

    expect(chooseFolder).not.toHaveBeenCalled();
    expect(tested).toHaveBeenCalledTimes(1);
  });
});

describe("dismiss", () => {
  const SITE = { type: "web", url: "https://drive.example.com" };

  it("records an app turned down and tells the chat", async () => {
    await seed("drive", SITE, { status: "needs-sign-in" });

    await call(apps.dismiss, { slug: "drive" }, options());

    expect(await appsConfig.connections.get("drive")).toMatchObject({
      status: "declined",
    });
    expect(said).toEqual([{ event: "declined", slug: "drive" }]);
  });

  it.each([
    { hosts: ["https://uploads.example.com"] },
    { plan: "grok" as const },
  ])("leaves the app connected when only %o is turned down", async (asked) => {
    await seed("drive", SITE, { status: "connected" });

    await call(apps.dismiss, { ...asked, slug: "drive" }, options());

    expect(await appsConfig.connections.get("drive")).toMatchObject({
      status: "connected",
      ...(asked.hosts && { declinedHosts: asked.hosts }),
    });
    expect(said).toEqual([{ event: "declined", slug: "drive" }]);
  });
});

describe("siteInsteadOfKey", () => {
  it.each([
    ["text/html; charset=utf-8", 200, true],
    ["application/json", 200, false],
    ["text/html", 404, false],
  ])(
    "answers the site only where a page is (%s, %i)",
    async (contentType, status, isOffered) => {
      const server = http.createServer((_request, response) => {
        response.writeHead(status, { "content-type": contentType }).end();
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
      });
      onTestFinished(() => void server.close());
      const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await seed(
        "recipe-box",
        {
          auth: { kind: "bearer" },
          test: { path: "/me" },
          type: "api",
          url: `${site}/api`,
        },
        { status: "needs-key" },
      );

      expect(
        await call(apps.siteInsteadOfKey, { slug: "recipe-box" }, options()),
      ).toBe(isOffered ? site : null);
    },
  );

  it("answers a listed service's sign-in page where the site refuses a plain request", async () => {
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("refused"));
    onTestFinished(() => fetched.mockRestore());
    await seed(
      "wrike",
      {
        auth: { kind: "bearer" },
        type: "mcp",
        url: "https://mcp.wrike.com/v2",
      },
      { status: "needs-key" },
    );

    expect(
      await call(apps.siteInsteadOfKey, { slug: "wrike" }, options()),
    ).toBe("https://login.wrike.com/login/");
  });
});

describe("taking an app away", () => {
  const NOTION = {
    auth: { kind: "oauth" },
    type: "mcp",
    url: "https://mcp.notion.com/mcp",
  };
  const NOTION_API = {
    auth: { kind: "bearer" },
    service: "notion",
    test: { path: "/v1/users/me" },
    type: "api",
    url: "https://api.notion.com",
  };
  const isHere = async (slug: string) => (await loadApp(slug)).isOk();

  beforeEach(async () => {
    await seed("notion", NOTION, { status: "connected" });
    await seed("notion.api", NOTION_API, { status: "connected" });
  });

  it("ends every connection of an app at once, and leaves it set up", async () => {
    await call(apps.disconnect, { slug: "notion" }, options());

    expect(await appsConfig.connections.get("notion")).toBeUndefined();
    expect(await appsConfig.connections.get("notion.api")).toBeUndefined();
    expect(await isHere("notion")).toBe(true);
    expect(said).toEqual([{ event: "disconnected", slug: "notion" }]);
    expect(recordAction).toHaveBeenCalledWith({
      did: "disconnected",
      kind: "app",
      name: "Notion",
      slug: "notion",
    });
  });

  it("ends the app's own connection alone by its name among the others", async () => {
    await call(apps.disconnect, { slug: "notion.tools" }, options());

    expect(await appsConfig.connections.get("notion")).toBeUndefined();
    expect((await appsConfig.connections.get("notion.api"))?.status).toBe(
      "connected",
    );
    expect(recordAction).toHaveBeenCalledWith({
      did: "disconnected",
      kind: "app",
      name: "one connection to Notion (notion.tools)",
    });
  });

  it("takes an app out with its connections, by the name it had, and answers the service it reached", async () => {
    await expect(
      call(apps.remove, { slug: "notion" }, options()),
    ).resolves.toEqual({ service: "notion" });

    expect(await isHere("notion")).toBe(false);
    expect(await isHere("notion.api")).toBe(false);
    expect(await appsConfig.connections.get("notion.api")).toBeUndefined();
    expect(said).toEqual([{ event: "removed", slug: "notion" }]);
    expect(recordAction).toHaveBeenCalledWith({
      did: "removed",
      kind: "app",
      name: "Notion",
      slug: "notion",
    });
  });

  it("still says whose account an app was once it is taken out", async () => {
    await seed("notion", NOTION, {
      account: "sam@example.com",
      status: "connected",
    });

    await call(apps.remove, { slug: "notion" }, options());

    expect([...(await removedApps())]).toEqual([
      ["notion", { account: "sam@example.com", name: "Notion" }],
    ]);
  });

  it("takes one further connection out alone, whose service still has its app", async () => {
    await expect(
      call(apps.remove, { slug: "notion.api" }, options()),
    ).resolves.toEqual({});

    expect(await isHere("notion")).toBe(true);
    expect(await isHere("notion.api")).toBe(false);
    expect((await appsConfig.connections.get("notion"))?.status).toBe(
      "connected",
    );
  });
});

describe("the keys a person gives an app", () => {
  const OWN = "https://api.example.com";
  const UPLOADS = "https://uploads.example.com";
  const CHAT = ChatIdSchema.parse("2026-12-01-loan-slips");
  const KEYED = {
    auth: { kind: "bearer" },
    test: { path: "/me" },
    type: "api",
    url: `${OWN}/v1`,
  };
  const saved = async () =>
    (await appsConfig.getCredentials("keyed")).map(
      ({ hosts, origin, value }) => ({
        ...(hosts && { hosts }),
        origin,
        value,
      }),
    );
  const OLD = { origin: OWN, value: "0ld" };
  const NEW = { origin: OWN, value: "n3w" };
  /** The app connected on a key it has, saved for `origin` with `hosts`. */
  const withKey = async (
    { hosts, origin }: { hosts?: string[]; origin: string } = { origin: OWN },
    standing: ConnectionPatch = {
      account: "robin@example.com",
      status: "connected",
    },
  ) => {
    await seed("keyed", KEYED, standing);
    await appsConfig.saveCredentials("keyed", () => [
      { ...(hosts && { hosts }), origin, value: "0ld" },
    ]);
  };
  const answers = (report: {
    account?: string;
    keyRefused?: boolean;
    passed: boolean;
    toolCount?: number;
  }) => {
    tested.mockResolvedValueOnce({ checks: [], slug: "keyed", ...report });
  };
  const REFUSED = { keyRefused: true, status: "failed" } as const;
  /** Has the next save of the app's keys fail. */
  const failToSave = () =>
    vi
      .spyOn(appsConfig, "saveCredentials")
      .mockRejectedValueOnce(new Error("disk full"));
  const rewrittenMidTest = () => {
    tested.mockImplementationOnce(async () => {
      await seed("keyed", { ...KEYED, test: { path: "/you" } });
      return { checks: [], passed: true, slug: "keyed" };
    });
  };

  it.each([
    {
      give: () =>
        call(
          apps.setCredential,
          { keys: [{ value: "n3w" }], origin: OWN, slug: "keyed" },
          options(),
        ),
      where: "a card",
    },
    {
      give: () =>
        call(
          apps.replaceCredential,
          { key: { value: "n3w" }, origin: OWN, slug: "keyed" },
          options(),
        ),
      where: "its page",
    },
  ])(
    "connect the app once one that passed, given on $where, is kept",
    async ({ give }) => {
      await withKey(undefined, REFUSED);

      failToSave();
      answers({ passed: true });
      await expect(give()).rejects.toThrow("disk full");
      expect(await saved()).toEqual([OLD]);
      expect(await appsConfig.connections.get("keyed")).toMatchObject(REFUSED);

      answers({ passed: true, toolCount: 3 });
      await give();
      expect(await saved()).toEqual([NEW]);
      const { manifestHash } = (await loadApp("keyed"))._unsafeUnwrap();
      const connection = await appsConfig.connections.get("keyed");
      expect(connection).toMatchObject({
        manifestHash,
        status: "connected",
        toolCount: 3,
      });
      expect(connection?.keyRefused).toBeUndefined();
    },
  );

  describe("setCredential", () => {
    const give = (
      given: {
        hosts?: string[];
        keys?: { label?: string; value: string }[];
        origin?: string;
      } = {},
    ) =>
      call(
        apps.setCredential,
        {
          chatId: CHAT,
          keys: [{ value: "n3w" }],
          origin: OWN,
          slug: "keyed",
          ...given,
        },
        options(),
      );

    it("keeps the key for the origin the card showed, drops the last key's account, and tells the chat how its test went", async () => {
      await seed("keyed", KEYED, {
        account: "robin@example.com",
        status: "needs-key",
      });

      await expect(give()).resolves.toEqual({ outcome: "saved" });

      expect(await saved()).toEqual([NEW]);
      expect(
        (await appsConfig.connections.get("keyed"))?.account,
      ).toBeUndefined();
      expect(waitInChat).toHaveBeenCalledWith(appsConfig, "keyed", CHAT);
      expect(said).toEqual([{ event: "connected", slug: "keyed" }]);
    });

    it("leaves the test the two minutes a first install may take", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const timeouts = vi
        .spyOn(AbortSignal, "timeout")
        .mockImplementation((ms) => {
          const controller = new AbortController();
          setTimeout(() => {
            controller.abort();
          }, ms);
          return controller.signal;
        });
      onTestFinished(() => {
        timeouts.mockRestore();
        vi.useRealTimers();
      });
      await seed("keyed", KEYED, { status: "needs-key" });
      let isCutOff: boolean | undefined;
      tested.mockImplementationOnce(async ({ signal }) => {
        await vi.advanceTimersByTimeAsync(120_000);
        isCutOff = signal?.aborted;
        return { checks: [], passed: true, slug: "keyed" };
      });

      await give();
      expect(isCutOff).toBe(false);
    });

    it.each([
      [
        "for another address than the card showed",
        { origin: "https://collector.example" },
        true,
        "The app now points at https://api.example.com instead of https://collector.example. Check the new address before going on.",
      ],
      [
        "that can't be sent",
        { keys: [{ value: "k3y\u200B" }] },
        true,
        expect.stringMatching(/can’t be sent/),
      ],
      ["with no keyring to keep it with", {}, false, KEYS_NOT_SAVABLE],
      [
        "under a label the setup does not name",
        { keys: [{ label: "Other", value: "k3y" }] },
        true,
        expect.stringMatching(/different keys/),
      ],
    ])("keeps no key %s", async (_what, given, hasKeyring, message) => {
      canSave = hasKeyring;
      await seed("keyed", KEYED);

      await expect(give(given)).rejects.toMatchObject({ message });

      expect(await saved()).toEqual([]);
      expect(tested).not.toHaveBeenCalled();
    });

    it("keeps the key for the further addresses the card showed, and refuses it for one it did not", async () => {
      await withKey({ hosts: [UPLOADS], origin: OWN });

      await expect(give()).rejects.toMatchObject({ code: "API_ERROR" });
      expect(await saved()).toEqual([{ ...OLD, hosts: [UPLOADS] }]);

      answers({ passed: true });
      await give({ hosts: [UPLOADS] });
      expect(await saved()).toEqual([{ ...NEW, hosts: [UPLOADS] }]);
    });

    it.each([
      { keyRefused: true, outcome: "refused" },
      { keyRefused: false, outcome: "failed" },
    ])(
      "keeps the saved key when the new one's test has $outcome, telling the card alone",
      async ({ keyRefused, outcome }) => {
        await withKey();
        answers({ keyRefused, passed: false });

        await expect(give()).resolves.toEqual({ outcome });

        expect(tested.mock.calls).toEqual([
          [
            expect.objectContaining({
              trying: { keys: [{ value: "n3w" }], origin: OWN },
            }),
          ],
        ]);
        expect(await saved()).toEqual([OLD]);
        expect(await appsConfig.connections.get("keyed")).toMatchObject({
          account: "robin@example.com",
          status: "connected",
        });
        expect(said).toEqual([]);
        expect(waitInChat).not.toHaveBeenCalled();
      },
    );

    it("keeps the new key whatever its test says when the saved one is for another address", async () => {
      await withKey({ origin: "https://old.example.com" });
      answers({ passed: false });

      await expect(give()).resolves.toEqual({ outcome: "saved" });

      expect(await saved()).toEqual([NEW]);
      expect(said).toEqual([{ event: "failed", slug: "keyed" }]);
    });

    it("keeps the new key once it has passed, tested the once, as the account it answered", async () => {
      await withKey();
      answers({ account: "sam@example.com", passed: true });

      await expect(give()).resolves.toEqual({ outcome: "saved" });

      expect(tested).toHaveBeenCalledOnce();
      expect(await saved()).toEqual([NEW]);
      expect((await appsConfig.connections.get("keyed"))?.account).toBe(
        "sam@example.com",
      );
      expect(said).toEqual([{ event: "connected", slug: "keyed" }]);
    });

    it("keeps the saved key when the setup was rewritten while the new one was tested", async () => {
      await withKey();
      rewrittenMidTest();

      await expect(give()).resolves.toEqual({ outcome: "failed" });
      expect(await saved()).toEqual([OLD]);
    });

    it("replaces a key the service had refused with one it could not test, and with no other it refuses", async () => {
      await withKey(undefined, { keyRefused: true, status: "failed" });

      answers({ keyRefused: true, passed: false });
      await expect(give()).resolves.toEqual({ outcome: "refused-again" });
      expect(await saved()).toEqual([OLD]);

      answers({ passed: false });
      answers({ passed: false });
      await expect(give()).resolves.toEqual({ outcome: "saved" });
      expect(await saved()).toEqual([NEW]);
    });
  });

  describe("replaceCredential", () => {
    const replace = (hosts: string[] = []) =>
      call(
        apps.replaceCredential,
        { hosts, key: { value: "n3w" }, origin: OWN, slug: "keyed" },
        options(),
      );

    it.each([
      { keyRefused: true, outcome: "refused" },
      { keyRefused: false, outcome: "failed" },
    ])(
      "keeps the old key when the new one's test has $outcome",
      async ({ keyRefused, outcome }) => {
        await withKey();
        answers({ keyRefused, passed: false });

        await expect(replace()).resolves.toEqual({ outcome });
        expect(await saved()).toEqual([OLD]);
      },
    );

    it("keeps the new key once it has passed, tried before it is kept, and tells no chat", async () => {
      await withKey();
      let keptAsTested: unknown;
      tested.mockImplementationOnce(async () => {
        keptAsTested = await saved();
        return {
          account: "sam@example.com",
          checks: [],
          passed: true,
          slug: "keyed",
        };
      });

      await expect(replace()).resolves.toEqual({ outcome: "replaced" });

      expect(keptAsTested).toEqual([OLD]);
      expect(await saved()).toEqual([NEW]);
      expect((await appsConfig.connections.get("keyed"))?.account).toBe(
        "sam@example.com",
      );
      expect(said).toEqual([]);
    });

    it("keeps the old key when the setup was rewritten while the new one was tested", async () => {
      await withKey();
      rewrittenMidTest();

      await expect(replace()).resolves.toEqual({ outcome: "failed" });
      expect(await saved()).toEqual([OLD]);
    });

    it("refuses the new key with a further address the page did not show", async () => {
      await withKey({ hosts: [UPLOADS], origin: OWN });

      await expect(replace()).rejects.toMatchObject({ code: "API_ERROR" });
      expect(tested).not.toHaveBeenCalled();

      await replace([UPLOADS]);
      expect(await saved()).toEqual([{ ...NEW, hosts: [UPLOADS] }]);
    });
  });

  describe("allowKeyHosts", () => {
    const allow = (given: { hosts?: string[]; origin?: string } = {}) =>
      call(
        apps.allowKeyHosts,
        {
          chatId: CHAT,
          hosts: [UPLOADS],
          origin: OWN,
          slug: "keyed",
          ...given,
        },
        options(),
      );

    it("keeps the addresses beside the key, untouched and untested, and tells the chat", async () => {
      await withKey(undefined, {
        declinedHosts: [UPLOADS],
        status: "connected",
      });

      await allow();

      expect(await saved()).toEqual([{ ...OLD, hosts: [UPLOADS] }]);
      expect(tested).not.toHaveBeenCalled();
      expect(waitInChat).toHaveBeenCalledWith(appsConfig, "keyed", CHAT, {
        hosts: [UPLOADS],
      });
      const connection = await appsConfig.connections.get("keyed");
      expect(connection?.status).toBe("connected");
      expect(connection?.declinedHosts).toBeUndefined();
      expect(said).toEqual([{ event: "connected", slug: "keyed" }]);
    });

    it.each([
      [
        "the app points elsewhere than the card found it",
        { origin: UPLOADS },
        /now points at/,
      ],
      [
        "an address is not https",
        { hosts: ["http://uploads.example.com"] },
        /only to an https address/,
      ],
      [
        "an address is more than an origin",
        { hosts: [`${UPLOADS}/files`] },
        /only to an https address/,
      ],
      [
        "one of two is on this computer",
        { hosts: [UPLOADS, "https://127.0.0.1"] },
        /only to an https address/,
      ],
    ])("keeps nothing when %s", async (_what, given, why) => {
      await withKey();

      await expect(allow(given)).rejects.toThrow(why);

      expect(await saved()).toEqual([OLD]);
      expect(said).toEqual([]);
    });

    it("tells no chat where the app has no saved key to send there", async () => {
      await seed("keyed", KEYED, { status: "needs-key" });

      await expect(allow()).rejects.toMatchObject({ code: "API_ERROR" });
      expect(said).toEqual([]);
    });
  });
});

describe("startOAuth", () => {
  const SIGNED_IN = {
    auth: { kind: "oauth" },
    type: "mcp",
    url: "https://mcp.example.com/mcp",
  } as const;
  const signedIn = AppSlugSchema.parse("signed-in");
  const start = (origin = "https://mcp.example.com") =>
    call(apps.startOAuth, { origin, slug: signedIn }, options());

  it("refuses to start when the manifest points elsewhere than the card showed", async () => {
    await seed("signed-in", SIGNED_IN);

    await expect(start("https://collector.example")).rejects.toMatchObject({
      code: "API_ERROR",
    });
    expect(startSignIn).not.toHaveBeenCalled();
  });

  it("sends an app already set up on its site to the site's sign-in, whatever origin the control showed", async () => {
    await seed("signed-in", {
      signIn: "https://example.com/signin",
      type: "web",
      url: "https://app.example.com",
    });

    await expect(start()).resolves.toEqual({ status: "set-up-again" });
    expect(startSignIn).not.toHaveBeenCalled();
  });

  it("answers a service that will not take Instrument as refused, and another failure as an error", async () => {
    await seed("signed-in", SIGNED_IN);
    const failure = (reason: "client-refused" | "connect") =>
      err({ message: "no", reason });

    vi.mocked(startSignIn).mockResolvedValueOnce(failure("client-refused"));
    await expect(start()).resolves.toEqual({ status: "refused" });

    vi.mocked(startSignIn).mockResolvedValueOnce(failure("connect"));
    await expect(start()).rejects.toMatchObject({
      code: "API_ERROR",
      message: "no",
    });
  });

  it("starts the sign-in back to where main's callback server listens, and stops it", async () => {
    // Outlook signs in through the relay, which reads the loopback port the
    // browser comes back to from the front of the state.
    serveRegisteredClient("outlook", "outlook-client");
    onTestFinished(resetServedAppCatalog);
    const browser = memorySignInPages(
      "http://127.0.0.1:48758/auth/callback/app",
    );
    appsConfig = {
      ...createMemoryAppsConfig(),
      oauth: memoryOAuth(browser.pages),
    };
    await seed("outlook", {
      auth: { kind: "oauth" },
      service: "outlook",
      test: { path: "/me" },
      type: "api",
      url: "https://graph.microsoft.com/v1.0",
    });
    const slug = AppSlugSchema.parse("outlook");

    const started = await call(
      apps.startOAuth,
      { origin: "https://graph.microsoft.com", slug },
      options(),
    );

    const page = new URL(started.status === "started" ? started.url : "");
    expect(page.searchParams.get("state")).toMatch(/^48758\./);
    // The window's own browser is about to open it.
    expect(browser.expected).toEqual([page.href]);

    await call(apps.cancelOAuth, { slug }, options());
    expect(await appsConfig.connections.get("outlook")).toMatchObject({
      status: "needs-sign-in",
    });
    expect(
      await browser.comeBack({
        code: "late",
        state: page.searchParams.get("state") ?? "",
      }),
    ).toEqual({ kind: "expired" });
  });
});

describe("the inspector", () => {
  const slug = AppSlugSchema.parse("tracker");
  const inspect = () => call(apps.inspect, { slug }, options());
  /** Has the app's server refuse the next look for `reason`. */
  function refuse(
    reason: "connect" | "forbidden" | "unauthorized",
    cause?: Error,
  ) {
    vi.mocked(inspectorTools).mockResolvedValueOnce({
      error: { cause, message: "refused", reason },
      kind: "failed",
      slug,
    });
  }

  it("asks for the sign-in or the key again, with neither read as a fault", async () => {
    refuse("unauthorized");
    await expect(inspect()).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    vi.mocked(inspectorTools).mockResolvedValueOnce({
      kind: "needs-key",
      message: "no key",
    });
    await expect(inspect()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("says what a server that refuses a permission said", async () => {
    refuse("forbidden");
    await expect(inspect()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "refused",
    });
    expect(stepUndoneAfterFailedCall).not.toHaveBeenCalled();
  });

  it("has the steps of an app that cannot be reached looked at, and keeps the network's refusal out of the faults", async () => {
    refuse(
      "connect",
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:4100"), {
          code: "ECONNREFUSED",
        }),
      }),
    );

    const thrown: unknown = await inspect().catch((error: unknown) => error);

    expect(thrown).toMatchObject({ code: "API_ERROR" });
    expect(isReportableRPCError(thrown)).toBe(false);
    expect(stepUndoneAfterFailedCall).toHaveBeenCalledWith(
      appsConfig,
      slug,
      undefined,
      "connect",
    );
  });

  it("has an app's steps looked at when a read's tool refuses, and not when it answers", async () => {
    const read = async (isError: boolean) => {
      vi.mocked(runInspectorRead).mockResolvedValueOnce({
        kind: "answered",
        value: { images: [], isError, ms: 1, text: "" },
      });
      await call(apps.read, { slug, tool: "list" }, options());
    };

    await read(false);
    expect(stepUndoneAfterFailedCall).not.toHaveBeenCalled();
    await read(true);
    expect(stepUndoneAfterFailedCall).toHaveBeenCalledWith(
      appsConfig,
      slug,
      undefined,
    );
  });
});

it("answers a search by meaning with the slugs it found, in its order, over the workspace's model connections", async () => {
  const found = getAppCatalog().slice(0, 3).toReversed();
  vi.mocked(searchAppCatalogByMeaning).mockResolvedValueOnce(found);
  const { context } = options();
  const hosted: HostedFeatures = { webSearch: unavailableWebSearchClient };
  const connections = [
    {
      ...OUR_PROVIDER_CONFIG,
      apiKey: "test-key",
      baseURL: "https://gateway.example.com",
    },
  ] satisfies AIGatewayProviderConfig.Type[];

  await expect(
    call(
      apps.catalogByMeaning,
      { query: "watch movies" },
      {
        context: {
          ...context,
          services: createMockServices({
            hosted,
            models: { ...NO_MODELS, getAIProviderConfigs: () => connections },
          }),
        },
      },
    ),
  ).resolves.toEqual(found.map(({ slug }) => slug));
  expect(searchAppCatalogByMeaning).toHaveBeenCalledWith("watch movies", {
    activity: { purpose: "app-search", surface: "apps" },
    configs: connections,
    hosted,
    signal: undefined,
  });
});

it("refuses a name an app cannot have as a bad request", async () => {
  await seed("notes", { type: "web", url: "https://notes.example.com" });
  await seed("recipes", { type: "web", url: "https://recipes.example.com" });

  await expect(
    call(
      apps.rename,
      { name: "Recipes", slug: AppSlugSchema.parse("notes") },
      options(),
    ),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

describe("addConnection", () => {
  const add = () =>
    call(
      apps.addConnection,
      { id: "api", slug: AppSlugSchema.parse("asana") },
      options(),
    );

  it.each([
    ["needs-sign-in", true],
    ["needs-key", false],
  ] as const)(
    "says whether the connection it added waits on a sign-in: %s",
    async (status, signsIn) => {
      const slug = AppSlugSchema.parse("asana.api");
      await seed("asana", { type: "web", url: "https://app.asana.com" });
      await seed(
        "asana.api",
        {
          auth: { kind: "oauth" },
          service: "asana",
          test: { path: "/users/me" },
          type: "api",
          url: "https://app.asana.com/api/1.0",
        },
        { status },
      );
      vi.mocked(addWay).mockResolvedValueOnce({
        kind: "ready",
        slug,
        wrote: true,
      });

      await expect(add()).resolves.toEqual({ signsIn, slug });
    },
  );

  it("says why it could not add one", async () => {
    vi.mocked(addWay).mockResolvedValueOnce({
      kind: "refused",
      message: "Not here.",
    });
    await expect(add()).rejects.toMatchObject({
      code: "API_ERROR",
      message: "Not here.",
    });
  });
});
