import { call, os } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyServedAppCatalog,
  describeLocalLaunch,
  getAppCatalog,
} from "@instrument-org/workspace/electron";

import { type InitialRPCContext } from "../context";
import {
  isReportableRPCError,
  wayOfApp,
} from "@instrument-org/workspace/electron";

import { apps } from "./apps";

const mocks = vi.hoisted(() => ({
  canSaveKeys: vi.fn(() => true),
  appChanged: vi.fn((_slug: string, _happened?: object) => Promise.resolve()),
  /** The apps store, by slug: what each app's setup says and what it is called. */
  apps: new Map<string, { manifest: Record<string, unknown>; name: string }>(),
  beginMcpOAuth: vi.fn(),
  openStepsWindow: vi.fn(
    (
      _view: unknown,
      _options: { onClosed?: () => void },
    ): null | { close: () => void } => null,
  ),
  cancelMcpOAuth: vi.fn((_state: string) => Promise.resolve()),
  captureServerException: vi.fn(),
  /** Whether the workspace has started, which `hostClient` needs. */
  started: true,
  /** Directory entries whose card details throw, by slug. */
  cardThrows: new Set<string>(),
  finishSignInCookies: vi.fn(() => Promise.resolve<object[]>([])),
  /** What the host answers the inspector's look at an MCP app. */
  inspectorAnswer: vi.fn(),
  oauthState: undefined as string | undefined,
  pending: new Map<string, string>(),
  updates: new Set<string>(),
  forgetAccount: vi.fn(),
  /** Runs once while the next read of a sign-in is answered, after the host took its answer. */
  whileAnswering: undefined as undefined | (() => Promise<void>),
  recordConnection: vi.fn(),
  recordSiteSeen: vi.fn(),
  runAppTest: vi.fn(),
  searchAppCatalogByMeaning: vi.fn((_asked: object) => Promise.resolve([])),
  startSignInCookies: vi.fn(),
  getAppCredentials: vi.fn((): object[] => []),
  setAppCredentials: vi.fn(),
  setUpFromDirectory: vi.fn(),
  /** How an app stands on this computer, by slug, where a test says. */
  standing: new Map<string, "needs-approval" | "needs-steps">(),
  stepUndoneAfterFailedCall: vi.fn((_slug: string, _signal?: AbortSignal) =>
    Promise.resolve(undefined),
  ),
}));

