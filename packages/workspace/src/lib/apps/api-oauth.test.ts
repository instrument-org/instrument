import {
  type OAuthClientInformationFull,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { serveRegisteredClient } from "../../test/helpers/serve-registered-client";
import { appsRequest } from "../capabilities/apps";
import { capabilityContexts } from "../capabilities/context";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { performSignedInRequest } from "./api-oauth";
import { resetServedAppCatalog } from "./catalog";
import { createMemoryAppsConfig } from "./memory-config";
import { publisher } from "../../rpc/publisher";
import {
  beginMcpOAuth,
  cancelMcpOAuth,
  completeMcpOAuth,
  pendingAppUpdate,
} from "./mcp/oauth-flow";
import { type McpOAuthStore } from "./mcp/oauth-provider";
import { type OriginBound } from "./origin-bound";
import { setUpFromDirectory } from "./set-up";
import { recordConnection } from "./connection";
import {
  type ApiAppManifest,
  type AppManifest,
  AppSlugSchema,
} from "./manifest";
import { loadApp, readAppGuide, writeApp } from "./store";
import { appUpdate, endedAppUpdate } from "./update-connection";

const MICROSOFT_CLIENT_ID = "eb827d4c-f05a-4857-be47-496124fa5c50";
const LOOPBACK = "http://127.0.0.1:49200/auth/callback/app";
const relayRedirectUrl = (service: string) =>
  `https://api.example/oauth/${service}/callback`;
const relayTokenUrl = (service: string) =>
  `https://api.example/oauth/${service}/token`;

function inMemoryStore(): McpOAuthStore {
  const clientInfo = new Map<string, OriginBound<OAuthClientInformationFull>>();
  const tokens = new Map<string, OriginBound<OAuthTokens>>();
  const verifiers = new Map<string, string>();
  const states = new Map<string, string>();
  return {
    clearClientInformation: (slug) => {
      clientInfo.delete(slug);
      return Promise.resolve();
    },
    clearTokens: (slug) => {
      tokens.delete(slug);
      return Promise.resolve();
    },
    clearTransient: (slug) => {
      verifiers.delete(slug);
      states.delete(slug);
      return Promise.resolve();
    },
    getClientInformation: (slug) => Promise.resolve(clientInfo.get(slug)),
    getCodeVerifier: (slug) => Promise.resolve(verifiers.get(slug)),
    getState: (slug) => Promise.resolve(states.get(slug)),
    getTokens: (slug) => Promise.resolve(tokens.get(slug)),
    saveClientInformation: (slug, info) => {
      clientInfo.set(slug, info);
      return Promise.resolve();
    },
    saveCodeVerifier: (slug, verifier) => {
      verifiers.set(slug, verifier);
      return Promise.resolve();
    },
    saveState: (slug, state) => {
      states.set(slug, state);
      return Promise.resolve();
    },
    saveTokens: (slug, saved) => {
      tokens.set(slug, saved);
      return Promise.resolve();
    },
  };
}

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
  const originalApps = getWorkspaceConfig().apps;
  let store: McpOAuthStore;

  beforeEach(() => {
    // Only admins are served the client for now; the seed carries the rest.
    serveRegisteredClient("outlook", MICROSOFT_CLIENT_ID);
    store = inMemoryStore();
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: {
        ...createMemoryAppsConfig(),
        oauth: {
          redirectUrl: () => LOOPBACK,
          relayRedirectUrl,
          relayTokenUrl,
          store,
        },
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetServedAppCatalog();
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
  });

  it("signs in through the relay, redeems and refreshes at our API, and calls Graph", async () => {
    const microsoft = serveMicrosoft();

    const setUp = await setUpFromDirectory({ slug: "outlook" });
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
    expect(await getWorkspaceConfig().apps.connections.get(slug)).toMatchObject(
      { status: "needs-sign-in" },
    );

    const begun = (
      await beginMcpOAuth({
        redirectUrl: LOOPBACK,
        relayRedirectUrl,
        relayTokenUrl,
        slug,
        store,
      })
    )._unsafeUnwrap();
    if (begun.alreadyConnected) {
      throw new Error("Expected a sign-in to start");
    }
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

    const completed = await completeMcpOAuth({
      code: "the-code",
      state: begun.state,
    });
    expect(completed._unsafeUnwrap()).toEqual({ opensIn: "app", slug });
    expect(await getWorkspaceConfig().apps.connections.get(slug)).toMatchObject(
      { signedInFrom: "app", status: "connected" },
    );
    expect(await store.getCodeVerifier(slug)).toBeUndefined();

    // An hour on, Graph refuses the first access token: the request refreshes
    // once and goes again.
    microsoft.graph.accepts = "at-2";
    const signed = await performSignedInRequest({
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
   * access token both before and after a refresh, and what it threw.
   */
  async function requestRefusedAfterRefresh(role: "chat" | "task") {
    const microsoft = serveMicrosoft();
    microsoft.graph.accepts = "at-none";
    // A refresh token for this role alone, since fetchForMcp shares a
    // successful refresh of one token for a minute.
    microsoft.refreshTokens.set(`rt-refused-${role}`, {
      access_token: `at-refused-${role}`,
      refresh_token: `rt-after-${role}`,
    });
    const slug = AppSlugSchema.parse(`outlook-refused-${role}`);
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
    await recordConnection(slug, {
      connectedAt: 1,
      manifestHash,
      status: "connected",
    });
    await store.saveTokens(slug, {
      origin: "https://graph.microsoft.com",
      value: {
        access_token: "at-1",
        refresh_token: `rt-refused-${role}`,
        token_type: "Bearer",
      },
    });
    const failure = await appsRequest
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
            sessionId: StoreId.newSessionId(),
          },
          "script",
        )(),
      )
      .catch((error: unknown) => error);
    expect(await getWorkspaceConfig().apps.connections.get(slug)).toMatchObject(
      { status: "needs-sign-in" },
    );
    return String(failure);
  }

  it("tells the chat the sign-in is gone when the API refuses a refreshed token", async () => {
    expect(await requestRefusedAfterRefresh("chat")).toMatchInlineSnapshot(`
      "ServiceFailure: GET https://graph.microsoft.com/v1.0/me -> 401 (application/json)
      {"error":{"code":"InvalidAuthenticationToken"}}
      "outlook-refused-chat" has no API connected: its sign-in lapsed.
      Also: https://outlook.office.com in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site outlook-refused-chat signed-in\` or \`signed-out\`.
      To connect its API: connect_app with "outlook-refused-chat", with nothing to set up first; the user signs in."
    `);
  });

  it("hands a sign-in the API refuses after a refresh to the chat from a task", async () => {
    expect(await requestRefusedAfterRefresh("task")).toMatchInlineSnapshot(
      `
      "ServiceFailure: GET https://graph.microsoft.com/v1.0/me -> 401 (application/json)
      {"error":{"code":"InvalidAuthenticationToken"}}
      "outlook-refused-task" has no API connected: its sign-in lapsed.
      Also: https://outlook.office.com in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`instrument app site outlook-refused-task signed-in\` or \`signed-out\`.
      Name "outlook-refused-task" in the needs fence that ends your last message."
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

  it("lapses a sign-in nobody finishes, and tells the chat the web is next", async () => {
    const heard: { name: string; slug: string }[] = [];
    const stop = publisher.subscribe("app.event", (event) => {
      heard.push(event);
    });
    try {
      const setUp = await setUpFromDirectory({ slug: "outlook" });
      if (setUp.kind !== "set-up") {
        throw new Error("Expected Outlook to be set up from the directory");
      }
      // A sign-in that lapses at once, not a fake clock moved past the
      // lapse: a fake clock reaches the workspace's local records copy too,
      // where moving it ends the time limit of a folder operation under way
      // at once, and the folder reads as held up for the tests after.
      const begun = (
        await beginMcpOAuth({
          lapseMs: 0,
          redirectUrl: LOOPBACK,
          relayRedirectUrl,
          relayTokenUrl,
          slug: setUp.slug,
          store,
        })
      )._unsafeUnwrap();
      if (begun.alreadyConnected) {
        throw new Error("Expected a sign-in to start");
      }
      await vi.waitFor(async () => {
        expect(
          await getWorkspaceConfig().apps.connections.get(setUp.slug),
        ).toMatchObject({ ended: "expired" });
      });

      // Nothing went wrong, so nobody is told: the app is back to needing its
      // sign-in, with a word of why.
      expect(heard).toEqual([]);
      expect(
        await getWorkspaceConfig().apps.connections.get(setUp.slug),
      ).toMatchObject({ ended: "expired", status: "needs-sign-in" });
      // The page coming back after the lapse finds nothing waiting.
      expect(
        (
          await completeMcpOAuth({ code: "the-code", state: begun.state })
        )._unsafeUnwrapErr().message,
      ).toMatch(/No pending sign-in/);
    } finally {
      stop();
    }
  });

  describe("updating an app that is on the web", () => {
    const slug = AppSlugSchema.parse("outlook");
    const onTheWeb = {
      account: "mac-user@outlook.com",
      service: "outlook",
      type: "web",
      url: "https://outlook.live.com",
    } satisfies AppManifest;

    beforeEach(async () => {
      await writeApp({
        guide: "Worked in a tab.",
        manifest: onTheWeb,
        name: "Outlook",
        replacesGuide: true,
        slug,
      });
      const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
      await recordConnection(slug, {
        connectedAt: 1,
        manifestHash,
        status: "connected",
      });
    });

    async function begin(lapseMs?: number) {
      const update = appUpdate((await loadApp(slug))._unsafeUnwrap());
      const begun = (
        await beginMcpOAuth({
          lapseMs,
          opensIn: "external",
          redirectUrl: LOOPBACK,
          relayRedirectUrl,
          relayTokenUrl,
          slug,
          store,
          updatesTo: update?.manifest,
        })
      )._unsafeUnwrap();
      if (begun.alreadyConnected) {
        throw new Error("Expected a sign-in to start");
      }
      return begun;
    }

    async function standing() {
      const app = (await loadApp(slug))._unsafeUnwrap();
      const connection = await getWorkspaceConfig().apps.connections.get(slug);
      return {
        connectedOnIt: connection?.manifestHash === app.manifestHash,
        guide: (await readAppGuide(slug))?.trim(),
        manifest: app.manifest,
        signedIn: (await store.getTokens(slug)) !== undefined,
        status: connection?.status,
      };
    }

    const untouched = {
      connectedOnIt: true,
      guide: "Worked in a tab.",
      manifest: onTheWeb,
      signedIn: false,
      status: "connected",
    };

    it("leaves it on the web until the new sign-in has been checked", async () => {
      serveMicrosoft();
      const { state } = await begin();
      expect(await standing()).toEqual(untouched);
      expect(pendingAppUpdate(slug)).toBe("external");

      (await completeMcpOAuth({ code: "the-code", state }))._unsafeUnwrap();

      const { guide, ...updated } = await standing();
      expect(updated).toEqual({
        connectedOnIt: true,
        manifest: {
          account: "mac-user@outlook.com",
          auth: { kind: "oauth" },
          service: "outlook",
          test: { path: "/me" },
          type: "api",
          url: "https://graph.microsoft.com/v1.0",
        },
        signedIn: true,
        status: "connected",
      });
      expect(guide).toContain("https://graph.microsoft.com/v1.0");
      expect(
        await getWorkspaceConfig().apps.connections.get(slug),
      ).toMatchObject({ signedInFrom: "external" });
      expect(pendingAppUpdate(slug)).toBeUndefined();
    });

    it.each([
      ["a code that is refused", { accepts: "at-1", code: "a-wrong-code" }],
      ["a sign-in the API refuses", { accepts: "at-none", code: "the-code" }],
    ])("changes nothing on %s", async (_, { accepts, code }) => {
      const microsoft = serveMicrosoft();
      microsoft.graph.accepts = accepts;
      microsoft.refreshTokens.clear();
      const { state } = await begin();
      expect((await completeMcpOAuth({ code, state })).isErr()).toBe(true);
      expect(await standing()).toEqual(untouched);
    });

    it("changes nothing when it is stopped", async () => {
      const { state } = await begin();
      await cancelMcpOAuth(state);
      expect(await standing()).toEqual(untouched);
      expect(pendingAppUpdate(slug)).toBeUndefined();
    });

    it("changes nothing when nobody finishes it", async () => {
      // Lapsing at once, for the reason the lapse above does.
      await begin(0);
      await vi.waitFor(() => {
        expect(endedAppUpdate(slug)?.ended).toBe("expired");
      });
      expect(await standing()).toEqual(untouched);
    });

    it("leaves an app alone that moved while the sign-in was open", async () => {
      serveMicrosoft();
      const { state } = await begin();
      const moved = {
        auth: { kind: "bearer" },
        service: "outlook",
        test: { path: "/me" },
        type: "api",
        url: "https://mail.example.com",
      } satisfies AppManifest;
      await writeApp({ guide: "", manifest: moved, name: "Outlook", slug });
      const result = await completeMcpOAuth({ code: "the-code", state });
      expect(result._unsafeUnwrapErr().message).toMatch(/left as it is/);
      expect((await standing()).manifest).toEqual(moved);
    });

    it.each([
      ["one put on the web on purpose", { ...onTheWeb, webChosen: true }],
      [
        "a service with no direct sign-in",
        { type: "web", url: "https://intranet.example.com" },
      ],
    ] satisfies [string, AppManifest][])("offers none to %s", (_, manifest) => {
      const at =
        "service" in manifest ? slug : AppSlugSchema.parse("intranet-example");
      expect(appUpdate({ manifest, slug: at })).toBeUndefined();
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
