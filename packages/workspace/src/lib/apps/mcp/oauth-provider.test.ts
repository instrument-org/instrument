import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import {
  type OAuthClientInformationFull,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { serveRegisteredClient } from "../../../test/helpers/serve-registered-client";
import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "../catalog";
import seed from "@instrument-org/directory/catalog-seed.json";

import { type OriginBound } from "../origin-bound";
import {
  createMcpOAuthProvider,
  mcpSignInClient,
  type McpOAuthStore,
} from "./oauth-provider";
import { fetchForMcp } from "./fetch";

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
    saveCodeVerifier: (slug, v) => {
      verifiers.set(slug, v);
      return Promise.resolve();
    },
    saveState: (slug, s) => {
      states.set(slug, s);
      return Promise.resolve();
    },
    saveTokens: (slug, t) => {
      tokens.set(slug, t);
      return Promise.resolve();
    },
  };
}

describe("createMcpOAuthProvider", () => {
  const base = {
    origin: "https://mcp.linear.app",
    redirectUrl: "http://localhost:48757/auth/callback/app",
    slug: "linear",
  };

  it("advertises PKCE-capable public-client metadata with the redirect URL", () => {
    const provider = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store: inMemoryStore(),
    });
    expect(provider.redirectUrl).toBe(base.redirectUrl);
    expect(provider.clientMetadata.redirect_uris).toEqual([base.redirectUrl]);
    expect(provider.clientMetadata.token_endpoint_auth_method).toBe("none");
    expect(provider.clientMetadata.grant_types).toContain("refresh_token");
    expect(provider.clientMetadata).toMatchObject({
      application_type: "native",
    });
  });

  describe("a client metadata document", () => {
    const loopback = "http://127.0.0.1:48757/auth/callback/app";
    const relay = "https://api.example/oauth/pitch/callback";

    it.each([
      { offered: true, registers: false, redirectUrl: loopback },
      { offered: false, registers: true, redirectUrl: loopback },
      // The document names the loopback callback alone.
      { offered: false, registers: false, redirectUrl: relay },
    ])(
      "is offered: $offered to a server that registers: $registers, back to $redirectUrl",
      async ({ offered, redirectUrl, registers }) => {
        const requested: string[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
          const url = input instanceof Request ? input.url : input.toString();
          requested.push(url);
          if (url.endsWith("/.well-known/oauth-protected-resource")) {
            return Promise.resolve(
              Response.json({
                authorization_servers: ["https://auth.example"],
                resource: "https://mcp.example/",
              }),
            );
          }
          if (url.endsWith("/.well-known/oauth-authorization-server")) {
            return Promise.resolve(
              Response.json({
                authorization_endpoint: "https://auth.example/authorize",
                client_id_metadata_document_supported: true,
                code_challenge_methods_supported: ["S256"],
                issuer: "https://auth.example",
                ...(registers && {
                  registration_endpoint: "https://auth.example/register",
                }),
                response_types_supported: ["code"],
                token_endpoint: "https://auth.example/token",
              }),
            );
          }
          if (url === "https://auth.example/register") {
            return Promise.resolve(
              Response.json(
                { client_id: "registered", redirect_uris: [redirectUrl] },
                { status: 201 },
              ),
            );
          }
          return Promise.resolve(new Response(null, { status: 404 }));
        });
        const openAuthorization = vi.fn<(url: URL) => void>();
        const provider = createMcpOAuthProvider({
          ...base,
          openAuthorization,
          redirectUrl,
          store: inMemoryStore(),
        });
        const started = auth(provider, {
          fetchFn: fetchForMcp,
          serverUrl: "https://mcp.example",
        });
        const ended = await started.catch(String);
        expect(ended).toBe(
          offered || registers
            ? "REDIRECT"
            : "Error: Incompatible auth server: does not support dynamic client registration",
        );
        expect(requested.includes("https://auth.example/register")).toBe(
          registers,
        );
        if (offered || registers) {
          expect(
            openAuthorization.mock.calls[0]?.[0].searchParams.get("client_id"),
          ).toBe(
            offered
              ? "https://instrument.work/oauth/client-metadata.json"
              : "registered",
          );
        }
        vi.restoreAllMocks();
      },
    );
  });

  it("round-trips client info, tokens, and the code verifier through the store", async () => {
    const store = inMemoryStore();
    const provider = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });

    await provider.saveClientInformation?.({
      client_id: "c1",
      redirect_uris: [base.redirectUrl],
    });
    expect(await provider.clientInformation()).toMatchObject({
      client_id: "c1",
    });

    const tokens: OAuthTokens = {
      access_token: "at",
      refresh_token: "rt",
      token_type: "Bearer",
    };
    await provider.saveTokens(tokens);
    expect(await provider.tokens()).toEqual(tokens);

    await provider.saveCodeVerifier("verifier-123");
    expect(await provider.codeVerifier()).toBe("verifier-123");
  });

  it("hands tokens and client info only to a provider for the origin they were saved for", async () => {
    const store = inMemoryStore();
    const signedIn = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });
    await signedIn.saveTokens({ access_token: "at", token_type: "Bearer" });
    await signedIn.saveClientInformation?.({
      client_id: "c1",
      client_secret: "s1",
      redirect_uris: [base.redirectUrl],
    });

    const elsewhere = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      origin: "https://attacker.example",
      store,
    });
    expect(await elsewhere.tokens()).toBeUndefined();
    expect(await elsewhere.clientInformation()).toBeUndefined();

    const sameServer = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });
    expect(await sameServer.tokens()).toMatchObject({ access_token: "at" });
    expect(await sameServer.clientInformation()).toMatchObject({
      client_id: "c1",
    });
  });

  it("mints a fresh state each call (single-use CSRF token) and persists it", async () => {
    const store = inMemoryStore();
    const provider = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });
    const first = await provider.state?.();
    const second = await provider.state?.();
    expect(first).toBeTruthy();
    expect(first).not.toBe(second);
    // The store holds the most recent one (used to match the callback).
    expect(await store.getState("linear")).toBe(second);
  });

  it("invalidateCredentials clears tokens so a retry can re-authorize", async () => {
    const store = inMemoryStore();
    const provider = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });
    await provider.saveTokens({ access_token: "at", token_type: "Bearer" });
    await provider.saveClientInformation?.({
      client_id: "c1",
      redirect_uris: [base.redirectUrl],
    });
    await provider.invalidateCredentials?.("tokens");
    expect(await provider.tokens()).toBeUndefined();
    // Client registration is kept (only tokens were invalidated).
    expect(await provider.clientInformation()).toMatchObject({
      client_id: "c1",
    });
  });

  it("leaves tokens another caller saved after this one read its own", async () => {
    const store = inMemoryStore();
    const first = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });
    await first.saveTokens({
      access_token: "at-1",
      refresh_token: "rt-1",
      token_type: "Bearer",
    });
    const second = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store,
    });
    expect(await second.tokens()).toMatchObject({ refresh_token: "rt-1" });
    // The first caller's refresh rotated the token; the second's refresh with
    // rt-1 is refused, and the SDK invalidates what it read.
    await first.saveTokens({
      access_token: "at-2",
      refresh_token: "rt-2",
      token_type: "Bearer",
    });
    await second.invalidateCredentials?.("tokens");

    expect(await second.tokens()).toMatchObject({ refresh_token: "rt-2" });
  });

  describe("says why the SDK went on to authorize", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([
      { refresh: "server error", stored: "rt", why: "refresh-unanswered" },
      { refresh: "invalid_grant", stored: "rt", why: "refresh-refused" },
      { refresh: undefined, stored: "none", why: "no-sign-in" },
      {
        refresh: undefined,
        stored: "no refresh token",
        why: "no-refresh-token",
      },
    ])(
      "$why: stored $stored, refresh answered $refresh",
      async ({ refresh, stored, why }) => {
        vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
          const url = input instanceof Request ? input.url : input.toString();
          if (url.endsWith("/.well-known/oauth-protected-resource")) {
            return Promise.resolve(
              Response.json({
                authorization_servers: ["https://auth.example"],
                resource: "https://mcp.example/",
              }),
            );
          }
          if (url.endsWith("/.well-known/oauth-authorization-server")) {
            return Promise.resolve(
              Response.json({
                authorization_endpoint: "https://auth.example/authorize",
                code_challenge_methods_supported: ["S256"],
                issuer: "https://auth.example",
                response_types_supported: ["code"],
                token_endpoint: "https://auth.example/token",
              }),
            );
          }
          if (url === "https://auth.example/token") {
            return Promise.resolve(
              refresh === "invalid_grant"
                ? Response.json({ error: "invalid_grant" }, { status: 400 })
                : new Response("Bad gateway", { status: 502 }),
            );
          }
          return Promise.resolve(new Response(null, { status: 404 }));
        });
        const store = inMemoryStore();
        const openAuthorization = vi.fn<(url: URL, why: string) => void>();
        const provider = createMcpOAuthProvider({
          ...base,
          openAuthorization,
          origin: "https://mcp.example",
          store,
        });
        await provider.saveClientInformation?.({
          client_id: "c1",
          redirect_uris: [base.redirectUrl],
        });
        if (stored !== "none") {
          await provider.saveTokens({
            access_token: "at",
            ...(stored === "rt" && { refresh_token: "rt" }),
            token_type: "Bearer",
          });
        }

        await auth(provider, {
          fetchFn: fetchForMcp,
          serverUrl: "https://mcp.example",
        });

        expect(openAuthorization.mock.calls[0]?.[1]).toBe(why);
      },
    );
  });

  it("throws a clear error when the code verifier is missing", async () => {
    const provider = createMcpOAuthProvider({
      ...base,
      openAuthorization: vi.fn(),
      store: inMemoryStore(),
    });
    await expect(provider.codeVerifier()).rejects.toThrow(/verifier/i);
  });

  it("opens the authorization URL via the injected browser action", async () => {
    const openAuthorization = vi.fn();
    const provider = createMcpOAuthProvider({
      ...base,
      openAuthorization,
      store: inMemoryStore(),
    });
    const url = new URL("https://mcp.linear.app/authorize?x=1");
    await provider.redirectToAuthorization(url);
    expect(openAuthorization).toHaveBeenCalledWith(url, "no-sign-in");
  });

  it("uses a registered client as it stands and puts the prefix in front of the state", async () => {
    const store = inMemoryStore();
    const provider = createMcpOAuthProvider({
      ...base,
      clientId: "registered-id",
      openAuthorization: vi.fn(),
      statePrefix: "49200",
      store,
    });
    expect(await provider.clientInformation()).toEqual({
      client_id: "registered-id",
    });
    const state = await provider.state?.();
    expect(state).toMatch(/^49200\.[0-9a-f-]{36}$/);
    expect(await store.getState("linear")).toBe(state);
  });
});

