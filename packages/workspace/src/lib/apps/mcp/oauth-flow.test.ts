import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  AccessDeniedError,
  ServerError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import { disconnectApp } from "../connection";
import { AppSlugSchema } from "../manifest";
import {
  createMemoryAppsConfig,
  createMemoryOAuthStore,
} from "../memory-config";
import { watchSignIn } from "../sign-in-watch";
import { writeApp } from "../store";
import {
  beginMcpOAuth,
  completeMcpOAuth,
  describeSignInFailure,
} from "./oauth-flow";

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
      store: createMemoryOAuthStore(),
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
    vi.restoreAllMocks();
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
    server?.closeAllConnections();
    server?.close();
  });

  const setUp = async (refusal?: number) => {
    const origin = await serveRefusing((started) => {
      server = started;
    }, refusal);
    const store = createMemoryOAuthStore();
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
    return {
      begin: async () => {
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
      },
      store,
    };
  };

  it.each([
    ["works", () => ({ tools: [] })],
    [
      "is refused",
      () => {
        throw new Error("refused");
      },
    ],
  ])(
    "connects nothing, and records no failure, when the app is disconnected as its new sign-in %s",
    async (_, answer) => {
      const { begin } = await setUp();
      const { state } = await begin();
      vi.spyOn(Client.prototype, "connect").mockResolvedValue();
      vi.spyOn(Client.prototype, "listTools").mockImplementation(async () => {
        await disconnectApp(slug);
        return answer();
      });

      const completed = await completeMcpOAuth({ code: "the-code", state });

      expect(completed._unsafeUnwrapErr().reason).toBe("expired");
      expect(await getWorkspaceConfig().apps.connections.list()).toEqual({});
    },
  );

  it("asks for a new sign-in when the app is disconnected as the one it has is tried", async () => {
    const { begin, store } = await setUp();
    const { state } = await begin();
    await completeMcpOAuth({ code: "the-code", state });
    vi.spyOn(Client.prototype, "connect").mockResolvedValue();
    vi.spyOn(Client.prototype, "listTools").mockImplementation(async () => {
      await disconnectApp(slug);
      await store.clearTokens(slug);
      return { tools: [] };
    });

    const { authorizationUrl } = await begin();

    expect(new URL(authorizationUrl).pathname).toBe("/authorize");
    expect(await getWorkspaceConfig().apps.connections.list()).toEqual({});
  });

  it("says the sign-in worked, and asks for a new one on the next try", async () => {
    const { begin } = await setUp();
    const { state } = await begin();
    const isStill = watchSignIn(slug);
    const completed = await completeMcpOAuth({ code: "the-code", state });
    // What a call made before it finds says nothing of the new sign-in.
    expect(isStill()).toBe(false);
    expect(completed._unsafeUnwrapErr().message).toMatchInlineSnapshot(
      `"Signed in, but using the app then failed: HTTP 401: Streamable HTTP error: Server returned 401 after successful authentication"`,
    );

    const again = await begin();
    expect(new URL(again.authorizationUrl).pathname).toBe("/authorize");
  });

  // An account whose plan leaves the server out signs in and is refused.
  it("asks for a new sign-in after one the server forbids", async () => {
    const { begin } = await setUp(403);
    const { state } = await begin();
    const completed = await completeMcpOAuth({ code: "the-code", state });
    expect(completed._unsafeUnwrapErr().message).toContain("HTTP 403");

    const again = await begin();
    expect(new URL(again.authorizationUrl).pathname).toBe("/authorize");
  });

  // A service may drop a client nobody finished a sign-in with, and only its
  // own page says so.
  it("registers again when the last sign-in was never finished", async () => {
    const { begin } = await setUp();
    const clientOf = ({ authorizationUrl }: { authorizationUrl: string }) =>
      new URL(authorizationUrl).searchParams.get("client_id");

    const unfinished = clientOf(await begin());
    const next = clientOf(await begin());

    expect([unfinished, next]).toEqual(["client-1", "client-2"]);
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
