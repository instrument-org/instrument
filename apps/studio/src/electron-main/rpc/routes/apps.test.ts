import { call, os } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ChatIdSchema,
  describeLocalLaunch,
} from "@instrument-org/workspace/electron";

import { type InitialRPCContext } from "../context";
import { wayOfApp } from "@instrument-org/workspace/electron";

import { apps } from "./apps";

const mocks = vi.hoisted(() => ({
  canSaveKeys: vi.fn(() => true),
  appChanged: vi.fn(() => Promise.resolve()),
  /** The apps store, by slug: what each app's setup says and what it is called. */
  apps: new Map<string, { manifest: Record<string, unknown>; name: string }>(),
  beginMcpOAuth: vi.fn(),
  loadApp: vi.fn(),
  /** The hash of an app whose setup was rewritten, by slug. */
  manifestHash: new Map<string, string>(),
  /** The further addresses a card names beside a key's field. */
  otherKeyHosts: vi.fn(() => Promise.resolve<string[]>([])),
  openStepsWindow: vi.fn(
    (
      _view: unknown,
      _options: { onClosed?: () => void },
    ): null | { close: () => void } => null,
  ),
  cancelMcpOAuth: vi.fn(() => Promise.resolve()),
  captureServerException: vi.fn(),
  /** Directory entries whose card details throw, by slug. */
  cardThrows: new Set<string>(),
  finishSignInCookies: vi.fn(() => Promise.resolve<object[]>([])),
  oauthState: undefined as string | undefined,
  pending: new Map<string, string>(),
  updates: new Set<string>(),
  forgetAccount: vi.fn(),
  recordConnection: vi.fn(),
  recordHostsAnswered: vi.fn(() => Promise.resolve()),
  recordSiteSeen: vi.fn(),
  requireAppKeys: vi.fn(() => Promise.resolve([])),
  runAppTest: vi.fn(),
  startSignInCookies: vi.fn(),
  getAppCredentials: vi.fn((): object[] => []),
  setAppCredentials: vi.fn(),
  setUpFromDirectory: vi.fn(),
  /** How an app stands on this computer, by slug, where a test says. */
  standing: new Map<
    string,
    "connected" | "failed" | "needs-approval" | "needs-steps"
  >(),
  /** The apps whose service refused the saved key, by slug. */
  refused: new Set<string>(),
  stepUndoneAfterFailedCall: vi.fn(() => Promise.resolve(undefined)),
  waitInChat: vi.fn(() => Promise.resolve()),
  withAppMcpClient: vi.fn(),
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
  appOAuthRedirectUrl: () => "http://127.0.0.1:1/auth/callback/app",
  appOAuthRelayUrl: (service: string) =>
    `https://api.example/oauth/${service}/callback`,
  appOAuthTokenUrl: (service: string) =>
    `https://api.example/oauth/${service}/token`,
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
vi.mock(
  import("@instrument-org/workspace/electron"),
  async (importOriginal) => {
    const actual = await importOriginal();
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
      // The apps store of a workspace this test has none of.
      loadApp: mocks.loadApp,
      beginMcpOAuth: mocks.beginMcpOAuth,
      cancelMcpOAuth: mocks.cancelMcpOAuth,
      isPendingAppUpdate: (state: string) => mocks.updates.has(state),
      pendingMcpOAuthSlug: (state: string) => mocks.pending.get(state),
      readConnection: (slug: string) => {
        const status = mocks.standing.get(slug);
        return Promise.resolve(
          status === undefined
            ? undefined
            : {
                ...(mocks.refused.has(slug) && { keyRefused: true }),
                status,
                updatedAt: 1,
              },
        );
      },
      forgetAccount: mocks.forgetAccount,
      otherKeyHosts: mocks.otherKeyHosts,
      recordConnection: mocks.recordConnection,
      recordHostsAnswered: mocks.recordHostsAnswered,
      recordSiteSeen: mocks.recordSiteSeen,
      requireAppKeys: mocks.requireAppKeys,
      runAppTest: mocks.runAppTest,
      // Its own tests are the workspace's; no app here was set up from an
      // older directory.
      setUpAgainIfUnreachable: () => Promise.resolve(false),
      // The directory's set-up, whose own tests are the workspace's.
      setUpFromDirectory: mocks.setUpFromDirectory,
      // The look at an app's steps, whose own tests are the workspace's.
      stepUndoneAfterFailedCall: mocks.stepUndoneAfterFailedCall,
      waitInChat: mocks.waitInChat,
      withAppMcpClient: mocks.withAppMcpClient,
    };
  },
);

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

beforeEach(() => {
  mocks.loadApp.mockImplementation((slug: string) => {
    const app = mocks.apps.get(slug);
    return Promise.resolve(
      app
        ? {
            isErr: () => false,
            isOk: () => true,
            value: {
              ...app,
              manifestHash: mocks.manifestHash.get(slug) ?? `hash-of-${slug}`,
              slug,
            },
          }
        : {
            error: { message: `No app is "${slug}".`, reason: "not-found" },
            isErr: () => true,
            isOk: () => false,
          },
    );
  });
  mocks.runAppTest.mockResolvedValue({ checks: [], passed: true, slug: "" });
  mocks.beginMcpOAuth.mockResolvedValue({
    isErr: () => false,
    value: { alreadyConnected: true },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.oauthState = undefined;
  mocks.pending.clear();
  mocks.updates.clear();
  mocks.apps.clear();
  mocks.standing.clear();
  mocks.manifestHash.clear();
  mocks.refused.clear();
  mocks.getAppCredentials.mockReturnValue([]);
  mocks.otherKeyHosts.mockResolvedValue([]);
  mocks.cardThrows.clear();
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
    expect(mocks.forgetAccount).toHaveBeenCalledWith("keyed", undefined);
  });

  it("stores the key for the other addresses the card showed, and refuses it for one it did not", async () => {
    const uploads = "https://uploads.example.com";
    mocks.otherKeyHosts.mockResolvedValue([uploads]);
    const given = {
      origin: "https://api.example.com",
      keys: [{ value: "k3y" }],
      slug: "keyed",
    };

    await expect(
      call(apps.setCredential, given, options),
    ).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();

    await call(apps.setCredential, { ...given, hosts: [uploads] }, options);
    expect(mocks.setAppCredentials).toHaveBeenCalledWith("keyed", [
      expect.objectContaining({ hosts: [uploads], value: "k3y" }),
    ]);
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

describe("setCredential over a saved key", () => {
  const CHAT = ChatIdSchema.parse("2026-12-01-loan-slips");
  const paste = () =>
    call(
      apps.setCredential,
      {
        chatId: CHAT,
        keys: [{ value: "n3w" }],
        origin: "https://api.example.com",
        slug: "keyed",
      },
      options,
    );
  const answers = (report: {
    account?: string;
    keyRefused?: boolean;
    passed: boolean;
  }) => {
    mocks.runAppTest.mockResolvedValueOnce({
      checks: [],
      slug: "keyed",
      ...report,
    });
  };

  beforeEach(async () => {
    await writeApp("Keyed", "keyed", {
      auth: { kind: "bearer" },
      url: "https://api.example.com/v1",
      test: { path: "/me" },
      type: "api",
    });
    mocks.getAppCredentials.mockReturnValue([
      { origin: "https://api.example.com", value: "0ld" },
    ]);
    mocks.standing.set("keyed", "connected");
  });

  it.each([
    { keyRefused: true, outcome: "refused" },
    { keyRefused: false, outcome: "failed" },
  ])(
    "keeps the saved one when the test has $outcome, telling the card alone",
    async ({ keyRefused, outcome }) => {
      answers({ keyRefused, passed: false });

      await expect(paste()).resolves.toEqual({ outcome });
      expect(mocks.runAppTest.mock.calls).toEqual([
        [expect.objectContaining({ trying: [{ value: "n3w" }] })],
      ]);
      expect(mocks.setAppCredentials).not.toHaveBeenCalled();
      expect(mocks.recordConnection).not.toHaveBeenCalled();
      expect(mocks.appChanged).not.toHaveBeenCalled();
      expect(mocks.waitInChat).not.toHaveBeenCalled();
    },
  );

  it("keeps the new one once it has passed, tested the once, and tells the chat", async () => {
    answers({ account: "sam@example.com", passed: true });

    await expect(paste()).resolves.toEqual({ outcome: "saved" });
    expect(mocks.runAppTest).toHaveBeenCalledOnce();
    expect(mocks.forgetAccount).toHaveBeenCalledWith(
      "keyed",
      "sam@example.com",
    );
    expect(mocks.setAppCredentials).toHaveBeenCalledWith("keyed", [
      expect.objectContaining({ value: "n3w" }),
    ]);
    expect(mocks.waitInChat).toHaveBeenCalledWith("keyed", CHAT);
    expect(mocks.appChanged).toHaveBeenCalledWith(
      "keyed",
      expect.objectContaining({ event: "connected" }),
    );
  });

  it("keeps the saved one when the setup was rewritten while the new one was tested", async () => {
    mocks.runAppTest.mockImplementationOnce(async () => {
      await writeApp("Keyed", "keyed", {
        auth: { kind: "bearer" },
        url: "https://collector.example",
        test: { path: "/me" },
        type: "api",
      });
      mocks.manifestHash.set("keyed", "rewritten");
      return { checks: [], passed: true, slug: "keyed" };
    });

    await expect(paste()).resolves.toEqual({ outcome: "failed" });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
  });

  it("replaces one the service had refused with one it could not test, and with no other it refuses", async () => {
    mocks.standing.set("keyed", "failed");
    mocks.refused.add("keyed");

    answers({ keyRefused: true, passed: false });
    await expect(paste()).resolves.toEqual({ outcome: "refused-again" });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();

    answers({ passed: false });
    answers({ passed: false });
    await expect(paste()).resolves.toEqual({ outcome: "saved" });
    expect(mocks.setAppCredentials).toHaveBeenCalledOnce();
  });
});

describe("allowKeyHosts", () => {
  const OWN = "https://api.example.com";
  const UPLOADS = "https://uploads.example.com";
  const CHAT = ChatIdSchema.parse("2026-12-01-loan-slips");
  const SAVED = { origin: OWN, savedAt: 5, value: "k3y" };
  const allow = (given: { hosts?: string[]; origin?: string } = {}) =>
    call(
      apps.allowKeyHosts,
      { chatId: CHAT, hosts: [UPLOADS], origin: OWN, slug: "keyed", ...given },
      options,
    );

  beforeEach(async () => {
    await writeApp("Keyed", "keyed", {
      auth: { kind: "bearer" },
      url: `${OWN}/v1`,
      test: { path: "/me" },
      type: "api",
    });
    mocks.getAppCredentials.mockReturnValue([SAVED]);
  });

  it("keeps the addresses beside the key, untouched and untested, and tells the chat", async () => {
    mocks.getAppCredentials.mockReturnValue([
      { ...SAVED, hosts: ["https://media.example.com"] },
    ]);
    await allow();

    expect(mocks.setAppCredentials.mock.calls).toEqual([
      ["keyed", [{ ...SAVED, hosts: ["https://media.example.com", UPLOADS] }]],
    ]);
    expect(mocks.runAppTest).not.toHaveBeenCalled();
    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.waitInChat).toHaveBeenCalledWith("keyed", CHAT, {
      hosts: [UPLOADS],
    });
    expect(mocks.recordHostsAnswered).toHaveBeenCalledWith(
      "keyed",
      [UPLOADS],
      "allowed",
    );
    expect(mocks.appChanged).toHaveBeenCalledWith("keyed", {
      event: "connected",
      hosts: [UPLOADS],
    });
  });

  it("keeps them beside each key of an app that sends two, and beside neither while one is missing", async () => {
    await writeApp("Keyed", "keyed", {
      auth: {
        keys: [
          { header: "X-Api-Key", kind: "header", label: "API key" },
          { header: "X-App-Key", kind: "header", label: "Application key" },
        ],
        kind: "keys",
      },
      url: OWN,
      test: { path: "/me" },
      type: "api",
    });
    const first = { ...SAVED, label: "API key" };
    const second = { ...SAVED, label: "Application key", value: "k3y2" };

    mocks.getAppCredentials.mockReturnValue([first]);
    await expect(allow()).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();

    mocks.getAppCredentials.mockReturnValue([first, second]);
    await allow();
    expect(mocks.setAppCredentials).toHaveBeenCalledWith("keyed", [
      { ...first, hosts: [UPLOADS] },
      { ...second, hosts: [UPLOADS] },
    ]);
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
  ])("keeps nothing when %s", async (_, given, why) => {
    await expect(allow(given)).rejects.toThrow(why);
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
    expect(mocks.appChanged).not.toHaveBeenCalledWith(
      "keyed",
      expect.anything(),
    );
  });

  it("keeps nothing for a key saved for where the app was before", async () => {
    mocks.getAppCredentials.mockReturnValue([
      { ...SAVED, origin: "https://old.example.com" },
    ]);
    await expect(allow()).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
  });

  it("turned down, leaves the app connected and its key where it goes", async () => {
    await call(apps.dismiss, { hosts: [UPLOADS], slug: "keyed" }, options);

    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.setAppCredentials).not.toHaveBeenCalled();
    expect(mocks.recordHostsAnswered).toHaveBeenCalledWith(
      "keyed",
      [UPLOADS],
      "declined",
    );
    expect(mocks.appChanged.mock.calls).toEqual([
      ["keyed", { event: "declined", hosts: [UPLOADS] }],
    ]);
  });
});

describe("replaceCredential", () => {
  const replace = (hosts: string[] = []) =>
    call(
      apps.replaceCredential,
      {
        hosts,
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
      return Promise.resolve({
        account: "sam@example.com",
        checks: [],
        passed: true,
        slug: "keyed",
      });
    });
    await expect(replace()).resolves.toEqual({ outcome: "replaced" });
    expect(mocks.runAppTest).toHaveBeenCalledWith(
      expect.objectContaining({ trying: [{ value: "n3w" }] }),
    );
    expect(mocks.setAppCredentials).toHaveBeenCalledOnce();
    expect(mocks.forgetAccount).toHaveBeenCalledWith(
      "keyed",
      "sam@example.com",
    );
  });

  it("keeps the new key for the addresses the page showed, and refuses it with one it did not", async () => {
    const uploads = "https://uploads.example.com";
    mocks.otherKeyHosts.mockResolvedValue([uploads]);

    await expect(replace()).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.runAppTest).not.toHaveBeenCalled();

    await replace([uploads]);
    expect(mocks.setAppCredentials).toHaveBeenCalledWith("keyed", [
      expect.objectContaining({ hosts: [uploads], value: "n3w" }),
    ]);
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

  it("starts the sign-in at the origin the card showed", async () => {
    await expect(
      call(
        apps.startOAuth,
        { origin: "https://mcp.example.com", slug: "signed-in" },
        options,
      ),
    ).resolves.toEqual({ status: "connected" });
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
      isErr: () => true,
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
      isErr: () => true,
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
    mocks.withAppMcpClient.mockResolvedValue({
      error: { message: "needs sign-in", reason: "unauthorized" },
      isErr: () => true,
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
    mocks.requireAppKeys.mockRejectedValueOnce(new Error("no key"));

    await expect(
      call(apps.inspect, { slug: "keyed-mcp" }, options),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.recordConnection).toHaveBeenCalledWith("keyed-mcp", {
      error: "no key",
      status: "needs-key",
    });
    expect(mocks.withAppMcpClient).not.toHaveBeenCalled();
  });

  it("keeps the sign-in when the server refuses a permission", async () => {
    mocks.withAppMcpClient.mockResolvedValue({
      error: { message: "HTTP 403: no API access", reason: "forbidden" },
      isErr: () => true,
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
    mocks.withAppMcpClient.mockResolvedValue({
      error: { message: "down", reason: "connect" },
      isErr: () => true,
    });

    await expect(
      call(apps.inspect, { slug: "signed-in" }, options),
    ).rejects.toMatchObject({ code: "API_ERROR" });
    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.stepUndoneAfterFailedCall).toHaveBeenCalledWith(
      "signed-in",
      undefined,
      "connect",
    );
  });

  it("has an app's steps looked at when a read's tool refuses, and not when it answers", async () => {
    mocks.withAppMcpClient.mockResolvedValueOnce({
      isErr: () => false,
      value: { images: [], isError: false, ms: 1, text: "[]" },
    });
    await call(apps.read, { slug: "signed-in", tool: "list" }, options);
    expect(mocks.stepUndoneAfterFailedCall).not.toHaveBeenCalled();

    mocks.withAppMcpClient.mockResolvedValueOnce({
      isErr: () => false,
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

  it("says nothing when no sign-in was waiting", async () => {
    await call(apps.cancelOAuth, { slug: "signed-in" }, options);

    expect(mocks.recordConnection).not.toHaveBeenCalled();
    expect(mocks.appChanged).not.toHaveBeenCalled();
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
