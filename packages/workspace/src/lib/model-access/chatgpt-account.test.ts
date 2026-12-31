import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ChatGPTAccountModule from "./chatgpt-account";
import { type ModelAccess } from "./model-access";

let stored: Record<string, unknown> = {};

/** How a save of the key file ends, which a test sets. */
let saves: () => Promise<void> = () => Promise.resolve();

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn() }));

// What our API answers for the sign-in setup; undefined fails the request.
let servedSetup: unknown;

const models: Pick<ModelAccess, "planSignIns"> = {
  planSignIns: {
    chatGPTRedirectURI: () => Promise.reject(new Error("not asked for")),
    focusApp: vi.fn(),
    openPage: ({ url }: { url: string }) => {
      openExternal(url);
      return Promise.resolve();
    },
    setup: () =>
      servedSetup === undefined
        ? Promise.reject(new Error("offline"))
        : Promise.resolve(servedSetup),
  },
};

vi.mock("../../rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));

// The key file as main would seal it, read and written in place.
vi.mock("./key-store", () => ({
  keyStore: () => ({
    get: (key: string) =>
      stored[key] ?? (key === "accountNames" ? {} : undefined),
    load: () => Promise.resolve(),
    onDidAnyChange: () => {
      // Nothing listens in these tests.
    },
    remove: () => Promise.resolve(),
    requireSavable: () => Promise.resolve(),
    set: (key: string, value: unknown) => {
      stored[key] = value;
      return saves();
    },
  }),
}));

const SUBJECT = "user-1";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const DISCOVERY_URL =
  "https://auth.openai.com/.well-known/openid-configuration";
const REVOKE_URL = "https://auth.openai.com/oauth/revoke";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const ACCOUNT_ID = "account-1";

function registration(overrides: Record<string, unknown> = {}) {
  return {
    accessToken: "access-1",
    addedAt: 1,
    clientId: "client-1",
    email: "user@example.com",
    expiresAt: Date.now() + 1000,
    id: ACCOUNT_ID,
    refreshToken: "refresh-1",
    scopes: ["openid", "chatgpt.tokens.use.direct"],
    subject: SUBJECT,
    ...overrides,
  };
}

/** An account whose access token is close enough to expiring that reading it starts a refresh. */
function seedAccount(overrides: Record<string, unknown> = {}) {
  stored = { registrations: { [ACCOUNT_ID]: registration(overrides) } };
}

function storedAccount(id = ACCOUNT_ID) {
  const registrations = stored.registrations as Record<
    string,
    Record<string, unknown>
  >;
  return registrations[id];
}

let plan: typeof ChatGPTAccountModule;
let tokenResponse: ReturnType<typeof deferred<Response>>;
const revoked: string[] = [];

beforeEach(async () => {
  vi.resetModules();
  plan = await import("./chatgpt-account");
  tokenResponse = deferred<Response>();
  revoked.length = 0;
  servedSetup = undefined;
  saves = () => Promise.resolve();
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (url === TOKEN_URL) {
        return tokenResponse.promise;
      }
      if (url === DISCOVERY_URL) {
        return Promise.resolve(
          json({ issuer: "", jwks_uri: "", revocation_endpoint: REVOKE_URL }),
        );
      }
      if (url === REVOKE_URL) {
        const body =
          init?.body instanceof URLSearchParams
            ? init.body
            : new URLSearchParams();
        revoked.push(body.get("token") ?? "");
        return Promise.resolve(json({}));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Starts the refresh that reading a nearly expired token sets off. */
function startRefresh() {
  plan.chatGPTAccountProviderConfigs();
}

describe("ChatGPT account refresh", () => {
  it("saves the refreshed tokens onto the account it refreshed", async () => {
    seedAccount();
    startRefresh();
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );
    await vi.waitFor(
      () => {
        expect(storedAccount()?.refreshToken).toBe("refresh-2");
      },
      { interval: 1 },
    );
  });

  it("revokes the token a refresh in flight brings back when signing out, and keeps none", async () => {
    seedAccount();
    startRefresh();
    const signedOut = plan.signOutOfChatGPT({ accountId: ACCOUNT_ID });
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );

    await expect(signedOut).resolves.toEqual({ revoked: true });
    expect(revoked).toEqual(["refresh-2"]);
    expect(storedAccount()).toBeUndefined();
  });

  it("does not overwrite a sign-in that landed while a refresh was out", async () => {
    seedAccount();
    startRefresh();
    // A sign-in to the same account replaces its grant meanwhile.
    seedAccount({
      accessToken: "access-fresh",
      expiresAt: Date.now() + 3_600_000,
      refreshToken: "refresh-fresh",
    });
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );
    await vi.waitFor(
      () => {
        expect(vi.mocked(fetch)).toHaveBeenCalledWith(
          TOKEN_URL,
          expect.anything(),
        );
      },
      { interval: 1 },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(storedAccount()).toMatchObject({
      accessToken: "access-fresh",
      refreshToken: "refresh-fresh",
    });
  });

  it("hands out the replacement for an expired token once refreshExpiredTokens settles", async () => {
    seedAccount({ expiresAt: Date.now() - 1000 });
    const refreshed = plan.refreshExpiredTokens();
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );
    await expect(refreshed).resolves.toBe(true);

    expect(plan.chatGPTAccountProviderConfigs()[0]?.apiKey).toBe("access-2");
  });

  it("is over only once the new tokens are saved", async () => {
    seedAccount({ expiresAt: Date.now() - 1000 });
    const saved = deferred<undefined>();
    saves = vi.fn(() => saved.promise);
    let isOver = false;
    const refreshed = plan.refreshExpiredTokens().then(() => {
      isOver = true;
    });
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );
    await vi.waitFor(
      () => {
        expect(saves).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isOver).toBe(false);

    saved.resolve(undefined);
    await refreshed;
  });

  it("replaces a token the API refused before it expired", async () => {
    seedAccount({ expiresAt: Date.now() + 3_600_000 });
    const replaced = plan.replaceRefusedToken(ACCOUNT_ID, "access-1");
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );

    await expect(replaced).resolves.toBe(true);
    expect(plan.chatGPTAccountProviderConfigs()[0]?.apiKey).toBe("access-2");
  });

  it.each([
    {
      ends: "keeps an account whose refused token a refresh replaces",
      refresh: () =>
        json({
          access_token: "access-2",
          expires_in: 3600,
          refresh_token: "refresh-2",
        }),
      refused: ["access-1"],
      state: "signed-in",
    },
    {
      ends: "keeps an account whose refresh fails",
      refresh: () => json({}, 503),
      refused: ["access-1"],
      state: "signed-in",
    },
    {
      ends: "signs out of an account whose new token is refused too",
      refresh: () =>
        json({
          access_token: "access-2",
          expires_in: 3600,
          refresh_token: "refresh-2",
        }),
      refused: ["access-1", "access-2"],
      state: "signed-out",
    },
    {
      ends: "signs out of an account whose session ended",
      refresh: () => json({ error: "invalid_grant" }, 400),
      refused: ["access-1"],
      state: "signed-out",
    },
  ])(
    "$ends when a check finds its token refused",
    async ({ refresh, refused, state }) => {
      seedAccount({ expiresAt: Date.now() + 3_600_000 });
      tokenResponse.resolve(refresh());
      vi.stubGlobal(
        "fetch",
        vi.fn((url: string, init?: RequestInit) => {
          if (url === TOKEN_URL) {
            return tokenResponse.promise;
          }
          const token = new Headers(init?.headers)
            .get("authorization")
            ?.slice("Bearer ".length);
          return Promise.resolve(
            json({}, refused.includes(token ?? "") ? 401 : 200),
          );
        }),
      );
      await plan.verifyAccounts();
      expect(plan.chatGPTAccountsStatus().accounts[0]?.state).toBe(state);
    },
  );

  it("waits on nothing for a config that is not a ChatGPT account", async () => {
    seedAccount({ expiresAt: Date.now() - 1000 });
    // The token endpoint never answers, so waiting on the account would hang.
    await expect(plan.refreshExpiredTokens("openrouter-config")).resolves.toBe(
      false,
    );

    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(
      TOKEN_URL,
      expect.anything(),
    );
  });

  it("does not sign out a newer grant when a refresh of the old one is refused", async () => {
    seedAccount();
    startRefresh();
    seedAccount({ accessToken: "access-fresh", refreshToken: "refresh-fresh" });
    tokenResponse.resolve(json({ error: "refresh_token_reused" }, 400));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(storedAccount()?.refreshToken).toBe("refresh-fresh");
  });
});

