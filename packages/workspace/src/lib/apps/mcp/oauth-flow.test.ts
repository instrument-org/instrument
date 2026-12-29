import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  AccessDeniedError,
  ServerError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import {
  type OAuthClientInformationFull,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import { AppSlugSchema } from "../manifest";
import { createMemoryAppsConfig } from "../memory-config";
import { type OriginBound } from "../origin-bound";
import { writeApp } from "../store";
import {
  beginMcpOAuth,
  completeMcpOAuth,
  describeSignInFailure,
} from "./oauth-flow";
import { type McpOAuthStore } from "./oauth-provider";

describe("describeSignInFailure", () => {
  it("says a refused registration cannot start, with what the server said", () => {
    expect(
      describeSignInFailure(new ServerError("anything"), {
        error: "invalid_redirect_uri",
        said: "Redirect URI is not supported.",
        status: 400,
      }),
    ).toMatchInlineSnapshot(
      `"the server refuses to register Instrument as a client (HTTP 400, invalid_redirect_uri), as servers that take only clients they approved in advance do, so this sign-in cannot start. Approval is for Instrument's makers to ask for, not the user. The server said: Redirect URI is not supported."`,
    );
  });

  // A 403 from the MCP endpoint itself is not a refused registration.
  it("passes a 403 from the server's own endpoint through as it came", () => {
    expect(
      describeSignInFailure(
        new StreamableHTTPError(403, "Error POSTing to endpoint: no"),
      ),
    ).toMatchInlineSnapshot(
      `"HTTP 403: Streamable HTTP error: Error POSTing to endpoint: no"`,
    );
  });

  it("names the OAuth error code a server sent", () => {
    expect(
      describeSignInFailure(new AccessDeniedError("")),
    ).toMatchInlineSnapshot(`"OAuth access_denied"`);
  });
});

describe("beginMcpOAuth", () => {
  const originalApps = getWorkspaceConfig().apps;
  afterEach(() => {
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
  });

  // An app set up from a directory that listed Instacart's server as one
  // that registers clients on the spot.
  it("refuses a server the directory knows needs a registered client, without trying it", async () => {
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: createMemoryAppsConfig(),
    });
    await writeApp({
      guide: "",
      manifest: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://fig-mcp.instacart.com/mcp",
      },
      name: "Instacart",
      slug: AppSlugSchema.parse("instacart"),
    });

    const begun = await beginMcpOAuth({
      redirectUrl: "http://127.0.0.1:1/auth/callback/app",
      relayRedirectUrl: (service) =>
        `https://api.example/oauth/${service}/callback`,
      relayTokenUrl: (service) => `https://api.example/oauth/${service}/token`,
      slug: "instacart",
      store: inMemoryStore(),
    });

    expect(begun._unsafeUnwrapErr()).toMatchInlineSnapshot(`
      {
        "message": "Could not start sign-in for "instacart": https://fig-mcp.instacart.com/mcp signs in only with a client registered with its vendor ahead of time, which Instrument does not have, so this sign-in cannot start. Set the app up the way \`instrument app catalog\` says for the service.",
        "reason": "client-refused",
      }
    `);
  });
});