vi.mock("@/electron-main/rpc/base", () => ({
  base: os.errors({ API_ERROR: {}, NOT_FOUND: {}, UNAUTHORIZED: {} }),
}));
vi.mock("@/electron-main/lib/key-file", () => ({
  canSaveKeys: mocks.canSaveKeys,
  KEYS_NOT_SAVABLE: "no keyring",
}));
vi.mock("@/electron-main/auth/server", () => ({
  startAuthCallbackServer: () => Promise.resolve(),
}));
vi.mock("@/electron-main/stores/workspace/app-connections", () => ({
  appConnectionStore: {},
}));
vi.mock("@/electron-main/stores/workspace/app-credentials", () => ({
  getAppCredentials: mocks.getAppCredentials,
  setAppCredentials: mocks.setAppCredentials,
}));
vi.mock("@/electron-main/stores/workspace/app-oauth", () => ({
  appOAuthStore: {
    clearTransient: () => Promise.resolve(),
    getState: () => Promise.resolve(mocks.oauthState),
  },
}));
// The in-app browser's cookies, which this test has no browser for.
vi.mock("@/electron-main/browser-view/sign-in-cookies", () => ({
  dropSignInCookies: vi.fn(),
  finishSignInCookies: mocks.finishSignInCookies,
  startSignInCookies: mocks.startSignInCookies,
}));
vi.mock("../../lib/apps", () => ({
  announceConnected: vi.fn(),
  appOAuthRedirectUrl: () => "http://127.0.0.1:49200/auth/callback/app",
  disconnectApp: vi.fn(),
}));
// The browser's profile, which opens Electron's session.
vi.mock("@/electron-main/browser-view/browser-sites", () => ({
  usedInBrowser: vi.fn(),
}));
// The app's windows, which a step taken in another app is shown from.
vi.mock("@/electron-main/windows/calling-window", () => ({
  getCallingWindow: vi.fn(() => null),
}));
vi.mock("@/electron-main/windows/foreground", () => ({
  focusAppWindow: vi.fn(),
}));
vi.mock("@/electron-main/windows/steps-window", () => ({
  openStepsWindow: mocks.openStepsWindow,
}));
// Opening the other app, which a test never does.
vi.mock(import("node:child_process"), async (importOriginal) => ({
  ...(await importOriginal()),
  execFile: ((
    _file: string,
    _args: string[],
    done: (error: null, output: { stderr: string; stdout: string }) => void,
  ) => {
    done(null, { stderr: "", stdout: "" });
  }) as unknown as typeof import("node:child_process").execFile,
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: mocks.captureServerException,
}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@instrument-org/workspace/electron")>();
  return {
    ...actual,
    catalogOtherWays: (
      entry: Parameters<typeof actual.catalogOtherWays>[0],
    ) => {
      if (mocks.cardThrows.has(entry.slug)) {
        throw new Error(`${entry.slug} cannot be read`);
      }
      return actual.catalogOtherWays(entry);
    },
    // What the workspace says to its lists and the chat, which has no
    // workspace to say it to here.
    appChanged: mocks.appChanged,
    recordConnection: mocks.recordConnection,
  };
});
// The running workspace, which this test has none of: its apps store, the
// sign-ins waiting on the person, and what it does to the apps, as main
// asks for them.
vi.mock("@/electron-main/lib/workspace-host-client", () => {
  type Options = { signal?: AbortSignal } | undefined;
  async function answer<T>(value: T): Promise<T> {
    const meanwhile = mocks.whileAnswering;
    mocks.whileAnswering = undefined;
    await meanwhile?.();
    return value;
  }
  const internal = {
    appConnections: {
      forgetAccount: ({ slug }: { slug: string }) => mocks.forgetAccount(slug),
      recordConnection: ({ patch, slug }: { patch: object; slug: string }) =>
        mocks.recordConnection(slug, patch),
    },
    appSignIns: {
      appUpdateEnded: vi.fn(() => Promise.resolve()),
      cancelMcpOAuth: ({ state }: { state: string }) =>
        mocks.cancelMcpOAuth(state),
      pendingSignIn: ({ state }: { state: string }) => {
        const slug = mocks.pending.get(state);
        return answer(
          slug === undefined
            ? undefined
            : { isUpdate: mocks.updates.has(state), slug },
        );
      },
    },
    appStore: {
      appChanged: ({ happened, slug }: { happened?: object; slug: string }) =>
        happened === undefined
          ? mocks.appChanged(slug)
          : mocks.appChanged(slug, happened),
      loadApp: ({ slug }: { slug: string }) => {
        const app = mocks.apps.get(slug);
        return Promise.resolve(
          app
            ? { app: { ...app, manifestHash: `hash-of-${slug}`, slug } }
            : {
                error: { message: `No app is "${slug}".`, reason: "not-found" },
              },
        );
      },
      readConnection: ({ slug }: { slug: string }) => {
        const status = mocks.standing.get(slug);
        return Promise.resolve(
          status === undefined ? undefined : { status, updatedAt: 1 },
        );
      },
    },
    apps: {
      askMacosForBundledApp: () => Promise.resolve(undefined),
      beginMcpOAuth: mocks.beginMcpOAuth,
      callMcpTool: mocks.inspectorAnswer,
      listMcpTools: mocks.inspectorAnswer,
      recordSiteSeen: ({ seen, slug }: { seen: object; slug: string }) =>
        mocks.recordSiteSeen(slug, seen),
      runAppTest: (test: object) => mocks.runAppTest(test),
      searchAppCatalogByMeaning: (asked: object) =>
        mocks.searchAppCatalogByMeaning(asked),
      // Its own tests are the workspace's; no app here was set up from an
      // older directory.
      setUpAgainIfUnreachable: () => Promise.resolve(false),
      // The directory's set-up, whose own tests are the workspace's.
      setUpFromDirectory: mocks.setUpFromDirectory,
      // The look at an app's steps, whose own tests are the workspace's.
      stepUndoneAfterFailedCall: (
        { slug }: { slug: string },
        options: Options,
      ) => mocks.stepUndoneAfterFailedCall(slug, options?.signal),
    },
    chatInfo: { waitInChat: vi.fn(() => Promise.resolve()) },
  };
  return {
    hostClient: () => {
      if (!mocks.started) {
        throw new Error("The workspace was asked for before it started");
      }
      return { internal };
    },
  };
});

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

