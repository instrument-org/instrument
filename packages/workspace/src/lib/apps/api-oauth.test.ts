import { installReporter } from "../reporter";
import { type WorkspaceAppsConfig } from "../../types";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { serveRegisteredClient } from "../../test/helpers/serve-registered-client";
import { appsRequest } from "../capabilities/apps";
import { capabilityContexts } from "../capabilities/context";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { performSignedInRequest } from "./api-oauth";
import { resetServedAppCatalog } from "./catalog";
import { type McpOAuthStore } from "./mcp/oauth-provider";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "./memory-config";
import { publisher } from "../../rpc/publisher";
import { stopSignIn } from "./mcp/oauth-flow";
import { addWay, setUpFromDirectory } from "./set-up";
import { disconnectApp, recordConnection } from "./connection";
import { type ApiAppManifest, AppSlugSchema } from "./manifest";
import { KeyFileError } from "../model-access/key-store";
import { noteSignInReplaced, watchSignIn } from "./sign-in-watch";
import {
  memoryOAuth,
  memorySignInPages,
  startedSignIn,
} from "../../test/helpers/memory-sign-in-pages";
import { loadApp, readAppGuide, writeApp } from "./store";
import { createMockServices } from "../../test/helpers/mock-services";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

const MICROSOFT_CLIENT_ID = "eb827d4c-f05a-4857-be47-496124fa5c50";
const LOOPBACK = "http://127.0.0.1:49200/auth/callback/app";

/**
 * Our API's token route for Outlook, which answers as Microsoft would once
 * it adds the secret, and Microsoft Graph's /me, which takes only the access
 * token `graph.accepts` names.
 */
function serveMicrosoft() {
  const graph = { accepts: "at-1", authorizations: [] as (null | string)[] };
  const tokenRequests: Record<string, string>[] = [];
  const refreshTokens = new Map([
    ["rt-1", { access_token: "at-2", refresh_token: "rt-2" }],
  ]);
  // A refresh token whose answer waits for its promise, and a promise each
  // request for one resolves once it has arrived.
  const held = new Map<string, Promise<void>>();
  const arrived = new Map<string, () => void>();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url === "https://api.example/oauth/outlook/token") {
      const body = Object.fromEntries(
        new URLSearchParams(
          init?.body instanceof URLSearchParams ? init.body : "",
        ),
      );
      tokenRequests.push(body);
      const refreshToken = body.refresh_token ?? "";
      arrived.get(refreshToken)?.();
      await held.get(refreshToken);
      // Our token route down, which says nothing about the sign-in itself.
      if (body.refresh_token === "rt-unreachable") {
        return new Response("Service Unavailable", { status: 503 });
      }
      const issued =
        body.grant_type === "authorization_code" && body.code === "the-code"
          ? { access_token: "at-1", refresh_token: "rt-1" }
          : body.grant_type === "refresh_token"
            ? refreshTokens.get(body.refresh_token ?? "")
            : undefined;
      return issued
        ? Response.json({
            ...issued,
            expires_in: 3599,
            ext_expires_in: 3599,
            scope:
              "Mail.ReadWrite Mail.Send Calendars.ReadWrite User.Read profile openid email",
            token_type: "Bearer",
          })
        : Response.json(
            {
              error: "invalid_grant",
              error_description: "AADSTS70000: The provided grant is invalid.",
            },
            { status: 400 },
          );
    }
    if (url === "https://graph.microsoft.com/v1.0/me") {
      const authorization = new Headers(init?.headers).get("authorization");
      graph.authorizations.push(authorization);
      return authorization === `Bearer ${graph.accepts}`
        ? Response.json({
            displayName: "Mac User",
            mail: "mac-user@outlook.com",
          })
        : Response.json(
            { error: { code: "InvalidAuthenticationToken" } },
            { status: 401 },
          );
    }
    return new Response(null, { status: 404 });
  });
  const hold = (refreshToken: string) => {
    let release = () => {};
    held.set(
      refreshToken,
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const reached = new Promise<void>((resolve) => {
      arrived.set(refreshToken, resolve);
    });
    return { reached, release: () => release() };
  };
  return { graph, hold, refreshTokens, tokenRequests };
}

