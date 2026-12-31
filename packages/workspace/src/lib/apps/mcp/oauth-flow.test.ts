import { type WorkspaceAppsConfig } from "../../../types";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  AccessDeniedError,
  ServerError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { disconnectApp } from "../connection";
import { AppSlugSchema } from "../manifest";
import { createMemoryAppsConfig } from "../memory-config";
import { settleConnection } from "../settle-connection";
import { watchSignIn } from "../sign-in-watch";
import { writeApp } from "../store";
import {
  describeSignInFailure,
  signInRefusalOf,
  startSignIn,
  stopSignIn,
} from "./oauth-flow";
import { publisher } from "../../../rpc/publisher";
import {
  memoryOAuth,
  memorySignInPages,
  shownOrigin,
  startedSignIn,
} from "../../../test/helpers/memory-sign-in-pages";
import { KeyFileError } from "../../model-access/key-store";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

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

describe("startSignIn", () => {
  afterEach(() => {
    apps = createMemoryAppsConfig();
  });

  // An app set up from a directory that listed Instacart's server as one
  // that registers clients on the spot.
  it("refuses a server the directory knows needs a registered client, without trying it", async () => {
    apps = { ...createMemoryAppsConfig(), oauth: memoryOAuth() };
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

    const started = await startSignIn({
      apps,
      opensIn: "app",
      origin: "https://fig-mcp.instacart.com",
      slug: "instacart",
    });

    expect(started._unsafeUnwrapErr()).toMatchInlineSnapshot(`
      {
        "message": "Could not start sign-in for "instacart": https://fig-mcp.instacart.com/mcp signs in only with a client registered with its vendor ahead of time, which Instrument does not have, so this sign-in cannot start. Set the app up the way \`instrument app catalog\` says for the service.",
        "reason": "client-refused",
      }
    `);
    expect(await apps.connections.get("instacart")).toMatchObject({
      ended: "refused",
      status: "failed",
    });
  });
});