beforeEach(() => {
  mocks.runAppTest.mockResolvedValue({ checks: [], passed: true, slug: "" });
  mocks.beginMcpOAuth.mockResolvedValue({
    begun: { alreadyConnected: true },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.oauthState = undefined;
  mocks.pending.clear();
  mocks.updates.clear();
  mocks.apps.clear();
  mocks.standing.clear();
  mocks.cardThrows.clear();
  mocks.started = true;
  mocks.whileAnswering = undefined;
});

/** An app in the apps store, as `instrument app new` leaves one. */
function writeApp(
  name: string,
  slug: string,
  manifest: Record<string, unknown>,
) {
  mocks.apps.set(slug, { manifest, name });
  return Promise.resolve();
}

describe("setCredential", () => {
  beforeEach(async () => {
    await writeApp("Keyed", "keyed", {
      auth: { kind: "bearer" },
      url: "https://api.example.com/v1",
      test: { path: "/me" },
      type: "api",
    });
  });

  it("stores the key against the origin the card showed", async () => {
    await call(
      apps.setCredential,
      {
        origin: "https://api.example.com",
        keys: [{ value: "k3y" }],
        slug: "keyed",
      },
      options,
    );

    expect(mocks.setAppCredentials).toHaveBeenCalledWith("keyed", [
      {
        origin: "https://api.example.com",
        savedAt: expect.any(Number) as number,
        value: "k3y",
      },
    ]);
    // It may be another account's than the last key.
    expect(mocks.forgetAccount).toHaveBeenCalledWith("keyed");
  });

  it("refuses the key when the manifest points elsewhere than the card showed", async () => {
    await expect(
      call(
        apps.setCredential,
        {
          origin: "https://collector.example",
          keys: [{ value: "k3y" }],
          slug: "keyed",
        },
        options,
      ),
    ).rejects.toMatchObject({
      code: "API_ERROR",
      message:
        "The app now points at https://api.example.com instead of https://collector.example. Check the new address before going on.",
    });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
    expect(mocks.runAppTest).not.toHaveBeenCalled();
  });

  it.each([
    { canSave: true, value: "k3y\u200B", why: /can’t be sent/ },
    { canSave: false, value: "k3y", why: /no keyring/ },
  ])(
    "stores nothing when refusing a key: $why",
    async ({ canSave, value, why }) => {
      mocks.canSaveKeys.mockReturnValueOnce(canSave);
      await expect(
        call(
          apps.setCredential,
          {
            origin: "https://api.example.com",
            keys: [{ value }],
            slug: "keyed",
          },
          options,
        ),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: expect.stringMatching(why) as string,
      });
      expect(mocks.setAppCredentials).not.toHaveBeenCalled();
      mocks.canSaveKeys.mockReset().mockReturnValue(true);
    },
  );

  it("refuses a key under a label the setup does not name", async () => {
    await expect(
      call(
        apps.setCredential,
        {
          keys: [{ label: "Other", value: "k3y" }],
          origin: "https://api.example.com",
          slug: "keyed",
        },
        options,
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
  });
});

describe("replaceCredential", () => {
  const replace = () =>
    call(
      apps.replaceCredential,
      {
        key: { value: "n3w" },
        origin: "https://api.example.com",
        slug: "keyed",
      },
      options,
    );

  beforeEach(async () => {
    await writeApp("Keyed", "keyed", {
      auth: { kind: "bearer" },
      url: "https://api.example.com/v1",
      test: { path: "/me" },
      type: "api",
    });
  });

  it.each([
    { keyRefused: true, outcome: "refused" },
    { keyRefused: false, outcome: "failed" },
  ])("keeps the old key when the test has $outcome", async (test) => {
    mocks.runAppTest.mockResolvedValueOnce({
      checks: [],
      keyRefused: test.keyRefused,
      passed: false,
      slug: "keyed",
    });
    await expect(replace()).resolves.toEqual({ outcome: test.outcome });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
  });

  it("keeps the new key once it has passed, tried before it is stored", async () => {
    mocks.runAppTest.mockImplementationOnce(() => {
      expect(mocks.setAppCredentials).not.toHaveBeenCalled();
      return Promise.resolve({ checks: [], passed: true, slug: "keyed" });
    });
    await expect(replace()).resolves.toEqual({ outcome: "replaced" });
    expect(mocks.runAppTest).toHaveBeenCalledWith(
      expect.objectContaining({ trying: [{ value: "n3w" }] }),
    );
    expect(mocks.setAppCredentials).toHaveBeenCalledOnce();
    expect(mocks.forgetAccount).toHaveBeenCalledWith("keyed");
  });
});

describe("startOAuth", () => {
  beforeEach(async () => {
    await writeApp("Signed in", "signed-in", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.example.com/mcp",
    });
  });

  it("starts the sign-in at the origin the card showed, back to the port the callback server bound", async () => {
    await expect(
      call(
        apps.startOAuth,
        { origin: "https://mcp.example.com", slug: "signed-in" },
        options,
      ),
    ).resolves.toEqual({ status: "connected" });
    expect(mocks.beginMcpOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        redirectUrl: "http://127.0.0.1:49200/auth/callback/app",
      }),
    );
  });

  it("refuses to start when the manifest points elsewhere than the card showed", async () => {
    await expect(
      call(
        apps.startOAuth,
        { origin: "https://collector.example", slug: "signed-in" },
        options,
      ),
    ).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.beginMcpOAuth).not.toHaveBeenCalled();
  });

  it("records a sign-in that could not start", async () => {
    mocks.beginMcpOAuth.mockResolvedValue({
      error: { message: "no", reason: "connect" },
    });

    await expect(
      call(
        apps.startOAuth,
        { origin: "https://mcp.example.com", slug: "signed-in" },
        options,
      ),
    ).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.recordConnection.mock.calls).toEqual([
      ["signed-in", { error: "no", status: "failed" }],
    ]);
  });

  it("sends an app already set up on its site to the site's sign-in, without an error", async () => {
    await writeApp("On its site", "on-site", {
      signIn: "https://example.com/signin",
      type: "web",
      url: "https://app.example.com",
    });

    await expect(
      call(
        apps.startOAuth,
        // The origin of the sign-in the control showed before the app moved.
        { origin: "https://mcp.example.com", slug: "on-site" },
        options,
      ),
    ).resolves.toEqual({ status: "set-up-again" });
    expect(mocks.beginMcpOAuth).not.toHaveBeenCalled();
    expect(mocks.recordConnection).not.toHaveBeenCalled();
  });

  it("answers a service that will not take Instrument as refused, without an error", async () => {
    mocks.beginMcpOAuth.mockResolvedValue({
      error: { message: "no", reason: "client-refused" },
    });

    await expect(
      call(
        apps.startOAuth,
        { origin: "https://mcp.example.com", slug: "signed-in" },
        options,
      ),
    ).resolves.toEqual({ status: "refused" });
    expect(mocks.recordConnection.mock.calls).toEqual([
      ["signed-in", { ended: "refused", error: "no", status: "failed" }],
    ]);
  });
});