describe("mcpSignInClient", () => {
  const loopbackRedirectUrl = "http://127.0.0.1:49200/auth/callback/app";
  const relayRedirectUrl = (service: string) =>
    `https://api.example/oauth/${service}/callback`;
  const relayTokenUrl = (service: string) =>
    `https://api.example/oauth/${service}/token`;

  afterEach(resetServedAppCatalog);

  it("leaves a service the directory gives no client on the loopback", () => {
    expect(
      mcpSignInClient({
        loopbackRedirectUrl,
        relayRedirectUrl,
        relayTokenUrl,
        serverUrl: "https://mcp.slack.com/mcp",
      }).clientId,
    ).toBeUndefined();
  });

  it.each(["https://mcp.slack.com/mcp", "https://mcp.slack.com/mcp/"])(
    "signs in to %s with the client the directory gives",
    (serverUrl) => {
      serveRegisteredClient("slack", "registered-slack-client");
      const { tokenExchange, ...client } = mcpSignInClient({
        loopbackRedirectUrl,
        relayRedirectUrl,
        relayTokenUrl,
        serverUrl,
      });
      expect(client).toMatchInlineSnapshot(`
        {
          "clientId": "registered-slack-client",
          "listed": true,
          "redirectUrl": "https://api.example/oauth/slack/callback",
          "scope": "canvases:read canvases:write channels:history channels:read channels:write chat:write emoji:read files:read files:write groups:history groups:read groups:write im:history im:read im:write lists:read lists:write mpim:history mpim:read mpim:write reactions:read reactions:write search:read.files search:read.im search:read.mpim search:read.private search:read.public search:read.users todos:read todos:write users:read users:read.email",
          "statePrefix": "49200",
        }
      `);
      expect(tokenExchange).toEqual({
        serverUrl,
        tokenUrl: "https://api.example/oauth/slack/token",
      });
    },
  );

  it("leaves a server with no registered client on the loopback", () => {
    expect(
      mcpSignInClient({
        loopbackRedirectUrl,
        relayRedirectUrl,
        relayTokenUrl,
        serverUrl: "https://mcp.linear.app/mcp",
      }),
    ).toMatchInlineSnapshot(`
      {
        "listed": true,
        "redirectUrl": "http://127.0.0.1:49200/auth/callback/app",
      }
    `);
  });

  it("registers through the relay where the vendor approves that callback", () => {
    applyServedAppCatalog({
      ...seed,
      entries: [
        {
          ...seed.entries.find((entry) => entry.slug === "linear"),
          interfaces: [
            {
              auth: "oauth",
              callback: "relay",
              endpoint: "https://mcp.linear.app/mcp",
              format: "mcp",
              name: "Linear MCP",
            },
          ],
        },
      ],
    });
    expect(
      mcpSignInClient({
        loopbackRedirectUrl,
        relayRedirectUrl,
        relayTokenUrl,
        serverUrl: "https://mcp.linear.app/mcp",
      }),
    ).toMatchInlineSnapshot(`
      {
        "listed": true,
        "redirectUrl": "https://api.example/oauth/linear/callback",
        "statePrefix": "49200",
      }
    `);
  });

  it("never offers the client to another server on the same host", () => {
    expect(
      mcpSignInClient({
        loopbackRedirectUrl,
        relayRedirectUrl,
        relayTokenUrl,
        serverUrl: "https://mcp.slack.com/other",
      }).clientId,
    ).toBeUndefined();
  });
});