describe("a sign-in to an MCP server", () => {
  const slug = "refuses-after";
  let server: http.Server | undefined;

  afterEach(() => {
    vi.restoreAllMocks();
    apps = createMemoryAppsConfig();
    server?.closeAllConnections();
    server?.close();
  });

  const setUp = async (serving: Parameters<typeof serveRefusing>[1] = {}) => {
    const origin = await serveRefusing((started) => {
      server = started;
    }, serving);
    const browser = memorySignInPages();
    const oauth = memoryOAuth(browser.pages);
    const memory = createMemoryAppsConfig();
    apps = { ...memory, oauth };
    const setUpApp = (name: string) =>
      writeApp({
        guide: "",
        manifest: {
          auth: { kind: "oauth" },
          type: "mcp",
          url: `${origin}/mcp`,
        },
        name: "Refuses",
        slug: AppSlugSchema.parse(name),
      });
    await setUpApp(slug);
    return {
      apps: {
        ...apps,
        // As the host's own does: what is kept of the sign-in goes too.
        forget: async (name: string) => {
          await memory.forget(name);
          await oauth.store.clearTokens(name);
        },
      },
      browser,
      setUpApp,
      store: oauth.store,
    };
  };
  /** As `setUp`, the server taking the sign-ins and the token requests that `hold` is told of waiting for it. */
  const setUpHeld = async () => {
    const waiting = new Map<string, () => void>();
    const arrived = new Map<string, () => void>();
    const signIns = await setUp({
      beforeToken: (code) =>
        new Promise((resolve) => {
          waiting.set(code, resolve);
          arrived.get(code)?.();
        }),
    });
    apps = signIns.apps;
    const saveTokens = vi.spyOn(signIns.store, "saveTokens");
    return {
      ...signIns,
      /** Settles once the store was asked to save tokens `times` times, each kept or not. */
      tokensOffered: async (times: number) => {
        await vi.waitFor(() => {
          expect(saveTokens).toHaveBeenCalledTimes(times);
        });
        await Promise.all(saveTokens.mock.results.map(({ value }) => value));
      },
      /** The browser comes back with `code`: settles once the server has been asked for its tokens, with the page to come and what lets the server answer. */
      redeem: async (state: string, code: string) => {
        const asked = new Promise<void>((resolve) => {
          arrived.set(code, resolve);
        });
        const page = signIns.browser.comeBack({ code, state });
        await asked;
        return { answer: () => waiting.get(code)?.(), page };
      },
    };
  };
  /** Has the server take every sign-in from here on. */
  const takeSignIns = () => {
    vi.spyOn(Client.prototype, "connect").mockResolvedValue();
    vi.spyOn(Client.prototype, "listTools").mockResolvedValue({ tools: [] });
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
      const { browser } = await setUp();
      const { state } = await startedSignIn({ apps, slug });
      vi.spyOn(Client.prototype, "connect").mockResolvedValue();
      vi.spyOn(Client.prototype, "listTools").mockImplementation(async () => {
        await disconnectApp(apps, slug);
        return answer();
      });

      expect(await browser.comeBack({ code: "the-code", state })).toEqual({
        kind: "expired",
      });
      expect(await apps.connections.list()).toEqual({});
    },
  );

  it("connects nothing when the app is disconnected as the sign-in it has is tried", async () => {
    const { browser, store } = await setUp();
    const { state } = await startedSignIn({ apps, slug });
    await browser.comeBack({ code: "the-code", state });
    vi.spyOn(Client.prototype, "connect").mockResolvedValue();
    vi.spyOn(Client.prototype, "listTools").mockImplementation(async () => {
      await disconnectApp(apps, slug);
      await store.clearTokens(slug);
      return { tools: [] };
    });

    const again = await startSignIn({
      apps,
      opensIn: "app",
      origin: await shownOrigin(slug),
      slug,
    });

    expect(again._unsafeUnwrap()).toEqual({ kind: "ended" });
    expect(await apps.connections.list()).toEqual({});
  });

  it("says the sign-in worked, and asks for a new one on the next try", async () => {
    const { browser } = await setUp();
    const { state } = await startedSignIn({ apps, slug });
    const isStill = watchSignIn(slug);
    const page = await browser.comeBack({ code: "the-code", state });
    // What a call made before it finds says nothing of the new sign-in.
    expect(isStill()).toBe(false);
    expect(page.kind === "failed" && page.error).toMatchInlineSnapshot(
      `"Signed in, but using the app then failed: HTTP 401: Streamable HTTP error: Server returned 401 after successful authentication"`,
    );

    const again = await startedSignIn({ apps, slug });
    expect(new URL(again.authorizationUrl).pathname).toBe("/authorize");
  });

  // An account whose plan leaves the server out signs in and is refused.
  it("asks for a new sign-in after one the server forbids", async () => {
    const { browser } = await setUp({ refusal: 403 });
    const { state } = await startedSignIn({ apps, slug });
    const page = await browser.comeBack({ code: "the-code", state });
    expect(page.kind === "failed" && page.error).toContain("HTTP 403");

    const again = await startedSignIn({ apps, slug });
    expect(new URL(again.authorizationUrl).pathname).toBe("/authorize");
  });

  it("keeps a second sign-in's tokens where the first is still trying the ones it had when they are refused", async () => {
    const { browser, store } = await setUp({ refusal: 403 });
    const { state } = await startedSignIn({ apps, slug });
    await browser.comeBack({ code: "old", state });
    const refused = new StreamableHTTPError(403, "no");
    // The server is slow to refuse the first, and the second is done by then.
    vi.spyOn(Client.prototype, "connect").mockImplementationOnce(async () => {
      const second = await startedSignIn({ apps, slug });
      takeSignIns();
      expect(
        await browser.comeBack({ code: "second", state: second.state }),
      ).toMatchObject({ kind: "connected" });
      throw refused;
    });

    const first = await startSignIn({
      apps,
      opensIn: "app",
      origin: await shownOrigin(slug),
      slug,
    });

    expect(first._unsafeUnwrap()).toEqual({ kind: "ended" });
    expect((await store.getTokens(slug))?.value.access_token).toBe(
      "access-second",
    );
  });

  // A service may drop a client nobody finished a sign-in with, and only its
  // own page says so.
  it("registers again when the last sign-in was never finished", async () => {
    await setUp();
    const clientOf = ({ authorizationUrl }: { authorizationUrl: string }) =>
      new URL(authorizationUrl).searchParams.get("client_id");

    const unfinished = clientOf(await startedSignIn({ apps, slug }));
    const next = clientOf(await startedSignIn({ apps, slug }));

    expect([unfinished, next]).toEqual(["client-1", "client-2"]);
  });

  it("keeps no tokens where the app is disconnected while its code is being exchanged", async () => {
    const { redeem, store, tokensOffered } = await setUpHeld();
    const { state } = await startedSignIn({ apps, slug });
    takeSignIns();
    const { answer, page } = await redeem(state, "the-code");

    await disconnectApp(apps, slug);
    answer();

    expect(await page).toEqual({ kind: "expired" });
    await tokensOffered(1);
    expect(await store.getTokens(slug)).toBeUndefined();
    expect(await apps.connections.list()).toEqual({});
  });

  it("keeps a second sign-in's tokens where it starts while the first one's code is being exchanged", async () => {
    const { redeem, store, tokensOffered } = await setUpHeld();
    const first = await startedSignIn({ apps, slug });
    const exchange = await redeem(first.state, "first");
    const second = await startedSignIn({ apps, slug });
    takeSignIns();
    const again = await redeem(second.state, "second");
    again.answer();
    expect(await again.page).toMatchObject({ kind: "connected" });

    exchange.answer();

    expect(await exchange.page).toEqual({ kind: "expired" });
    await tokensOffered(2);
    expect((await store.getTokens(slug))?.value.access_token).toBe(
      "access-second",
    );
    expect(await apps.connections.get(slug)).toMatchObject({
      status: "connected",
    });
  });

  it("finishes sign-ins to two apps at once", async () => {
    const { redeem, setUpApp, store } = await setUpHeld();
    await setUpApp("other");
    const one = await startedSignIn({ apps, slug });
    const other = await startedSignIn({ apps, slug: "other" });
    takeSignIns();
    const both = [
      await redeem(other.state, "other-code"),
      await redeem(one.state, "one-code"),
    ];
    for (const { answer } of both) {
      answer();
    }

    expect(await Promise.all(both.map(({ page }) => page))).toEqual([
      expect.objectContaining({ kind: "connected" }),
      expect.objectContaining({ kind: "connected" }),
    ]);
    expect((await store.getTokens("other"))?.value.access_token).toBe(
      "access-other-code",
    );
    expect((await store.getTokens(slug))?.value.access_token).toBe(
      "access-one-code",
    );
  });

  it.each([
    ["disconnected", disconnectApp, undefined],
    [
      "turned down",
      (config: WorkspaceAppsConfig, app: string) =>
        settleConnection(config, app, { status: "declined" }),
      "declined",
    ],
  ])(
    "never lapses into needing a sign-in once the app is %s",
    async (_how, end, status) => {
      const { apps: lasting, setUpApp } = await setUp();
      apps = lasting;
      await setUpApp("other");
      await startedSignIn({ apps, lapseMs: 50, slug });
      await end(apps, slug);

      // One started after it, which lapses after it would have.
      await startedSignIn({ apps, lapseMs: 50, slug: "other" });
      await vi.waitFor(async () => {
        expect(await apps.connections.get("other")).toMatchObject({
          ended: "expired",
        });
      });

      expect((await apps.connections.get(slug))?.status).toBe(status);
    },
  );

  it("opens no page, and records nothing, where the sign-in couldn't be saved", async () => {
    const { browser, store } = await setUp();
    const noKeyring = new KeyFileError("no keyring");
    vi.spyOn(store, "requireSavable").mockRejectedValue(noKeyring);
    vi.spyOn(store, "saveClientInformation").mockRejectedValue(noKeyring);

    await expect(
      startSignIn({
        apps,
        opensIn: "app",
        origin: await shownOrigin(slug),
        slug,
      }),
    ).rejects.toThrow("no keyring");

    expect(browser.expected).toEqual([]);
    expect(await stopSignIn(apps, slug)).toBe(false);
    expect(await apps.connections.list()).toEqual({});
  });

  it("starts only for the address the person was shown", async () => {
    const { browser } = await setUp();

    const started = await startSignIn({
      apps,
      opensIn: "app",
      origin: "https://mcp.example.com",
      slug,
    });

    expect(started._unsafeUnwrapErr().message).toContain(
      "instead of https://mcp.example.com",
    );
    expect(browser.expected).toEqual([]);
  });

  it("says a sign-in stopped before its page was ready has ended", async () => {
    const { browser, store } = await setUp();
    const clear = store.clearClientInformation;
    vi.spyOn(store, "clearClientInformation").mockImplementation(
      async (...args) => {
        await stopSignIn(apps, slug);
        await clear(...args);
      },
    );

    const started = await startSignIn({
      apps,
      opensIn: "app",
      origin: await shownOrigin(slug),
      slug,
    });

    expect(started._unsafeUnwrap()).toEqual({ kind: "ended" });
    expect(browser.expected).toEqual([]);
  });

  it("settles each way the browser can come back without a code", async () => {
    const { browser } = await setUp();
    const heard: unknown[] = [];
    const stop = publisher.subscribe("app.event", ({ detail, event }) =>
      heard.push({ detail, event }),
    );
    const settled: Record<string, unknown> = {};
    try {
      for (const [name, returned] of [
        ["a denial", { error: "access_denied" }],
        [
          "a vendor's refusal",
          {
            error: "access_denied",
            error_description:
              "AADSTS65001: The user or administrator has not consented to use the application",
          },
        ],
        ["an outage", { error: "temporarily_unavailable" }],
        ["neither a code nor an error", {}],
      ] as const) {
        heard.length = 0;
        const { state } = await startedSignIn({ apps, slug });
        const page = await browser.comeBack({ ...returned, state });
        const { updatedAt: _, ...connection } =
          (await apps.connections.get(slug)) ?? {};
        settled[name] = { connection, heard: [...heard], page };
        // The browser coming back to it again finds nothing waiting.
        expect(await browser.comeBack({ ...returned, state })).toEqual({
          kind: "expired",
        });
      }
    } finally {
      stop();
    }
    expect(settled).toMatchInlineSnapshot(`
      {
        "a denial": {
          "connection": {
            "ended": undefined,
            "error": undefined,
            "keyRefused": undefined,
            "manifestHash": undefined,
            "seenSignedIn": undefined,
            "signInCookieSites": undefined,
            "status": "declined",
          },
          "heard": [
            {
              "detail": undefined,
              "event": "declined",
            },
          ],
          "page": {
            "kind": "declined",
            "service": {
              "name": "Refuses",
            },
          },
        },
        "a vendor's refusal": {
          "connection": {
            "ended": "refused",
            "error": "access_denied: AADSTS65001: The user or administrator has not consented to use the application",
            "keyRefused": undefined,
            "manifestHash": undefined,
            "seenSignedIn": undefined,
            "signInCookieSites": undefined,
            "status": "failed",
          },
          "heard": [
            {
              "detail": "access_denied: AADSTS65001: The user or administrator has not consented to use the application",
              "event": "failed",
            },
          ],
          "page": {
            "kind": "refused",
            "service": {
              "name": "Refuses",
            },
          },
        },
        "an outage": {
          "connection": {
            "ended": undefined,
            "error": "temporarily_unavailable",
            "keyRefused": undefined,
            "manifestHash": undefined,
            "seenSignedIn": undefined,
            "signInCookieSites": undefined,
            "status": "failed",
          },
          "heard": [
            {
              "detail": "temporarily_unavailable",
              "event": "failed",
            },
          ],
          "page": {
            "error": "temporarily_unavailable",
            "kind": "failed",
            "service": {
              "name": "Refuses",
            },
          },
        },
        "neither a code nor an error": {
          "connection": {
            "ended": undefined,
            "error": "The service sent the sign-in back without finishing it.",
            "keyRefused": undefined,
            "manifestHash": undefined,
            "seenSignedIn": undefined,
            "signInCookieSites": undefined,
            "status": "failed",
          },
          "heard": [
            {
              "detail": "The service sent the sign-in back without finishing it.",
              "event": "failed",
            },
          ],
          "page": {
            "error": "The service sent the sign-in back without finishing it.",
            "kind": "failed",
            "service": {
              "name": "Refuses",
            },
          },
        },
      }
    `);
  });
});