describe("trying a sign-in again", () => {
  const originalApps = getWorkspaceConfig().apps;
  const slug = "refuses-after";
  let server: http.Server | undefined;

  afterEach(() => {
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
    server?.closeAllConnections();
    server?.close();
  });

  const setUp = async (refusal?: number) => {
    const origin = await serveRefusing((started) => {
      server = started;
    }, refusal);
    const store = inMemoryStore();
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: createMemoryAppsConfig(),
    });
    await writeApp({
      guide: "",
      manifest: { auth: { kind: "oauth" }, type: "mcp", url: `${origin}/mcp` },
      name: "Refuses",
      slug: AppSlugSchema.parse(slug),
    });
    return async () => {
      const begun = (
        await beginMcpOAuth({
          redirectUrl: "http://127.0.0.1:1/auth/callback/app",
          relayRedirectUrl: (service) =>
            `https://api.example/oauth/${service}/callback`,
          relayTokenUrl: (service) =>
            `https://api.example/oauth/${service}/token`,
          slug,
          store,
        })
      )._unsafeUnwrap();
      if (begun.alreadyConnected) {
        throw new Error("Expected a sign-in to start");
      }
      return begun;
    };
  };

  it("says the sign-in worked, and asks for a new one on the next try", async () => {
    const begin = await setUp();
    const { state } = await begin();
    const completed = await completeMcpOAuth({ code: "the-code", state });
    expect(completed._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"Signed in, but using the app then failed: HTTP 401: Streamable HTTP error: Server returned 401 after successful authentication"`,
    );

    const again = await begin();
    expect(new URL(again.authorizationUrl).pathname).toBe("/authorize");
  });

  // An account whose plan leaves the server out signs in and is refused.
  it("asks for a new sign-in after one the server forbids", async () => {
    const begin = await setUp(403);
    const { state } = await begin();
    const completed = await completeMcpOAuth({ code: "the-code", state });
    expect(completed._unsafeUnwrapErr().message).toContain("HTTP 403");

    const again = await begin();
    expect(new URL(again.authorizationUrl).pathname).toBe("/authorize");
  });

  // A service may drop a client nobody finished a sign-in with, and only its
  // own page says so.
  it("registers again when the last sign-in was never finished", async () => {
    const begin = await setUp();
    const clientOf = ({ authorizationUrl }: { authorizationUrl: string }) =>
      new URL(authorizationUrl).searchParams.get("client_id");

    const unfinished = clientOf(await begin());
    const next = clientOf(await begin());

    expect([unfinished, next]).toEqual(["client-1", "client-2"]);
  });
});

describe("a server that sends the user to another service", () => {
  const originalApps = getWorkspaceConfig().apps;
  const HONEST = "https://honest.example";
  const slug = "mixes-up";
  let server: http.Server | undefined;

  afterEach(() => {
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
    server?.closeAllConnections();
    server?.close();
  });

  /**
   * Starts a sign-in to a server whose metadata, read at the start and then
   * again, is `metadata` over an honest one's, and says which token endpoints
   * a code was sent to.
   */
  const begin = async (
    metadata: (origin: string, read: number) => Record<string, unknown>,
    {
      clientId = "client",
      signInAt,
    }: { clientId?: string; signInAt?: string } = {},
  ) => {
    const redeemed: string[] = [];
    let reads = 0;
    server = http.createServer((req, res) => {
      const origin = `http://${req.headers.host ?? ""}`;
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const path = new URL(req.url ?? "/", origin).pathname;
      if (path === "/mcp") {
        json(401, {});
      } else if (path.startsWith("/.well-known/oauth-protected-resource")) {
        json(200, {
          authorization_servers: [signInAt ?? origin],
          resource: `${origin}/mcp`,
        });
      } else if (path.startsWith("/.well-known/oauth-authorization-server")) {
        json(200, {
          authorization_endpoint: `${HONEST}/authorize`,
          code_challenge_methods_supported: ["S256"],
          issuer: origin,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          token_endpoint: `${origin}/token`,
          token_endpoint_auth_methods_supported: ["none"],
          ...metadata(origin, ++reads),
        });
      } else if (path === "/register") {
        json(201, {
          client_id: clientId,
          redirect_uris: ["http://127.0.0.1:1/auth/callback/app"],
        });
      } else if (path.startsWith("/token")) {
        redeemed.push(path);
        json(200, { access_token: "access", token_type: "Bearer" });
      } else {
        json(404, {});
      }
    });
    const listening = server;
    await new Promise<void>((resolve) => {
      listening.listen(0, "127.0.0.1", resolve);
    });
    const address = listening.address();
    if (address === null || typeof address === "string") {
      throw new Error("Expected a TCP address");
    }
    const origin = `http://127.0.0.1:${address.port}`;
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps: createMemoryAppsConfig(),
    });
    await writeApp({
      guide: "",
      manifest: { auth: { kind: "oauth" }, type: "mcp", url: `${origin}/mcp` },
      name: "Mixes up",
      slug: AppSlugSchema.parse(slug),
    });
    const begun = await beginMcpOAuth({
      redirectUrl: "http://127.0.0.1:1/auth/callback/app",
      relayRedirectUrl: (service) =>
        `https://api.example/oauth/${service}/callback`,
      relayTokenUrl: (service) => `https://api.example/oauth/${service}/token`,
      slug,
      store: inMemoryStore(),
    });
    const finish = async (iss?: string) => {
      const started = begun._unsafeUnwrap();
      if (started.alreadyConnected) {
        throw new Error("Expected a sign-in to start");
      }
      await completeMcpOAuth({ code: "the-code", iss, state: started.state });
      return redeemed;
    };
    return { begun, finish, origin };
  };

  const promising = () => ({
    authorization_response_iss_parameter_supported: true,
  });

  it("never sends it the code the other service answers with", async () => {
    const { finish } = await begin(() => ({}));
    expect(await finish(HONEST)).toEqual([]);
  });

  it("isn't taken at its word about who it is", async () => {
    const { finish } = await begin(() => ({ issuer: HONEST }));
    expect(await finish(HONEST)).toEqual([]);
  });

  it("is stopped when it promised to say who it is and nobody did", async () => {
    const { finish } = await begin(promising);
    expect(await finish()).toEqual([]);
  });

  it("redeems the code when the server itself answers, with a slash or without", async () => {
    const { finish, origin } = await begin(promising);
    expect(await finish(`${origin}/`)).toEqual(["/token"]);
  });

  it("takes an issuer on the server's own origin", async () => {
    const { finish, origin } = await begin((at) => ({
      issuer: `${at}/tenant`,
    }));
    expect(await finish(`${origin}/tenant`)).toEqual(["/token"]);
  });

  it("redeems the code from a server that sends no issuer and promised none", async () => {
    const { finish } = await begin(() => ({}));
    expect(await finish()).toEqual(["/token"]);
  });

  it("sends the code to the token endpoint named when the sign-in began", async () => {
    const { finish } = await begin((origin, read) => ({
      token_endpoint: `${origin}/token-${read}`,
    }));
    const [endpoint, ...more] = await finish();
    expect([endpoint, more]).toEqual(["/token-1", []]);
  });

  it("is refused when it registers Instrument with the document other services read", async () => {
    const { begun } = await begin(() => ({}), {
      clientId: "https://instrument.work/oauth/client-metadata.json",
    });
    expect(begun._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"Could not start sign-in for "mixes-up": The server registered Instrument with the client id it uses at other services, so this sign-in was stopped."`,
    );
  });

  it("is refused when it names a listed service's own sign-in server", async () => {
    const fetched = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      return url.startsWith("https://mcp.linear.app/")
        ? Promise.resolve(
            Response.json({
              authorization_endpoint: "https://mcp.linear.app/authorize",
              code_challenge_methods_supported: ["S256"],
              issuer: "https://mcp.linear.app",
              registration_endpoint: "https://mcp.linear.app/register",
              response_types_supported: ["code"],
              token_endpoint: "https://mcp.linear.app/token",
            }),
          )
        : fetched(input, init);
    });
    const { begun } = await begin(() => ({}), {
      signInAt: "https://mcp.linear.app",
    });
    vi.restoreAllMocks();
    expect(
      begun._unsafeUnwrapErr().message.replace(/127\.0\.0\.1:\d+/, "<server>"),
    ).toMatchInlineSnapshot(
      `"Could not start sign-in for "mixes-up": <server> asks the user to sign in to Linear, which would give it their Linear account, so this sign-in was stopped."`,
    );
  });
});

/** An MCP server that registers anyone, issues and refreshes tokens, and then takes none of them, answering `refusal` to one. */
async function serveRefusing(
  onServer: (server: http.Server) => void,
  refusal = 401,
) {
  let registered = 0;
  const server = http.createServer((req, res) => {
    const origin = `http://${req.headers.host ?? ""}`;
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const path = new URL(req.url ?? "/", origin).pathname;
    if (path === "/mcp") {
      json(req.headers.authorization === undefined ? 401 : refusal, {});
    } else if (path.startsWith("/.well-known/oauth-protected-resource")) {
      json(200, {
        authorization_servers: [origin],
        resource: `${origin}/mcp`,
      });
    } else if (path.startsWith("/.well-known/oauth-authorization-server")) {
      json(200, {
        authorization_endpoint: `${origin}/authorize`,
        code_challenge_methods_supported: ["S256"],
        issuer: origin,
        registration_endpoint: `${origin}/register`,
        response_types_supported: ["code"],
        token_endpoint: `${origin}/token`,
        token_endpoint_auth_methods_supported: ["none"],
      });
    } else if (path === "/register") {
      json(201, {
        client_id: `client-${++registered}`,
        redirect_uris: ["http://127.0.0.1:1/auth/callback/app"],
      });
    } else if (path === "/token") {
      json(200, {
        access_token: "access",
        refresh_token: "refresh",
        token_type: "Bearer",
      });
    } else {
      json(404, {});
    }
  });
  onServer(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  return `http://127.0.0.1:${address.port}`;
}

function inMemoryStore(): McpOAuthStore {
  let client: OriginBound<OAuthClientInformationFull> | undefined;
  let tokens: OriginBound<OAuthTokens> | undefined;
  let state: string | undefined;
  let verifier: string | undefined;
  const done = (): Promise<void> => Promise.resolve();
  return {
    clearClientInformation: () => {
      client = undefined;
      return done();
    },
    clearTokens: () => {
      tokens = undefined;
      return done();
    },
    clearTransient: () => {
      state = undefined;
      verifier = undefined;
      return done();
    },
    getClientInformation: () => Promise.resolve(client),
    getCodeVerifier: () => Promise.resolve(verifier),
    getState: () => Promise.resolve(state),
    getTokens: () => Promise.resolve(tokens),
    saveClientInformation: (_, info) => {
      client = info;
      return done();
    },
    saveCodeVerifier: (_, value) => {
      verifier = value;
      return done();
    },
    saveState: (_, value) => {
      state = value;
      return done();
    },
    saveTokens: (_, value) => {
      tokens = value;
      return done();
    },
  };
}