describe("several ChatGPT accounts", () => {
  const fresh = { expiresAt: Date.now() + 3_600_000 };
  const personal = registration({ ...fresh, email: "me@example.com" });
  const work = registration({
    ...fresh,
    accessToken: "access-work",
    addedAt: 2,
    clientId: "client-2",
    email: "me@example.com",
    id: "account-2",
    refreshToken: "refresh-work",
  });
  const other = registration({
    ...fresh,
    accessToken: "access-other",
    addedAt: 3,
    clientId: "client-3",
    email: "other@example.com",
    id: "account-3",
    subject: "user-2",
  });

  it("gives each account a config of its own, named by its email", () => {
    stored = {
      registrations: {
        [other.id]: other,
        [personal.id]: personal,
        [work.id]: work,
      },
    };

    expect(
      plan
        .chatGPTAccountProviderConfigs()
        .map(({ apiKey, cacheIdentifier, displayName, id }) => ({
          apiKey,
          cacheIdentifier,
          displayName,
          id,
        })),
    ).toMatchInlineSnapshot(`
      [
        {
          "apiKey": "access-1",
          "cacheIdentifier": "chatgpt-account-account-1",
          "displayName": "me@example.com",
          "id": "account-1",
        },
        {
          "apiKey": "access-work",
          "cacheIdentifier": "chatgpt-account-account-2",
          "displayName": "me@example.com (2)",
          "id": "account-2",
        },
        {
          "apiKey": "access-other",
          "cacheIdentifier": "chatgpt-account-account-3",
          "displayName": "other@example.com",
          "id": "account-3",
        },
      ]
    `);
  });

  it("names a lone account for ChatGPT, so its email stays out of the model picker", () => {
    stored = { registrations: { [personal.id]: personal } };

    expect(plan.chatGPTAccountProviderConfigs()[0]?.displayName).toBe(
      "ChatGPT account",
    );
  });

  it("lists every account, in the order they were added, with its state", () => {
    stored = {
      registrations: {
        [other.id]: registration({ ...other, scopes: ["openid"] }),
        [personal.id]: personal,
        [work.id]: registration({
          ...work,
          accessToken: undefined,
          refreshToken: undefined,
        }),
      },
    };

    expect(plan.chatGPTAccountsStatus()).toMatchInlineSnapshot(`
      {
        "accounts": [
          {
            "address": "me@example.com",
            "email": "me@example.com",
            "id": "account-1",
            "label": "me@example.com",
            "state": "signed-in",
          },
          {
            "address": "me@example.com",
            "email": "me@example.com",
            "id": "account-2",
            "label": "me@example.com (2)",
            "state": "signed-out",
          },
          {
            "address": "other@example.com",
            "email": "other@example.com",
            "id": "account-3",
            "label": "other@example.com",
            "state": "plan-disabled",
          },
        ],
        "signingIn": false,
      }
    `);
  });

  it("signs out of one account and leaves the others signed in", async () => {
    stored = { registrations: { [personal.id]: personal, [work.id]: work } };

    await plan.signOutOfChatGPT({ accountId: work.id });

    expect(revoked).toEqual(["refresh-work"]);
    expect(storedAccount(work.id)).toBeUndefined();
    expect(storedAccount(personal.id)).toMatchObject({
      accessToken: "access-1",
      refreshToken: "refresh-1",
    });
  });

  it("refreshes one account without touching another's tokens", async () => {
    stored = {
      registrations: {
        [personal.id]: registration({ expiresAt: Date.now() + 1000 }),
        [work.id]: work,
      },
    };
    startRefresh();
    tokenResponse.resolve(
      json({
        access_token: "access-2",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    );

    await vi.waitFor(
      () => {
        expect(storedAccount(personal.id)?.refreshToken).toBe("refresh-2");
      },
      { interval: 1 },
    );
    expect(storedAccount(work.id)).toMatchObject({
      accessToken: "access-work",
      refreshToken: "refresh-work",
    });
  });
});

describe("how a ChatGPT sign-in ends", () => {
  /** Starts a sign-in and answers with the state its authorize URL carries. */
  async function start() {
    openExternal.mockClear();
    const ended = plan.signInWithChatGPT({
      models,
      redirectURI: "http://127.0.0.1:1455/auth/callback",
    });
    await vi.waitFor(
      () => {
        expect(openExternal).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    const url = new URL(String(openExternal.mock.calls[0]?.[0]));
    return { ended, state: url.searchParams.get("state") ?? "" };
  }

  it("is declined when the person says no on OpenAI's page", async () => {
    stored = { registrations: {} };
    const { ended, state } = await start();
    void plan.receiveChatGPTCallback(
      new URLSearchParams({ error: "access_denied", state }),
    );
    await expect(ended).resolves.toEqual({ outcome: "declined" });
  });

  it("is canceled when given up in the app", async () => {
    stored = { registrations: {} };
    const { ended } = await start();
    plan.cancelChatGPTSignIn();
    await expect(ended).resolves.toEqual({ outcome: "canceled" });
  });

  it("is canceled when a newer sign-in takes its place", async () => {
    stored = { registrations: {} };
    const { ended } = await start();
    void plan.signInWithChatGPT({
      models,
      redirectURI: "http://127.0.0.1:1455/auth/callback",
    });
    await expect(ended).resolves.toEqual({ outcome: "canceled" });
    plan.cancelChatGPTSignIn();
  });

  it("turns away a callback for some other attempt and keeps waiting for its own", async () => {
    stored = { registrations: {} };
    const { ended, state } = await start();
    expect(
      plan.receiveChatGPTCallback(
        new URLSearchParams({ code: "c", state: "not-this-one" }),
      ),
    ).toBeUndefined();
    expect(plan.receiveChatGPTCallback(new URLSearchParams())).toBeUndefined();
    void plan.receiveChatGPTCallback(
      new URLSearchParams({ error: "access_denied", state }),
    );
    await expect(ended).resolves.toEqual({ outcome: "declined" });
  });
});

describe("a ChatGPT sign-in that comes back as some account", () => {
  const personal = "sam@finchmail.example";
  const work = "sam@harborline.example";
  const ISSUER = "https://auth.openai.com";
  const JWKS_URL = `${ISSUER}/jwks`;
  const PLAN_SCOPE = "chatgpt.tokens.use.direct";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  function seed(workAccount: Record<string, unknown> = {}) {
    const fresh = { expiresAt: Date.now() + 3_600_000 };
    stored = {
      registrations: {
        personal: registration({
          ...fresh,
          accessToken: undefined,
          clientId: "client-personal",
          email: personal,
          id: "personal",
          refreshToken: undefined,
          subject: "user-personal",
        }),
        work: registration({
          ...fresh,
          addedAt: 2,
          clientId: "client-work",
          email: work,
          id: "work",
          subject: "user-work",
          ...workAccount,
        }),
      },
    };
  }

  /** Signs in, with the browser on the account of that name, whose registration OpenAI answers with. */
  async function signInAs(
    name: string,
    email: string,
    how: { accountId?: string; another?: boolean },
  ) {
    openExternal.mockClear();
    const ended = plan.signInWithChatGPT({
      ...how,
      models,
      redirectURI: "http://127.0.0.1:1455/auth/callback",
    });
    await vi.waitFor(
      () => {
        expect(openExternal).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    const asked = new URL(String(openExternal.mock.calls[0]?.[0])).searchParams;
    const clientId = how.accountId
      ? (asked.get("client_id") ?? "")
      : `client-${name}`;
    const part = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${part({ alg: "RS256", kid: "key" })}.${part({
      aud: clientId,
      email,
      exp: Date.now() / 1000 + 3600,
      iss: ISSUER,
      nonce: asked.get("nonce"),
      sub: `user-${name}`,
    })}`;
    const signature = sign("RSA-SHA256", Buffer.from(unsigned), privateKey);
    vi.mocked(fetch).mockImplementation((url) =>
      Promise.resolve(
        json(
          url === TOKEN_URL
            ? {
                access_token: `new-${name}`,
                expires_in: 3600,
                id_token: `${unsigned}.${signature.toString("base64url")}`,
                refresh_token: `new-refresh-${name}`,
                scope: `openid ${PLAN_SCOPE}`,
              }
            : url === JWKS_URL
              ? {
                  keys: [
                    { ...publicKey.export({ format: "jwk" }), kid: "key" },
                  ],
                }
              : {
                  issuer: ISSUER,
                  jwks_uri: JWKS_URL,
                  revocation_endpoint: REVOKE_URL,
                },
        ),
      ),
    );
    void plan.receiveChatGPTCallback(
      new URLSearchParams({
        client_id: clientId,
        code: "code",
        state: asked.get("state") ?? "",
      }),
    );
    return ended;
  }

  const states = () =>
    plan
      .chatGPTAccountsStatus()
      .accounts.map(({ id, label, state }) => [id, label, state]);

  it.each([
    ["one here already", "work", work],
    ["one not here", "third", "sam@third.example"],
  ])(
    "changes nothing when signing in again comes back as %s",
    async (_which, name, email) => {
      seed();
      const before = structuredClone(stored.registrations);
      await expect(
        signInAs(name, email, { accountId: "personal" }),
      ).resolves.toEqual({
        outcome: "wrong-account",
        wrongAccount: {
          asked: personal,
          kind: "different-account",
          signedIn: email,
        },
      });
      expect(stored.registrations).toEqual(before);
    },
  );

  it("signs in to the account named when it is the one that comes back", async () => {
    seed();
    await expect(
      signInAs("personal", personal, { accountId: "personal" }),
    ).resolves.toMatchObject({
      account: { id: "personal", state: "signed-in" },
      outcome: "signed-in",
    });
  });

  it("says one added is here already, and brings back one signed out", async () => {
    seed();
    await expect(signInAs("work", work, { another: true })).resolves.toEqual({
      outcome: "wrong-account",
      wrongAccount: { account: work, kind: "already-added" },
    });
    expect(states()).toEqual([
      ["personal", personal, "signed-out"],
      ["work", work, "signed-in"],
    ]);
    await expect(
      signInAs("personal", personal, { another: true }),
    ).resolves.toMatchObject({
      account: { id: "personal", state: "signed-in" },
      outcome: "signed-in",
    });
    expect(states()).toHaveLength(2);
  });

  it("lets adding one here without its plan allow the plan", async () => {
    seed({ scopes: ["openid"] });
    await expect(
      signInAs("work", work, { another: true }),
    ).resolves.toMatchObject({
      account: { id: "work", state: "signed-in" },
      outcome: "signed-in",
    });
  });
});

describe("refreshDelayMs", () => {
  const now = 1_000_000_000;
  const minutes = (n: number) => n * 60_000;

  it.each([
    [
      "an hour left: five minutes before it expires",
      { expiresAt: now + minutes(60) },
      0,
      minutes(55),
    ],
    [
      "already inside the margin: a second",
      { expiresAt: now + minutes(1) },
      0,
      1000,
    ],
    [
      "the server's earliest time wins when later",
      { earliestRefreshAt: now + minutes(58), expiresAt: now + minutes(60) },
      0,
      minutes(58),
    ],
    ["one failure: two seconds", { expiresAt: now }, 1, 2000],
    ["four failures: sixteen seconds", { expiresAt: now }, 4, 16_000],
    [
      "many failures: capped at five minutes",
      { expiresAt: now },
      20,
      minutes(5),
    ],
    [
      "a failure never pulls a far-off refresh in",
      { expiresAt: now + minutes(60) },
      3,
      minutes(55),
    ],
  ])("%s", (_label, account, failures, expected) => {
    expect(plan.refreshDelayMs({ account, failures, now })).toBe(expected);
  });
});

describe("the sign-in setup our API serves", () => {
  const MOVED_TOKEN_URL = "https://auth.openai.com/api/v2/oauth/token";

  function servedWith(overrides: Record<string, unknown>) {
    return {
      authorizeUrl: "https://auth.openai.com/api/v2/authorize",
      discoveryUrl: DISCOVERY_URL,
      dynamicClientId: "dynamic_agent_client",
      issuer: "https://auth.openai.com",
      planScope: "chatgpt.tokens.use.direct",
      resource: "https://api.openai.com/v1",
      scopes: ["openid", "chatgpt.tokens.use.direct"],
      tokenUrl: MOVED_TOKEN_URL,
      ...overrides,
    };
  }

  /** Starts a sign-in and returns the authorize URL it opened. */
  async function authorizeURL() {
    openExternal.mockClear();
    void plan.signInWithChatGPT({
      models,
      redirectURI: "http://127.0.0.1:1455/auth/callback",
    });
    await vi.waitFor(
      () => {
        expect(openExternal).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    plan.cancelChatGPTSignIn();
    return new URL(String(openExternal.mock.calls[0]?.[0]));
  }

  beforeEach(() => {
    stored = { registrations: {} };
  });

  it("opens the authorize URL it serves, with its extra parameters, and keeps the app's own", async () => {
    servedSetup = servedWith({
      authorizeParams: { originator: "instrument", state: "not-ours" },
    });
    const url = await authorizeURL();
    expect(url.origin + url.pathname).toBe(
      "https://auth.openai.com/api/v2/authorize",
    );
    expect(url.searchParams.get("originator")).toBe("instrument");
    expect(url.searchParams.get("state")).not.toBe("not-ours");
    expect(url.searchParams.get("scope")).toBe(
      "openid chatgpt.tokens.use.direct",
    );
  });

  it("refuses a setup that points anywhere but OpenAI, and signs in with the built-in one", async () => {
    servedSetup = servedWith({
      authorizeUrl: "https://auth.openai.com.example/authorize",
    });
    const url = await authorizeURL();
    expect(url.origin + url.pathname).toBe(
      "https://auth.openai.com/api/accounts/authorize",
    );
    expect(stored.signInSetup).toBeUndefined();
  });

  it("signs in with the built-in setup when our API cannot be reached", async () => {
    const url = await authorizeURL();
    expect(url.origin + url.pathname).toBe(
      "https://auth.openai.com/api/accounts/authorize",
    );
  });

  it("refreshes tokens where the last served setup says, after a restart", async () => {
    stored = {
      registrations: { [ACCOUNT_ID]: registration() },
      signInSetup: servedWith({}),
    };
    const tokenURLs: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        tokenURLs.push(url);
        return Promise.resolve(
          json({ access_token: "access-2", expires_in: 3600 }),
        );
      }),
    );
    startRefresh();
    await vi.waitFor(
      () => {
        expect(storedAccount()?.accessToken).toBe("access-2");
      },
      { interval: 1 },
    );
    expect(tokenURLs).toEqual([MOVED_TOKEN_URL]);
  });
});