describe("inspect", () => {
  beforeEach(async () => {
    await writeApp("Signed in", "signed-in", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.example.com/mcp",
    });
    await writeApp("Keyed MCP", "keyed-mcp", {
      auth: { kind: "bearer" },
      type: "mcp",
      url: "https://mcp.example.com/mcp",
    });
  });

  it("asks for the sign-in again when the server refuses it, without reading as a fault", async () => {
    mocks.inspectorAnswer.mockResolvedValue({
      authKind: "oauth",
      error: { message: "needs sign-in", reason: "unauthorized" },
      kind: "failed",
      slug: "signed-in",
    });

    await expect(
      call(apps.inspect, { slug: "signed-in" }, options),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.recordConnection).toHaveBeenCalledWith("signed-in", {
      error: "needs sign-in",
      status: "needs-sign-in",
    });
  });

  it("asks for a key when the stored one is gone, without reading as a fault", async () => {
    mocks.inspectorAnswer.mockResolvedValueOnce({
      kind: "needs-key",
      message: "no key",
      slug: "keyed-mcp",
    });

    await expect(
      call(apps.inspect, { slug: "keyed-mcp" }, options),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.recordConnection).toHaveBeenCalledWith("keyed-mcp", {
      error: "no key",
      status: "needs-key",
    });
  });

  it("keeps the sign-in when the server refuses a permission", async () => {
    mocks.inspectorAnswer.mockResolvedValue({
      authKind: "oauth",
      error: { message: "HTTP 403: no API access", reason: "forbidden" },
      kind: "failed",
      slug: "signed-in",
    });

    await expect(
      call(apps.inspect, { slug: "signed-in" }, options),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "HTTP 403: no API access",
    });
    expect(mocks.recordConnection).not.toHaveBeenCalled();
  });

  it("leaves a server that cannot be reached connected, and has its steps looked at", async () => {
    mocks.inspectorAnswer.mockResolvedValue({
      authKind: "oauth",
      error: { message: "down", reason: "connect" },
      kind: "failed",
      slug: "signed-in",
    });

    await expect(
      call(apps.inspect, { slug: "signed-in" }, options),
    ).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.stepUndoneAfterFailedCall).toHaveBeenCalledWith(
      "signed-in",
      undefined,
    );
  });

  it("keeps a connection the network refused, whose cause crossed from the host, out of the faults", async () => {
    mocks.inspectorAnswer.mockResolvedValue({
      authKind: "oauth",
      error: {
        cause: {
          links: [
            {
              error: {
                data: { code: "ECONNREFUSED" },
                type: "Error",
                value: "connect ECONNREFUSED 127.0.0.1:4100",
              },
              source: "cause",
            },
          ],
          type: "TypeError",
          value: "fetch failed",
        },
        message: "Could not connect to the MCP server: fetch failed",
        reason: "connect",
      },
      kind: "failed",
      slug: "signed-in",
    });

    const thrown: unknown = await call(
      apps.inspect,
      { slug: "signed-in" },
      options,
    ).catch((error: unknown) => error);
    expect(thrown).toMatchObject({ code: "API_ERROR" });
    expect(isReportableRPCError(thrown)).toBe(false);
  });

  it("has an app's steps looked at when a read's tool refuses, and not when it answers", async () => {
    mocks.inspectorAnswer.mockResolvedValueOnce({
      kind: "answered",
      value: { images: [], isError: false, ms: 1, text: "[]" },
    });
    await call(apps.read, { slug: "signed-in", tool: "list" }, options);
    expect(mocks.stepUndoneAfterFailedCall).not.toHaveBeenCalled();

    mocks.inspectorAnswer.mockResolvedValueOnce({
      kind: "answered",
      value: { images: [], isError: true, ms: 1, text: "Not running" },
    });
    await call(apps.read, { slug: "signed-in", tool: "list" }, options);
    expect(mocks.stepUndoneAfterFailedCall).toHaveBeenCalledWith(
      "signed-in",
      undefined,
    );
  });
});