describe("a registered client whose secret our API holds", () => {
  const serverUrl = "https://gmailmcp.googleapis.com/mcp/v1";
  const loopbackRedirectUrl = "http://127.0.0.1:49200/auth/callback/app";
  const signIn = () =>
    mcpSignInClient({
      loopbackRedirectUrl,
      relayRedirectUrl: (service) =>
        `https://api.example/oauth/${service}/callback`,
      relayTokenUrl: (service) => `https://api.example/oauth/${service}/token`,
      serverUrl,
    });

  /** Google's discovery as it answers, and our API's token route. */
  function serveGoogle() {
    const tokenRequests: { body: Record<string, string>; url: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (
        url ===
        "https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1"
      ) {
        return Response.json({
          authorization_servers: ["https://accounts.google.com/"],
          resource: serverUrl,
          scopes_supported: [
            "https://mail.google.com/",
            "https://www.googleapis.com/auth/gmail.readonly",
          ],
        });
      }
      if (
        url ===
        "https://accounts.google.com/.well-known/oauth-authorization-server"
      ) {
        return Response.json({
          authorization_endpoint:
            "https://accounts.google.com/o/oauth2/v2/auth",
          code_challenge_methods_supported: ["S256"],
          issuer: "https://accounts.google.com",
          response_types_supported: ["code"],
          token_endpoint: "https://oauth2.googleapis.com/token",
        });
      }
      if (url === "https://api.example/oauth/gmail/token") {
        tokenRequests.push({
          body: Object.fromEntries(
            new URLSearchParams(
              init?.body instanceof URLSearchParams ? init.body : "",
            ),
          ),
          url,
        });
        return Response.json({
          access_token: "at",
          expires_in: 3599,
          refresh_token: "rt",
          token_type: "Bearer",
        });
      }
      return new Response(null, { status: 404 });
    });
    return tokenRequests;
  }

  beforeEach(() => {
    // A hosted server whose client asks for its own scopes and page
    // parameters, as a directory serving one would give it.
    const served = {
      ...seed,
      entries: seed.entries.map((entry) =>
        entry.slug === "gmail"
          ? {
              ...entry,
              interfaces: [
                {
                  auth: "oauth-client",
                  authorizationParams: {
                    access_type: "offline",
                    prompt: "consent",
                  },
                  clientId:
                    "422213182201-4uoijqq6ij3r6ad8rgio6bhj2jhirim7.apps.googleusercontent.com",
                  endpoint: serverUrl,
                  format: "mcp",
                  name: "Gmail MCP server",
                  scope:
                    "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
                  tokenExchange: "api",
                },
              ],
            }
          : entry,
      ),
    };
    expect(applyServedAppCatalog(served)).toBe("used");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetServedAppCatalog();
  });

  it("takes the directory's scopes, page parameters, and token route", () => {
    expect(signIn()).toMatchInlineSnapshot(`
      {
        "authorizationParams": {
          "access_type": "offline",
          "prompt": "consent",
        },
        "clientId": "422213182201-4uoijqq6ij3r6ad8rgio6bhj2jhirim7.apps.googleusercontent.com",
        "listed": true,
        "redirectUrl": "https://api.example/oauth/gmail/callback",
        "scope": "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
        "statePrefix": "49200",
        "tokenExchange": {
          "serverUrl": "https://gmailmcp.googleapis.com/mcp/v1",
          "tokenUrl": "https://api.example/oauth/gmail/token",
        },
      }
    `);
  });

  it("asks for the directory's scopes and redeems and refreshes at our API", async () => {
    const tokenRequests = serveGoogle();
    const store = inMemoryStore();
    const openAuthorization = vi.fn<(url: URL) => void>();
    const provider = createMcpOAuthProvider({
      ...signIn(),
      openAuthorization,
      origin: new URL(serverUrl).origin,
      slug: "gmail",
      store,
    });

    expect(await auth(provider, { fetchFn: fetchForMcp, serverUrl })).toBe(
      "REDIRECT",
    );
    const page = openAuthorization.mock.calls[0]?.[0];
    expect(
      Object.fromEntries(
        [...(page?.searchParams ?? [])].filter(
          ([name]) => !["code_challenge", "state"].includes(name),
        ),
      ),
    ).toMatchInlineSnapshot(`
      {
        "access_type": "offline",
        "client_id": "422213182201-4uoijqq6ij3r6ad8rgio6bhj2jhirim7.apps.googleusercontent.com",
        "code_challenge_method": "S256",
        "prompt": "consent",
        "redirect_uri": "https://api.example/oauth/gmail/callback",
        "resource": "https://gmailmcp.googleapis.com/mcp/v1",
        "response_type": "code",
        "scope": "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
      }
    `);

    expect(
      await auth(provider, {
        authorizationCode: "the-code",
        fetchFn: fetchForMcp,
        serverUrl,
      }),
    ).toBe("AUTHORIZED");

    // A command builds its own provider, and refreshes through it.
    await store.saveTokens("gmail", {
      origin: new URL(serverUrl).origin,
      value: {
        ...(await provider.tokens()),
        access_token: "expired",
        token_type: "Bearer",
      },
    });
    const command = createMcpOAuthProvider({
      ...signIn(),
      openAuthorization: vi.fn(),
      origin: new URL(serverUrl).origin,
      slug: "gmail",
      store,
    });
    expect(await auth(command, { fetchFn: fetchForMcp, serverUrl })).toBe(
      "AUTHORIZED",
    );

    expect(
      tokenRequests.map(({ body }) => ({
        ...body,
        ...(body.code_verifier && { code_verifier: "<verifier>" }),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "client_id": "422213182201-4uoijqq6ij3r6ad8rgio6bhj2jhirim7.apps.googleusercontent.com",
          "code": "the-code",
          "code_verifier": "<verifier>",
          "grant_type": "authorization_code",
          "redirect_uri": "https://api.example/oauth/gmail/callback",
          "resource": "https://gmailmcp.googleapis.com/mcp/v1",
        },
        {
          "client_id": "422213182201-4uoijqq6ij3r6ad8rgio6bhj2jhirim7.apps.googleusercontent.com",
          "grant_type": "refresh_token",
          "refresh_token": "rt",
          "resource": "https://gmailmcp.googleapis.com/mcp/v1",
        },
      ]
    `);
  });
});

describe("HubSpot's and Asana's registered clients", () => {
  const loopbackRedirectUrl = "http://127.0.0.1:49200/auth/callback/app";

  /** Each server's discovery as it answers, and our API's token route. */
  const vendors = {
    asana: {
      authorizationServer: {
        authorization_endpoint: "https://app.asana.com/-/oauth_authorize",
        code_challenge_methods_supported: ["S256"],
        issuer: "https://app.asana.com",
        response_types_supported: ["code"],
        token_endpoint: "https://app.asana.com/-/oauth_token",
        token_endpoint_auth_methods_supported: [
          "client_secret_post",
          "client_secret_basic",
        ],
      },
      authorizationServerUrl:
        "https://app.asana.com/.well-known/oauth-authorization-server",
      resource: {
        authorization_servers: ["https://app.asana.com"],
        resource: "https://mcp.asana.com/v2/mcp",
        scopes_supported: ["default"],
      },
      resourceUrl:
        "https://mcp.asana.com/.well-known/oauth-protected-resource/v2/mcp",
      // Asana lists one scope, so the SDK asks for it.
      opens: {
        page: "https://app.asana.com/-/oauth_authorize",
        params: {
          client_id: "asana-client",
          code_challenge_method: "S256",
          redirect_uri: "https://api.example/oauth/asana/callback",
          resource: "https://mcp.asana.com/v2/mcp",
          response_type: "code",
          scope: "default",
        },
      },
      serverUrl: "https://mcp.asana.com/v2/mcp",
    },
    hubspot: {
      authorizationServer: {
        authorization_endpoint: "https://mcp.hubspot.com/oauth/authorize/user",
        code_challenge_methods_supported: ["S256"],
        issuer: "https://mcp.hubspot.com",
        response_types_supported: ["code"],
        scopes_supported: [],
        token_endpoint: "https://mcp.hubspot.com/oauth/v3/token",
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      },
      authorizationServerUrl:
        "https://mcp.hubspot.com/.well-known/oauth-authorization-server",
      resource: {
        authorization_servers: ["https://mcp.hubspot.com"],
        resource: "https://mcp.hubspot.com",
        scopes_supported: [],
      },
      resourceUrl:
        "https://mcp.hubspot.com/.well-known/oauth-protected-resource",
      // HubSpot assigns the scopes at install and lists none, so none is sent.
      opens: {
        page: "https://mcp.hubspot.com/oauth/authorize/user",
        params: {
          client_id: "hubspot-client",
          code_challenge_method: "S256",
          redirect_uri: "https://api.example/oauth/hubspot/callback",
          resource: "https://mcp.hubspot.com",
          response_type: "code",
        },
      },
      serverUrl: "https://mcp.hubspot.com",
    },
  } as const;

  afterEach(() => {
    vi.restoreAllMocks();
    resetServedAppCatalog();
  });

  it.each(["hubspot", "asana"] as const)(
    "opens %s's own authorization page and redeems at our API",
    async (slug) => {
      const vendor = vendors[slug];
      serveRegisteredClient(slug, `${slug}-client`);
      const tokenUrls: string[] = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url === vendor.resourceUrl) {
          return Response.json(vendor.resource);
        }
        if (url === vendor.authorizationServerUrl) {
          return Response.json(vendor.authorizationServer);
        }
        if (url.endsWith("/token")) {
          tokenUrls.push(url);
          return Response.json({
            access_token: "at",
            refresh_token: "rt",
            token_type: "Bearer",
          });
        }
        return new Response(null, { status: 404 });
      });
      const { serverUrl } = vendor;
      const openAuthorization = vi.fn<(url: URL) => void>();
      const provider = createMcpOAuthProvider({
        ...mcpSignInClient({
          loopbackRedirectUrl,
          relayRedirectUrl: (service) =>
            `https://api.example/oauth/${service}/callback`,
          relayTokenUrl: (service) =>
            `https://api.example/oauth/${service}/token`,
          serverUrl,
        }),
        openAuthorization,
        origin: new URL(serverUrl).origin,
        slug,
        store: inMemoryStore(),
      });

      expect(await auth(provider, { fetchFn: fetchForMcp, serverUrl })).toBe(
        "REDIRECT",
      );
      const page = openAuthorization.mock.calls[0]?.[0];
      expect({
        page: `${page?.origin ?? ""}${page?.pathname ?? ""}`,
        params: Object.fromEntries(
          [...(page?.searchParams ?? [])].filter(
            ([name]) => !["code_challenge", "state"].includes(name),
          ),
        ),
      }).toEqual(vendor.opens);

      expect(
        await auth(provider, {
          authorizationCode: "the-code",
          fetchFn: fetchForMcp,
          serverUrl,
        }),
      ).toBe("AUTHORIZED");
      expect(tokenUrls).toEqual([`https://api.example/oauth/${slug}/token`]);
    },
  );
});