describe("signInRefusalOf", () => {
  it.each([
    ["access_denied", undefined, "declined"],
    ["access_denied", "The user denied access", "declined"],
    [
      "access_denied",
      "AADSTS65004: User declined to consent to access the app.",
      "declined",
    ],
    [
      "access_denied",
      "The resource owner or authorization server denied the request.",
      "declined",
    ],
    [
      "access_denied",
      "AADSTS65001: The user or administrator has not consented to use the application.",
      "refused",
    ],
    [
      "access_denied",
      "AADSTS90094: Admin approval required for this app.",
      "refused",
    ],
    ["access_denied", "Blocked by your organization's policy.", "refused"],
    ["unauthorized_client", undefined, "refused"],
    ["invalid_client", "Client authentication failed", "refused"],
    ["consent_required", undefined, "refused"],
    ["server_error", undefined, "failed"],
    ["temporarily_unavailable", "Down for maintenance", "failed"],
  ] as const)("%s (%s) is %s", (error, description, expected) => {
    expect(signInRefusalOf({ description, error })).toBe(expected);
  });
});

describe("a server that sends the user to another service", () => {
  const HONEST = "https://honest.example";
  const slug = "mixes-up";
  let server: http.Server | undefined;

  afterEach(() => {
    apps = createMemoryAppsConfig();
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
    { signInAt }: { signInAt?: string } = {},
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
          client_id: "client",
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
    const browser = memorySignInPages();
    apps = { ...createMemoryAppsConfig(), oauth: memoryOAuth(browser.pages) };
    await writeApp({
      guide: "",
      manifest: { auth: { kind: "oauth" }, type: "mcp", url: `${origin}/mcp` },
      name: "Mixes up",
      slug: AppSlugSchema.parse(slug),
    });
    /** Signs in, the browser coming back with `iss`: where the code went, and the page the user lands on. */
    const finish = async (iss?: string) => {
      const { state } = await startedSignIn({ apps, slug });
      const page = await browser.comeBack({
        code: "the-code",
        state,
        ...(iss !== undefined && { iss }),
      });
      return { page, redeemed };
    };
    return { finish, origin };
  };

  const promising = () => ({
    authorization_response_iss_parameter_supported: true,
  });

  it("never sends it the code the other service answers with", async () => {
    const { finish } = await begin(() => ({}));
    const { page, redeemed } = await finish(HONEST);
    expect(redeemed).toEqual([]);
    expect(
      page.kind === "failed" &&
        page.error.replace(/127\.0\.0\.1:\d+/, "<server>"),
    ).toMatchInlineSnapshot(
      `"The sign-in for <server> came back from another service, so Instrument stopped it. That server may be trying to get into an account the user has somewhere else."`,
    );
    expect(await apps.connections.get(slug)).toMatchObject({
      status: "failed",
    });
  });

  it("isn't taken at its word about who it is", async () => {
    const { finish } = await begin(() => ({ issuer: HONEST }));
    expect((await finish(HONEST)).redeemed).toEqual([]);
  });

  it("redeems the code when the server promised to say who it is and didn't", async () => {
    const { finish } = await begin(promising);
    expect((await finish()).redeemed).toEqual(["/token"]);
  });

  it("redeems the code when the server itself answers, with a slash or without", async () => {
    const { finish, origin } = await begin(promising);
    expect((await finish(`${origin}/`)).redeemed).toEqual(["/token"]);
  });

  it("takes an issuer on the server's own origin", async () => {
    const { finish, origin } = await begin((at) => ({
      issuer: `${at}/tenant`,
    }));
    expect((await finish(`${origin}/tenant`)).redeemed).toEqual(["/token"]);
  });

  it("redeems the code from a server that sends no issuer and promised none", async () => {
    const { finish } = await begin(() => ({}));
    expect((await finish()).redeemed).toEqual(["/token"]);
  });

  it("sends the code to the token endpoint named when the sign-in began", async () => {
    const { finish } = await begin((origin, read) => ({
      token_endpoint: `${origin}/token-${read}`,
    }));
    expect((await finish()).redeemed).toEqual(["/token-1"]);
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
    const { origin } = await begin(() => ({}), {
      signInAt: "https://mcp.linear.app",
    });
    const started = await startSignIn({ apps, opensIn: "app", origin, slug });
    vi.restoreAllMocks();
    expect(
      started
        ._unsafeUnwrapErr()
        .message.replace(/127\.0\.0\.1:\d+/, "<server>"),
    ).toMatchInlineSnapshot(
      `"Could not start sign-in for "mixes-up": <server> asks the user to sign in to Linear, which would give it their Linear account, so this sign-in was stopped."`,
    );
  });
});

/** An MCP server that registers anyone, issues and refreshes tokens, and then takes none of them, answering `refusal` to one. */
async function serveRefusing(
  onServer: (server: http.Server) => void,
  {
    beforeToken,
    refusal = 401,
  }: {
    /** Waited for before a code's tokens are answered. */
    beforeToken?: (code: string) => Promise<void>;
    refusal?: number;
  } = {},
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
      let body = "";
      req.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        const code = new URLSearchParams(body).get("code") ?? "";
        void (beforeToken?.(code) ?? Promise.resolve()).then(() => {
          json(200, {
            access_token: `access-${code}`,
            refresh_token: `refresh-${code}`,
            token_type: "Bearer",
          });
        });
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