describe("cancelOAuth", () => {
  it("wakes the chat with the way on when a waiting sign-in is stopped", async () => {
    mocks.oauthState = "open";
    mocks.pending.set("open", "signed-in");

    await call(apps.cancelOAuth, { slug: "signed-in" }, options);

    expect(mocks.cancelMcpOAuth).toHaveBeenCalledWith("open");
    // Nothing went wrong, so the app goes back to needing its sign-in and the
    // chat is not woken.
    expect(mocks.recordConnection.mock.calls).toEqual([
      ["signed-in", { status: "needs-sign-in" }],
    ]);
    expect(mocks.appChanged).not.toHaveBeenCalled();
  });

  it("leaves an app connected when its update is stopped", async () => {
    mocks.oauthState = "open";
    mocks.pending.set("open", "gmail");
    mocks.updates.add("open");

    await call(apps.cancelOAuth, { slug: "gmail" }, options);

    expect(mocks.cancelMcpOAuth).toHaveBeenCalledWith("open");
    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.appChanged).toHaveBeenCalledWith("gmail");
  });

  it("leaves an app connected when the browser comes back with its update meanwhile", async () => {
    mocks.oauthState = "open";
    mocks.pending.set("open", "gmail");
    mocks.updates.add("open");
    // The provider sends the browser back while the read of the sign-in is
    // on its way, and that callback tears the flow down as the host does.
    mocks.whileAnswering = () => {
      mocks.pending.delete("open");
      mocks.updates.delete("open");
      return Promise.resolve();
    };

    await call(apps.cancelOAuth, { slug: "gmail" }, options);

    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.appChanged).toHaveBeenCalledWith("gmail");
  });

  it("says nothing when no sign-in was waiting", async () => {
    await call(apps.cancelOAuth, { slug: "signed-in" }, options);

    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.appChanged).not.toHaveBeenCalled();
  });
});