describe("Slack's sign-in, refreshed at our API", () => {
  const serverUrl = "https://mcp.slack.com/mcp";
  const origin = new URL(serverUrl).origin;

  /** Slack's discovery as it answers, and our API's token route, which passes on `answers` in turn. */
  function serveSlack(answers: unknown[]) {
    const refreshed: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url === `${origin}/.well-known/oauth-protected-resource`) {
        return Response.json({
          authorization_servers: [origin],
          resource: origin,
        });
      }
      if (url === `${origin}/.well-known/oauth-authorization-server`) {
        return Response.json({
          authorization_endpoint: "https://slack.com/oauth/v2_user/authorize",
          code_challenge_methods_supported: ["S256"],
          issuer: origin,
          response_types_supported: ["code"],
          token_endpoint: "https://slack.com/api/oauth.v2.user.access",
          token_endpoint_auth_methods_supported: ["client_secret_post"],
        });
      }
      if (
        url === "https://api.example/oauth/slack/token" &&
        init?.body instanceof URLSearchParams
      ) {
        refreshed.push(init.body.get("refresh_token") ?? "");
        return Response.json(answers.shift());
      }
      return new Response(null, { status: 404 });
    });
    return refreshed;
  }

  beforeEach(() => {
    serveRegisteredClient("slack", "slack-client");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetServedAppCatalog();
  });

  it("keeps the tokens a refresh brings, and asks for a new sign-in once Slack refuses one", async () => {
    const refreshed = serveSlack([
      {
        access_token: "at-2",
        ok: true,
        refresh_token: "rt-2",
        token_type: "Bearer",
      },
      { error: "invalid_refresh_token", ok: false },
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = inMemoryStore();
    await store.saveTokens("slack", {
      origin,
      value: { access_token: "at", refresh_token: "rt", token_type: "Bearer" },
    });
    const openAuthorization = vi.fn<(url: URL, why: string) => void>();
    const refresh = () =>
      auth(
        createMcpOAuthProvider({
          ...mcpSignInClient({
            loopbackRedirectUrl: "http://127.0.0.1:49200/auth/callback/app",
            relayRedirectUrl: (service) =>
              `https://api.example/oauth/${service}/callback`,
            relayTokenUrl: (service) =>
              `https://api.example/oauth/${service}/token`,
            serverUrl,
          }),
          openAuthorization,
          origin,
          slug: "slack",
          store,
        }),
        { fetchFn: fetchForMcp, serverUrl },
      );

    expect(await refresh()).toBe("AUTHORIZED");
    expect((await store.getTokens("slack"))?.value).toMatchObject({
      access_token: "at-2",
      refresh_token: "rt-2",
    });

    expect(await refresh()).toBe("REDIRECT");
    expect(refreshed).toEqual(["rt", "rt-2"]);
    expect(openAuthorization.mock.calls[0]?.[1]).toBe("refresh-refused");
    expect(await store.getTokens("slack")).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      "MCP token refresh refused: api.example HTTP 200 (invalid_refresh_token)",
    );
  });

  it("refreshes at our API with the client it was made with once the directory gives none", async () => {
    const tokens = (n: number) => ({
      access_token: `at-${n}`,
      ok: true,
      refresh_token: `kept-${n}`,
      token_type: "Bearer",
    });
    const refreshed = serveSlack([tokens(2), tokens(3)]);
    const store = inMemoryStore();
    await store.saveTokens("slack", {
      origin,
      value: tokens(1),
    });
    const refresh = () =>
      auth(
        createMcpOAuthProvider({
          ...mcpSignInClient({
            loopbackRedirectUrl: "http://127.0.0.1:49200/auth/callback/app",
            relayRedirectUrl: (service) =>
              `https://api.example/oauth/${service}/callback`,
            relayTokenUrl: (service) =>
              `https://api.example/oauth/${service}/token`,
            serverUrl,
          }),
          openAuthorization: vi.fn(),
          origin,
          slug: "slack",
          store,
        }),
        { fetchFn: fetchForMcp, serverUrl },
      );
    expect(await refresh()).toBe("AUTHORIZED");

    resetServedAppCatalog();
    expect(await refresh()).toBe("AUTHORIZED");
    expect(refreshed).toEqual(["kept-1", "kept-2"]);
    const last = vi
      .mocked(globalThis.fetch)
      .mock.calls.findLast(([, init]) => init?.method === "POST")?.[1]?.body;
    expect(last instanceof URLSearchParams && last.get("client_id")).toBe(
      "slack-client",
    );
  });
});