describe("an API app signed in with Instrument's Microsoft client", () => {
  let browser: ReturnType<typeof memorySignInPages>;
  let store: McpOAuthStore;

  beforeEach(() => {
    // Only admins are served the client for now; the seed carries the rest.
    serveRegisteredClient("outlook", MICROSOFT_CLIENT_ID);
    browser = memorySignInPages(LOOPBACK);
    store = createMemoryOAuthStore();
    apps = {
      ...createMemoryAppsConfig(),
      oauth: memoryOAuth(browser.pages, store),
    };
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetServedAppCatalog();
    apps = createMemoryAppsConfig();
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  });

  it("signs in through the relay, redeems and refreshes at our API, and calls Graph", async () => {
    const microsoft = serveMicrosoft();

    const setUp = await setUpFromDirectory({ apps, slug: "outlook" });
    if (setUp.kind !== "set-up") {
      throw new Error("Expected Outlook to be set up from the directory");
    }
    const { slug } = setUp;
    const app = (await loadApp(slug))._unsafeUnwrap();
    const { manifest } = app;
    if (manifest.type !== "api") {
      throw new Error("Expected an API app");
    }
    expect(manifest).toEqual({
      auth: { kind: "oauth" },
      service: "outlook",
      test: { path: "/me" },
      type: "api",
      url: "https://graph.microsoft.com/v1.0",
    });
    expect(await apps.connections.get(slug)).toMatchObject({
      status: "needs-sign-in",
    });

    const begun = await startedSignIn({ apps, slug });
    const page = new URL(begun.authorizationUrl);
    expect(`${page.origin}${page.pathname}`).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    );
    expect(begun.state).toMatch(/^49200\./);
    expect(page.searchParams.get("state")).toBe(begun.state);
    expect(
      Object.fromEntries(
        [...page.searchParams].filter(
          ([name]) => !["code_challenge", "state"].includes(name),
        ),
      ),
    ).toMatchInlineSnapshot(`
      {
        "client_id": "eb827d4c-f05a-4857-be47-496124fa5c50",
        "code_challenge_method": "S256",
        "prompt": "select_account",
        "redirect_uri": "https://api.example/oauth/outlook/callback",
        "response_type": "code",
        "scope": "offline_access User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite",
      }
    `);

    const isStill = watchSignIn(slug);
    const completed = await browser.comeBack({
      code: "the-code",
      state: begun.state,
    });
    expect(completed).toEqual({
      kind: "connected",
      opensIn: "app",
      service: { directory: "outlook", name: "Outlook" },
    });
    // What a call made before it finds says nothing of the new sign-in.
    expect(isStill()).toBe(false);
    expect(await apps.connections.get(slug)).toMatchObject({
      signedInFrom: "app",
      status: "connected",
    });

    // An hour on, Graph refuses the first access token: the request refreshes
    // once and goes again.
    microsoft.graph.accepts = "at-2";
    const signed = await performSignedInRequest({
      apps,
      body: undefined,
      manifest,
      method: "GET",
      params: {},
      path: "/me",
      signal: AbortSignal.timeout(5000),
      slug,
    });
    expect(signed.token).toBe("at-2");
    expect(signed.result._unsafeUnwrap().status).toBe(200);
    expect((await store.getTokens(slug))?.value).toMatchObject({
      access_token: "at-2",
      refresh_token: "rt-2",
    });
    expect(microsoft.graph.authorizations).toEqual([
      "Bearer at-1",
      "Bearer at-1",
      "Bearer at-2",
    ]);

    expect(
      microsoft.tokenRequests.map((body) => ({
        ...body,
        ...(body.code_verifier && { code_verifier: "<verifier>" }),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "client_id": "eb827d4c-f05a-4857-be47-496124fa5c50",
          "code": "the-code",
          "code_verifier": "<verifier>",
          "grant_type": "authorization_code",
          "redirect_uri": "https://api.example/oauth/outlook/callback",
        },
        {
          "client_id": "eb827d4c-f05a-4857-be47-496124fa5c50",
          "grant_type": "refresh_token",
          "refresh_token": "rt-1",
        },
      ]
    `);
  });

  it("connects nothing when the app is disconnected as its new sign-in is tested", async () => {
    serveMicrosoft();
    const setUp = await setUpFromDirectory({ apps, slug: "outlook" });
    if (setUp.kind !== "set-up") {
      throw new Error("Expected Outlook to be set up from the directory");
    }
    const { slug } = setUp;
    const begun = await startedSignIn({ apps, slug });
    const serve = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input) === "https://graph.microsoft.com/v1.0/me") {
        await disconnectApp(apps, slug);
      }
      return serve?.(input, init) ?? new Response(null, { status: 404 });
    });

    const completed = await browser.comeBack({
      code: "the-code",
      state: begun.state,
    });

    expect(completed).toEqual({ kind: "expired" });
    expect(await apps.connections.list()).toEqual({});
  });

  it("keeps no tokens where the app is disconnected while its code is being exchanged", async () => {
    const microsoft = serveMicrosoft();
    // The exchange names no refresh token.
    const held = microsoft.hold("");
    const saveTokens = vi.spyOn(store, "saveTokens");
    const setUp = await setUpFromDirectory({ apps, slug: "outlook" });
    if (setUp.kind !== "set-up") {
      throw new Error("Expected Outlook to be set up from the directory");
    }
    const { slug } = setUp;
    const { state } = await startedSignIn({ apps, slug });
    const page = browser.comeBack({ code: "the-code", state });
    await held.reached;

    await disconnectApp(apps, slug);
    held.release();

    expect(await page).toEqual({ kind: "expired" });
    await vi.waitFor(() => {
      expect(saveTokens).toHaveBeenCalled();
    });
    await saveTokens.mock.results[0]?.value;
    expect(await store.getTokens(slug)).toBeUndefined();
    expect(await apps.connections.list()).toEqual({});
  });

  it("opens no page where the sign-in couldn't be saved", async () => {
    vi.spyOn(store, "requireSavable").mockRejectedValue(
      new KeyFileError("no keyring"),
    );
    await setUpFromDirectory({ apps, slug: "outlook" });

    await expect(startedSignIn({ apps, slug: "outlook" })).rejects.toThrow(
      "no keyring",
    );

    expect(browser.expected).toEqual([]);
  });

  it("asks for a new sign-in once Microsoft refuses the refresh token", async () => {
    // A refresh token no other test spends, since fetchForMcp shares a
    // successful refresh of one token for a minute.
    const microsoft = serveMicrosoft();
    microsoft.graph.accepts = "at-none";
    const manifest = {
      auth: { kind: "oauth" },
      service: "outlook",
      test: { path: "/me" },
      type: "api",
      url: "https://graph.microsoft.com/v1.0",
    } satisfies ApiAppManifest;
    await store.saveTokens("outlook", {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-1",
        refresh_token: "rt-revoked",
        token_type: "Bearer",
      },
    });

    await expect(
      performSignedInRequest({
        apps,
        body: undefined,
        manifest,
        method: "GET",
        params: {},
        path: "/me",
        signal: AbortSignal.timeout(5000),
        slug: "outlook",
      }),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: The user has to sign in again: connect_app with "outlook". If that sign-in fails or is refused, its site can be used instead: open https://outlook.office.com in a tab, then connect_app with "outlook.site".]`,
    );
    expect(await store.getTokens("outlook")).toBeUndefined();
  });

  /**
   * `app request` from `role` to a connected Outlook whose API refuses the
   * access token both before and after a refresh, and what it threw, with
   * `whileOut` run while the refresh is out. `name` keeps each test's app and
   * refresh token its own.
   */
  async function requestRefusedAfterRefresh(
    role: "chat" | "task",
    {
      name = role,
      whileOut = () => {},
    }: { name?: string; whileOut?: (slug: string) => void } = {},
  ) {
    const microsoft = serveMicrosoft();
    microsoft.graph.accepts = "at-none";
    // fetchForMcp shares a successful refresh of one token for a minute.
    microsoft.refreshTokens.set(`rt-refused-${name}`, {
      access_token: `at-refused-${name}`,
      refresh_token: `rt-after-${name}`,
    });
    const held = microsoft.hold(`rt-refused-${name}`);
    const slug = AppSlugSchema.parse(`outlook-refused-${name}`);
    await writeApp({
      guide: "Mail and calendar.",
      manifest: {
        auth: { kind: "oauth" },
        service: "outlook",
        test: { path: "/me" },
        type: "api",
        url: "https://graph.microsoft.com/v1.0",
      },
      name: "Outlook",
      replacesGuide: true,
      slug,
    });
    const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
    await recordConnection(apps, slug, {
      connectedAt: 1,
      manifestHash,
      status: "connected",
    });
    await store.saveTokens(slug, {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-1",
        refresh_token: `rt-refused-${name}`,
        token_type: "Bearer",
      },
    });
    const failing = appsRequest
      .run(
        {
          app: slug,
          headers: {},
          method: "GET",
          no_wait: false,
          params: {},
          path: "/me",
        },
        capabilityContexts(
          {
            chatId: ChatIdSchema.parse("api-oauth-request"),
            role,
            services: createMockServices({ apps }),
            sessionId: StoreId.newSessionId(),
          },
          "script",
        )(),
      )
      .catch((error: unknown) => error);
    await held.reached;
    whileOut(slug);
    held.release();
    const failure = String(await failing);
    const connection = await apps.connections.get(slug);
    return { failure, status: connection?.status };
  }

  it("keeps an app signed in again meanwhile connected when the API refuses the sign-in before", async () => {
    const { status } = await requestRefusedAfterRefresh("chat", {
      name: "replaced",
      whileOut: noteSignInReplaced,
    });
    expect(status).toBe("connected");
  });

  it("tells the chat the sign-in is gone when the API refuses a refreshed token", async () => {
    const { failure, status } = await requestRefusedAfterRefresh("chat");
    expect(status).toBe("needs-sign-in");
    expect(failure).toMatchInlineSnapshot(`
      "ServiceFailure: GET https://graph.microsoft.com/v1.0/me -> 401 (application/json)
      {"error":{"code":"InvalidAuthenticationToken"}}
      "outlook-refused-chat" has no API connected: its sign-in lapsed.
      Also: https://outlook.office.com in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site outlook-refused-chat signed-in\` or \`signed-out\`.
      Signed in there, do the work there. Only where the site is signed out or can't do the job: connect_app with "outlook-refused-chat"; the user signs in."
    `);
  });

  it("hands a sign-in the API refuses after a refresh to the chat from a task", async () => {
    const { failure, status } = await requestRefusedAfterRefresh("task");
    expect(status).toBe("needs-sign-in");
    expect(failure).toMatchInlineSnapshot(
      `
      "ServiceFailure: GET https://graph.microsoft.com/v1.0/me -> 401 (application/json)
      {"error":{"code":"InvalidAuthenticationToken"}}
      "outlook-refused-task" has no API connected: its sign-in lapsed.
      Also: https://outlook.office.com in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site outlook-refused-task signed-in\` or \`signed-out\`.
      Signed in there, do the work there. Only where the site is signed out or can't do the job: name "outlook-refused-task" in the needs fence that ends your last message."
    `,
    );
  });

  it("keeps the sign-in and names the web when the token route is down", async () => {
    const microsoft = serveMicrosoft();
    microsoft.graph.accepts = "at-none";
    await store.saveTokens("outlook", {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-1",
        refresh_token: "rt-unreachable",
        token_type: "Bearer",
      },
    });

    await expect(
      performSignedInRequest({
        apps,
        body: undefined,
        manifest: {
          auth: { kind: "oauth" },
          service: "outlook",
          test: { path: "/me" },
          type: "api",
          url: "https://graph.microsoft.com/v1.0",
        },
        method: "GET",
        params: {},
        path: "/me",
        signal: AbortSignal.timeout(5000),
        slug: "outlook",
      }),
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Refreshing outlook's sign-in failed: OAuth server_error: HTTP 503: Invalid OAuth error response: SyntaxError: Unexpected token 'S', "Service Unavailable" is not valid JSON. Raw body: Service Unavailable. Signing in again does not change this. Try again in a minute; if it keeps failing, its site can be used instead: open https://outlook.office.com in a tab, then connect_app with "outlook.site".]`,
    );
    expect((await store.getTokens("outlook"))?.value.refresh_token).toBe(
      "rt-unreachable",
    );
  });

  it("reports a lapse it could not record", async () => {
    const setUp = await setUpFromDirectory({ apps, slug: "outlook" });
    if (setUp.kind !== "set-up") {
      throw new Error("Expected Outlook to be set up from the directory");
    }
    const captureException = vi.fn();
    onTestFinished(installReporter(captureException));
    const refused = new Error("the disk is full");
    const refusing: WorkspaceAppsConfig = {
      ...apps,
      connections: {
        ...apps.connections,
        change: async (slug, change) => {
          const next = change(await apps.connections.get(slug));
          if (next?.ended === "expired") {
            throw refused;
          }
          return apps.connections.change(slug, () => next);
        },
      },
    };
    await startedSignIn({ apps: refusing, lapseMs: 0, slug: setUp.slug });
    await vi.waitFor(() => {
      expect(captureException).toHaveBeenCalledWith(refused);
    });
  });

  it("lapses a sign-in nobody finishes, and tells the chat the web is next", async () => {
    const heard: { name: string; slug: string }[] = [];
    const stop = publisher.subscribe("app.event", (event) => {
      heard.push(event);
    });
    try {
      const setUp = await setUpFromDirectory({ apps, slug: "outlook" });
      if (setUp.kind !== "set-up") {
        throw new Error("Expected Outlook to be set up from the directory");
      }
      // A sign-in that lapses at once, not a fake clock moved past the
      // lapse: a fake clock reaches the workspace's local records copy too,
      // where moving it ends the time limit of a folder operation under way
      // at once, and the folder reads as held up for the tests after.
      const begun = await startedSignIn({ apps, lapseMs: 0, slug: setUp.slug });
      await vi.waitFor(async () => {
        expect(await apps.connections.get(setUp.slug)).toMatchObject({
          ended: "expired",
        });
      });

      // Nothing went wrong, so nobody is told: the app is back to needing its
      // sign-in, with a word of why.
      expect(heard).toEqual([]);
      expect(await apps.connections.get(setUp.slug)).toMatchObject({
        ended: "expired",
        status: "needs-sign-in",
      });
      // The page coming back after the lapse finds nothing waiting.
      expect(
        await browser.comeBack({ code: "the-code", state: begun.state }),
      ).toEqual({ kind: "expired" });
    } finally {
      stop();
    }
  });

  describe("adding the direct sign-in to an app on its site", () => {
    const slug = AppSlugSchema.parse("outlook");
    const added = "outlook.api";

    beforeEach(async () => {
      await writeApp({
        guide: "Worked in a tab.",
        manifest: {
          account: "mac-user@outlook.com",
          service: "outlook",
          type: "web",
          url: "https://outlook.live.com",
        },
        name: "Outlook",
        slug,
      });
      const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
      await recordConnection(apps, slug, {
        connectedAt: 1,
        manifestHash,
        status: "connected",
      });
    });

    async function begin(lapseMs?: number) {
      expect(await addWay(apps, slug, "api")).toMatchObject({
        kind: "ready",
        slug: added,
      });
      const begun = await startedSignIn({ apps, lapseMs, slug: added });
      return begun;
    }

    async function site() {
      const { manifest } = (await loadApp(slug))._unsafeUnwrap();
      return {
        connection: await apps.connections.get(slug),
        guide: await readAppGuide(slug),
        manifest,
      };
    }

    const statusOf = async (name: string) =>
      (await apps.connections.get(name))?.status;

    it("connects it beside the site", async () => {
      serveMicrosoft();
      const before = await site();
      const { state } = await begin();
      await browser.comeBack({ code: "the-code", state });
      expect(await statusOf(added)).toBe("connected");
      expect(await site()).toEqual(before);
    });

    it.each([
      ["stopped", () => stopSignIn(apps, added)],
      [
        "refused",
        (state: string) => browser.comeBack({ code: "a-wrong-code", state }),
      ],
    ])("leaves the site connected when it is %s", async (_, end) => {
      serveMicrosoft();
      const before = await site();
      const { state } = await begin();
      await end(state);
      expect(await statusOf(added)).not.toBe("connected");
      expect(before.connection?.status).toBe("connected");
      expect(await site()).toEqual(before);
    });

    it("leaves the site connected when nobody finishes it", async () => {
      const before = await site();
      // Lapsing at once, for the reason the lapse above does.
      await begin(0);
      await vi.waitFor(async () => {
        expect(await apps.connections.get(added)).toMatchObject({
          ended: "expired",
        });
      });
      expect(await site()).toEqual(before);
    });
  });

  it("never sends a sign-in to another origin than the one it was given for", async () => {
    const microsoft = serveMicrosoft();
    await store.saveTokens("outlook", {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-1",
        refresh_token: "rt-1",
        token_type: "Bearer",
      },
    });

    await expect(
      performSignedInRequest({
        apps,
        body: undefined,
        manifest: {
          auth: { kind: "oauth" },
          service: "outlook",
          test: { path: "/me" },
          type: "api",
          url: "https://graph.example.com/v1.0",
        },
        method: "GET",
        params: {},
        path: "/me",
        signal: AbortSignal.timeout(5000),
        slug: "outlook",
      }),
    ).rejects.toThrow("sign in again");
    expect(microsoft.graph.authorizations).toEqual([]);
  });

  const outlook = {
    auth: { kind: "oauth" },
    service: "outlook",
    test: { path: "/me" },
    type: "api",
    url: "https://graph.microsoft.com/v1.0",
  } satisfies ApiAppManifest;
  const meRequest = (signal: AbortSignal) =>
    performSignedInRequest({
      apps,
      body: undefined,
      manifest: outlook,
      method: "GET",
      params: {},
      path: "/me",
      signal,
      slug: "outlook",
    });

  it("stops waiting on a refresh once the request is canceled", async () => {
    const microsoft = serveMicrosoft();
    microsoft.graph.accepts = "at-none";
    const held = microsoft.hold("rt-held");
    await store.saveTokens("outlook", {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-1",
        refresh_token: "rt-held",
        token_type: "Bearer",
      },
    });

    const canceled = new AbortController();
    const request = meRequest(canceled.signal);
    await held.reached;
    canceled.abort(new Error("canceled"));

    await expect(request).rejects.toThrow("canceled");
    held.release();
  });

  it("keeps a sign-in made while an older one's refresh was out", async () => {
    const microsoft = serveMicrosoft();
    microsoft.graph.accepts = "at-new";
    const held = microsoft.hold("rt-superseded");
    await store.saveTokens("outlook", {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-old",
        refresh_token: "rt-superseded",
        token_type: "Bearer",
      },
    });

    const request = meRequest(AbortSignal.timeout(5000));
    await held.reached;
    const newer = {
      access_token: "at-new",
      refresh_token: "rt-new",
      token_type: "Bearer",
    };
    await store.saveTokens("outlook", {
      origin: "https://graph.microsoft.com",
      value: newer,
    });
    // Microsoft refuses the old refresh token, which the new sign-in spent.
    held.release();

    const { result, token } = await request;
    expect(result._unsafeUnwrap().status).toBe(200);
    expect(token).toBe("at-new");
    expect((await store.getTokens("outlook"))?.value).toEqual(newer);
  });
});