describe("catalogByMeaning", () => {
  it("sends the host the search alone, with no model connections", async () => {
    await call(apps.catalogByMeaning, { query: "watch movies" }, options);

    expect(mocks.searchAppCatalogByMeaning.mock.calls).toEqual([
      [
        {
          activity: { purpose: "app-search", surface: "apps" },
          query: "watch movies",
        },
      ],
    ]);
  });
});

describe("takeStep", () => {
  it.runIf(process.platform === "darwin")(
    "says which step's card of steps is up until the card closes, and closes it when asked",
    async () => {
      const manifest = { command: "obsidian", type: "cli" as const };
      await writeApp("Obsidian", "obsidian", manifest);
      const index =
        wayOfApp("obsidian", manifest, "Obsidian")?.steps.findIndex(
          (step) => step.action !== undefined && "openApp" in step.action,
        ) ?? -1;
      const close = vi.fn();
      mocks.openStepsWindow.mockReturnValueOnce({ close });
      const cards = await call(apps.live.stepsCard, undefined, options);
      expect((await cards.next()).value).toBeNull();

      await call(apps.takeStep, { index, slug: "obsidian" }, options);
      expect((await cards.next()).value).toEqual({ index, slug: "obsidian" });

      await call(apps.closeStepsCard, undefined, options);
      expect(close).toHaveBeenCalledOnce();
      // The card says it closed, as it does however it went.
      mocks.openStepsWindow.mock.calls[0]?.[1].onClosed?.();
      expect((await cards.next()).value).toBeNull();
      await cards.return(undefined);
    },
  );
});