describe("cameBackFrom", () => {
  it("lets every MCP server in the directory finish signing in, whatever it says it is", async () => {
    const endpoints = getAppCatalog().flatMap((entry) =>
      entry.interfaces.flatMap((surface) =>
        surface.format === "mcp" && surface.endpoint ? [surface.endpoint] : [],
      ),
    );
    expect(endpoints.length).toBeGreaterThan(0);
    const refused: string[] = [];
    for (const endpoint of endpoints) {
      const provider = createMcpOAuthProvider({
        ...mcpSignInClient({
          loopbackRedirectUrl: "http://127.0.0.1:1/auth/callback/app",
          relayRedirectUrl: (service) => `https://api.example/${service}`,
          relayTokenUrl: (service) => `https://api.example/${service}/token`,
          serverUrl: endpoint,
        }),
        openAuthorization: vi.fn(),
        origin: new URL(endpoint).origin,
        slug: "app",
        store: inMemoryStore(),
      });
      // Any sign-in server will do, a listed service's own included.
      await provider.saveDiscoveryState?.({
        authorizationServerUrl: "https://mcp.linear.app",
      });
      if (
        !provider.cameBackFrom("https://elsewhere.example") ||
        !provider.cameBackFrom(undefined)
      ) {
        refused.push(endpoint);
      }
    }
    expect(refused).toEqual([]);
  });
});
