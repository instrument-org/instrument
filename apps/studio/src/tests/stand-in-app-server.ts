import { createServer } from "node:http";

/** Where a sign-in to the stand-in app is, by what the app's server is asked. */
export type SignInAsk = "register" | "token" | "tools";

/**
 * A stand-in app on this computer that Instrument signs in to with OAuth: an
 * MCP server that registers any client, gives tokens for any code and then
 * lists one tool to whoever has them. `hold` has the next ask of a kind wait
 * for its answer until the returned release, and `reached` settles once that
 * ask is there.
 */
export async function startStandInApp() {
  const holds = new Map<
    SignInAsk,
    { reach: () => void; released: Promise<void> }
  >();
  const held = async (ask: SignInAsk) => {
    const hold = holds.get(ask);
    holds.delete(ask);
    hold?.reach();
    await hold?.released;
  };
  const server = createServer((request, response) => {
    void (async () => {
      const origin = `http://${request.headers.host ?? ""}`;
      const { pathname } = new URL(request.url ?? "/", origin);
      let body = "";
      for await (const chunk of request) {
        body += String(chunk);
      }
      const answer = (status: number, json?: object) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(json && JSON.stringify(json));
      };
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) {
        answer(200, {
          authorization_servers: [origin],
          resource: `${origin}/mcp`,
        });
      } else if (pathname.startsWith("/.well-known/oauth-authorization")) {
        answer(200, {
          authorization_endpoint: `${origin}/authorize`,
          code_challenge_methods_supported: ["S256"],
          issuer: origin,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          token_endpoint: `${origin}/token`,
          token_endpoint_auth_methods_supported: ["none"],
        });
      } else if (pathname === "/register") {
        await held("register");
        answer(201, {
          client_id: "client",
          redirect_uris: ["http://127.0.0.1:1/auth/callback/app"],
        });
      } else if (pathname === "/token") {
        await held("token");
        answer(200, {
          access_token: "access",
          refresh_token: "refresh",
          token_type: "Bearer",
        });
      } else if (pathname !== "/mcp") {
        answer(404, {});
      } else if (request.headers.authorization === undefined) {
        answer(401, {});
      } else if (request.method !== "POST") {
        answer(405, {});
      } else {
        const { id, method, params } = JSON.parse(body) as {
          id?: number;
          method: string;
          params?: { protocolVersion?: string };
        };
        if (method === "tools/list") {
          await held("tools");
        }
        if (id === undefined) {
          answer(202);
          return;
        }
        answer(200, {
          id,
          jsonrpc: "2.0",
          result:
            method === "initialize"
              ? {
                  capabilities: { tools: {} },
                  protocolVersion: params?.protocolVersion,
                  serverInfo: { name: "Garden", version: "1.0.0" },
                }
              : { tools: [{ inputSchema: { type: "object" }, name: "beds" }] },
        });
      }
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  return {
    close: () => {
      server.closeAllConnections();
      server.close();
    },
    hold: (ask: SignInAsk) => {
      let reach: () => void = () => undefined;
      let release: () => void = () => undefined;
      const reached = new Promise<void>((resolve) => {
        reach = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      holds.set(ask, { reach, released });
      return { reached, release };
    },
    origin: `http://127.0.0.1:${String(address.port)}`,
  };
}