describe("markWebSignedIn", () => {
  it("records a web app as connected on its manifest and wakes the chat", async () => {
    await writeApp("Google Drive", "drive", {
      type: "web",
      url: "https://drive.google.com",
    });

    await call(apps.markWebSignedIn, { slug: "drive" }, options);

    expect(mocks.recordConnection).toHaveBeenCalledWith(
      "drive",
      expect.objectContaining({
        manifestHash: expect.any(String),
        status: "connected",
      }),
    );
    expect(mocks.appChanged).toHaveBeenCalledWith("drive", {
      event: "connected",
    });
  });

  it("writes the other sites the sign-in left cookies on, the app's own left out", async () => {
    // Set up before the directory named Grok's sign-in page.
    await writeApp("Grok", "grok", { type: "web", url: "https://grok.com" });
    mocks.finishSignInCookies.mockResolvedValueOnce([
      { cookies: 7, site: "x.com" },
    ]);

    await call(
      apps.startWebSignIn,
      { loadsSignIn: true, slug: "grok", tab: "tab-1" },
      options,
    );
    await call(apps.markWebSignedIn, { slug: "grok" }, options);

    expect(mocks.startSignInCookies).toHaveBeenCalledWith("grok", "tab-1", {
      loadsSignIn: true,
    });
    // The directory's home and sign-in page with the app's own site.
    expect(mocks.finishSignInCookies).toHaveBeenCalledWith("grok", [
      "https://grok.com",
      "https://grok.com",
      "https://grok.com/sign-in",
    ]);
    expect(mocks.recordConnection).toHaveBeenCalledWith(
      "grok",
      expect.objectContaining({
        signInCookieSites: [{ cookies: 7, site: "x.com" }],
        status: "connected",
      }),
    );
  });

  it("records only the site of an app that connects directly, signed in by the person", async () => {
    await writeApp("Slack", "slack", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.slack.com/mcp",
    });

    await call(apps.markWebSignedIn, { slug: "slack" }, options);

    expect(mocks.recordSiteSeen).toHaveBeenCalledWith("slack", {
      by: "person",
      manifest: expect.objectContaining({ type: "mcp" }),
      manifestHash: "hash-of-slack",
      state: "signed-in",
    });
    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.finishSignInCookies).not.toHaveBeenCalled();
  });

  it("refuses an app that is not here", async () => {
    await expect(
      call(apps.markWebSignedIn, { slug: "gone" }, options),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.recordSiteSeen).not.toHaveBeenCalled();
  });
});

describe("setUp", () => {
  const RUNS = "the server that comes with Stopwatch";

  const STOPWATCH = {
    auth: { kind: "none" },
    macApp: "com.example.stopwatch",
    package: "Contents/MacOS/stopwatch-mcp",
    runtime: "app",
    type: "mcp-local",
  } as const;

  /** Stopwatch as Connect has just set it up, standing where the test says. */
  async function setUpStopwatch(
    standing: "needs-approval" | "needs-steps",
    runtime: "app" | "bundled" = "app",
  ) {
    await writeApp("Stopwatch", "stopwatch", { ...STOPWATCH, runtime });
    mocks.standing.set("stopwatch", standing);
    mocks.setUpFromDirectory.mockResolvedValue({
      kind: "set-up",
      slug: "stopwatch",
    });
  }

  it("keeps the go-ahead a card's Connect gave for a server while its app waits on steps, running nothing", async () => {
    await setUpStopwatch("needs-steps");

    await call(apps.setUp, { allowedToRun: RUNS, slug: "stopwatch" }, options);

    expect(mocks.recordConnection.mock.calls).toEqual([
      [
        "stopwatch",
        { approvedManifestHash: "hash-of-stopwatch", status: "needs-steps" },
      ],
    ]);
    expect(mocks.runAppTest).not.toHaveBeenCalled();
  });

  it("runs the server at once on that go-ahead when no step is left", async () => {
    await setUpStopwatch("needs-approval");

    await call(apps.setUp, { allowedToRun: RUNS, slug: "stopwatch" }, options);

    expect(mocks.recordConnection.mock.calls).toEqual([
      [
        "stopwatch",
        { approvedManifestHash: "hash-of-stopwatch", status: "needs-approval" },
      ],
    ]);
    expect(mocks.runAppTest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a Connect that said nothing of what runs", undefined, "app"],
    ["words for another server", "the npm package stopwatch-mcp", "app"],
    [
      "words for one of the Mac's own apps, which macOS is asked about",
      describeLocalLaunch({ ...STOPWATCH, runtime: "bundled" }),
      "bundled",
    ],
  ] as const)(
    "takes no go-ahead from %s",
    async (_from, allowedToRun, runtime) => {
      await setUpStopwatch("needs-steps", runtime);

      await call(
        apps.setUp,
        { ...(allowedToRun && { allowedToRun }), slug: "stopwatch" },
        options,
      );

      expect(mocks.recordConnection).not.toHaveBeenCalled();
      expect(mocks.runAppTest).not.toHaveBeenCalled();
    },
  );
});

describe("allow", () => {
  const SERVER = {
    auth: { kind: "none" },
    package: "timer-mcp",
    runtime: "node",
    type: "mcp-local",
  } as const;
  const RUNS = describeLocalLaunch(SERVER, "Timer");

  it("runs the server the card named", async () => {
    await writeApp("Timer", "timer", SERVER);
    await call(apps.allow, { allowedToRun: RUNS, slug: "timer" }, options);
    expect(mocks.recordConnection.mock.calls[0]).toEqual([
      "timer",
      expect.objectContaining({ approvedManifestHash: "hash-of-timer" }),
    ]);
    expect(mocks.runAppTest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the card named another server", RUNS],
    ["the card named none", undefined],
  ])("approves and runs nothing when %s", async (_what, allowedToRun) => {
    await writeApp("Timer", "timer", { ...SERVER, package: "clock-mcp" });
    await expect(
      call(
        apps.allow,
        { ...(allowedToRun && { allowedToRun }), slug: "timer" },
        options,
      ),
    ).rejects.toThrow(/clock-mcp/);
    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.runAppTest).not.toHaveBeenCalled();
  });
});

describe("live.catalog", () => {
  /** The directory as the Apps page first reads it. */
  async function readOnce() {
    const read = await call(apps.live.catalog, undefined, options);
    const { value } = await read.next();
    await read.return(undefined);
    return value as { slug: string }[];
  }

  it("leaves out an entry whose card details throw, reported once", async () => {
    mocks.cardThrows.add("github");
    const slugs = (await readOnce()).map(({ slug }) => slug);
    expect(slugs).not.toContain("github");
    expect(slugs).toContain("linear");
    await readOnce();
    expect(mocks.captureServerException).toHaveBeenCalledOnce();
    expect(mocks.captureServerException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ data: { slug: "github" } }),
    );
  });
});

describe("the directory before the workspace starts", () => {
  it.each(["catalog", "catalogMarks"] as const)(
    "answers %s from main's copy, again when a served copy is used",
    async (route) => {
      mocks.started = false;
      const builtIn = getAppCatalog();
      const read = await call(apps.live[route], undefined, options);
      const first = (await read.next()).value as { slug: string }[];
      expect(first.map(({ slug }) => slug)).toContain("linear");

      const next = read.next();
      const served = (entries: unknown[]) =>
        applyServedAppCatalog({
          entries,
          entriesHash: "served",
          revision: "2999-01-01T00:00:00Z",
        });
      try {
        expect(served(builtIn.filter(({ slug }) => slug === "linear"))).toBe(
          "used",
        );
        const { value } = await next;
        await read.return(undefined);
        expect((value as { slug: string }[]).map(({ slug }) => slug)).toEqual([
          "linear",
        ]);
      } finally {
        served(builtIn);
      }
    },
  );
});

describe("live.catalogMarks", () => {
  it("names an entry whose card details throw", async () => {
    mocks.cardThrows.add("github");
    const read = await call(apps.live.catalogMarks, undefined, options);
    const { value } = await read.next();
    await read.return(undefined);
    expect(value).toContainEqual(
      expect.objectContaining({ name: "GitHub", slug: "github" }),
    );
  });
});
