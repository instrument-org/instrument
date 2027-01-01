import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GrokAccountModule from "./grok-account";
import { type ModelAccess } from "./model-access";

let stored: Record<string, unknown> = {};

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
  keyStore: () => {
    const listeners: (() => void)[] = [];
    return {
      get: (key: string) =>
        stored[key] ?? (key === "accountNames" ? {} : undefined),
      load: () => {
        for (const listener of listeners) {
          listener();
        }
        return Promise.resolve();
      },
      onDidAnyChange: (listener: () => void) => {
        listeners.push(listener);
      },
      remove: () => Promise.resolve(),
      requireSavable: () => Promise.resolve(),
      set: (key: string, value: unknown) => {
        stored[key] = value;
        return Promise.resolve();
      },
    };
  },
}));

const DEVICE_URL = "https://auth.x.ai/oauth2/device/code";
const TOKEN_URL = "https://auth.x.ai/oauth2/token";
const REVOKE_URL = "https://auth.x.ai/oauth2/revoke";
const USER_URL = "https://cli-chat-proxy.grok.com/v1/user?include=subscription";
const SETTINGS_URL = "https://cli-chat-proxy.grok.com/v1/settings";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function jwt(claims: Record<string, unknown>) {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part(claims)}.signature`;
}

/** Tokens for one xAI account, named by its subject. */
function tokensFor(subject: string, email = `${subject}@example.com`) {
  return json({
    access_token: jwt({ principal_id: subject }),
    expires_in: 3600,
    id_token: jwt({ email, sub: subject }),
    refresh_token: `refresh-${subject}`,
  });
}

let grok: typeof GrokAccountModule;
/** What the token endpoint answers, one per poll; the last repeats. */
let tokenAnswers: Response[];
/** The subscription tier xAI names for the account asked about. */
let tier: null | string;
const requests: { body: URLSearchParams; url: string }[] = [];

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  stored = { registrations: {} };
  requests.length = 0;
  openExternal.mockReset();
  tier = "SuperGrok";
  servedSetup = undefined;
  grok = await import("./grok-account");
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const body =
        init?.body instanceof URLSearchParams
          ? init.body
          : new URLSearchParams();
      requests.push({ body, url });
      if (url === DEVICE_URL || url.endsWith("/device/code")) {
        return Promise.resolve(
          json({
            device_code: "device-1",
            expires_in: 600,
            interval: 1,
            user_code: "ABCD-1234",
            verification_uri: "https://accounts.x.ai/device",
            verification_uri_complete:
              "https://accounts.x.ai/device?user_code=ABCD-1234",
          }),
        );
      }
      if (url === TOKEN_URL) {
        const answer =
          tokenAnswers.length > 1 ? tokenAnswers.shift() : tokenAnswers[0];
        return Promise.resolve(answer?.clone() ?? json({}, 500));
      }
      if (url === REVOKE_URL) {
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      if (url === SETTINGS_URL) {
        return Promise.resolve(
          json({ subscription_tier_display: "SuperGrok Pro" }),
        );
      }
      if (url === USER_URL) {
        return Promise.resolve(
          json(tier === "<missing>" ? {} : { subscriptionTier: tier }),
        );
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function signIn(
  how: Pick<
    Parameters<typeof GrokAccountModule.signInWithGrok>[0],
    "accountId" | "another"
  > = {},
) {
  const signingIn = grok.signInWithGrok({ models, ...how });
  await vi.advanceTimersByTimeAsync(10_000);
  return signingIn;
}

describe("Grok sign-in", () => {
  it("polls past pending and slow_down, then saves the account with its plan", async () => {
    tokenAnswers = [
      json({ error: "authorization_pending" }, 400),
      json({ error: "slow_down" }, 400),
      tokensFor("user-1"),
    ];
    const signingIn = grok.signInWithGrok({ models });
    await vi.advanceTimersByTimeAsync(0);
    expect(openExternal).toHaveBeenCalledWith(
      "https://accounts.x.ai/device?user_code=ABCD-1234",
    );
    expect(grok.grokAccountsStatus().pending?.userCode).toBe("ABCD-1234");
    await vi.advanceTimersByTimeAsync(10_000);

    const result = await signingIn;
    expect(result).toMatchObject({
      account: {
        label: "user-1@example.com",
        plan: "SuperGrok Pro",
        state: "signed-in",
      },
      outcome: "signed-in",
    });
    const device = requests.find((request) => request.url === DEVICE_URL);
    expect(Object.fromEntries(device?.body ?? [])).toMatchInlineSnapshot(`
      {
        "client_id": "b1a00492-073a-47ea-816f-4c329264a828",
        "referrer": "instrument",
        "scope": "openid profile email offline_access grok-cli:access api:access",
      }
    `);
    expect(grok.grokAccountProviderConfigs()).toMatchObject([
      { id: result.account?.id, type: "grok-account" },
    ]);
  });

  it("keeps waiting for the approval past a request that never got through", async () => {
    tokenAnswers = [
      json({ error: "authorization_pending" }, 400),
      tokensFor("user-1"),
    ];
    const signingIn = grok.signInWithGrok({ models });
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("fetch failed"));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await signingIn).toMatchObject({ outcome: "signed-in" });
  });

  it("signs in to the client and issuer our API serves", async () => {
    servedSetup = {
      apiBaseURL: "https://api.x.ai/v1",
      clientId: "served-client",
      issuer: "https://auth.x.ai/oauth2",
      referrer: "instrument",
      scope: "openid offline_access api:access",
      userURL: USER_URL,
    };
    tokenAnswers = [tokensFor("user-1")];

    await signIn();

    const device = requests.find((request) => request.url === DEVICE_URL);
    expect(device?.body.get("client_id")).toBe("served-client");
    expect(device?.body.get("scope")).toBe("openid offline_access api:access");
  });

  it("refuses a served setup that points away from xAI", async () => {
    servedSetup = {
      apiBaseURL: "https://api.x.ai/v1",
      clientId: "served-client",
      issuer: "https://auth.example.com/oauth2",
      referrer: "instrument",
      scope: "openid",
      userURL: USER_URL,
    };
    tokenAnswers = [tokensFor("user-1")];

    await signIn();

    expect(requests.map((request) => request.url)).toContain(DEVICE_URL);
  });

  it("lets an account through when xAI's answer no longer names a plan", async () => {
    tier = "<missing>";
    tokenAnswers = [tokensFor("user-1")];

    const result = await signIn();

    expect(result.account?.state).toBe("signed-in");
    expect(grok.grokAccountProviderConfigs()).toHaveLength(1);
  });

  it("knows an account again when its token carries a claim of the wrong type", async () => {
    const tokens = () =>
      json({
        access_token: jwt({ principal_id: "user-x" }),
        expires_in: 3600,
        id_token: jwt({ email: null, sub: "user-x" }),
        refresh_token: "refresh-x",
      });
    tokenAnswers = [tokens()];
    const first = await signIn();
    tokenAnswers = [tokens()];
    const again = await signIn();

    expect(again.account?.id).toBe(first.account?.id);
    expect(grok.grokAccountsStatus().accounts).toHaveLength(1);
  });

  it("keeps an account with no subscription, says so, and lists none of its models", async () => {
    tier = null;
    tokenAnswers = [tokensFor("free")];

    const result = await signIn();

    expect(result.account?.state).toBe("no-subscription");
    expect(grok.grokAccountProviderConfigs()).toEqual([]);

    // Subscribed since: the next check lets the account through.
    tier = "SuperGrok";
    await grok.checkGrokSubscriptions();
    expect(grok.grokAccountsStatus().accounts[0]?.state).toBe("signed-in");
    expect(grok.grokAccountProviderConfigs()).toHaveLength(1);
  });

  it("holds several accounts, and signing in to one again updates it", async () => {
    tokenAnswers = [tokensFor("first")];
    const first = await signIn();
    tokenAnswers = [tokensFor("second")];
    await signIn();
    tokenAnswers = [tokensFor("first")];
    const again = await signIn();

    expect(again.account?.id).toBe(first.account?.id);
    expect(
      grok.grokAccountsStatus().accounts.map((account) => account.label),
    ).toEqual(["first@example.com", "second@example.com"]);
    expect(
      grok.grokAccountProviderConfigs().map((config) => config.displayName),
    ).toEqual(["first@example.com", "second@example.com"]);

    await grok.signOutOfGrok({ accountId: first.account?.id ?? "" });
    expect(
      grok.grokAccountsStatus().accounts.map((account) => account.label),
    ).toEqual(["second@example.com"]);
  });

  it("revokes the refresh token on sign-out", async () => {
    tokenAnswers = [tokensFor("user-1")];
    const { account } = await signIn();
    await grok.signOutOfGrok({ accountId: account?.id ?? "" });

    const revoke = requests.find((request) => request.url === REVOKE_URL);
    expect(Object.fromEntries(revoke?.body ?? [])).toEqual({
      client_id: "b1a00492-073a-47ea-816f-4c329264a828",
      token: "refresh-user-1",
      token_type_hint: "refresh_token",
    });
    expect(grok.grokAccountsStatus().accounts).toEqual([]);
  });

  it("answers declined when the person says no on xAI's page", async () => {
    tokenAnswers = [json({ error: "access_denied" }, 400)];
    expect(await signIn()).toEqual({ outcome: "declined" });
    expect(grok.grokAccountsStatus().accounts).toEqual([]);
  });

  it("answers canceled when given up before xAI hands out a code, and opens nothing", async () => {
    tokenAnswers = [tokensFor("user-1")];
    const signingIn = grok.signInWithGrok({ models });
    grok.cancelGrokSignIn();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await signingIn).toEqual({ outcome: "canceled" });
    expect(openExternal).not.toHaveBeenCalled();
    expect(grok.grokAccountsStatus().accounts).toEqual([]);
  });

  it("answers canceled when given up in the app", async () => {
    tokenAnswers = [json({ error: "authorization_pending" }, 400)];
    const signingIn = grok.signInWithGrok({ models });
    await vi.advanceTimersByTimeAsync(0);
    grok.cancelGrokSignIn();
    expect(await signingIn).toEqual({ outcome: "canceled" });
    expect(grok.grokAccountsStatus().pending).toBeUndefined();
  });
});

describe("a Grok sign-in that comes back as some account", () => {
  const personal = "sam@finchmail.example";
  const work = "sam@harborline.example";

  function seed(...signedOut: string[]) {
    const account = (id: string, email: string) => ({
      addedAt: id === "personal" ? 1 : 2,
      email,
      expiresAt: Date.now() + 3_600_000,
      id,
      subject: `user-${id}`,
      tier: "SuperGrok",
      ...(!signedOut.includes(id) && {
        accessToken: `access-${id}`,
        refreshToken: `kept-${id}`,
      }),
    });
    stored = {
      registrations: {
        personal: account("personal", personal),
        work: account("work", work),
      },
    };
  }

  const states = () =>
    grok
      .grokAccountsStatus()
      .accounts.map(({ id, label, state }) => [id, label, state]);

  it.each([
    ["one here already", "user-work", work, work],
    ["one not here", "user-3", "sam@third.example", "sam@third.example"],
  ])(
    "changes nothing when signing in again comes back as %s",
    async (_which, subject, email, signedIn) => {
      seed("personal");
      const before = structuredClone(stored);
      tokenAnswers = [tokensFor(subject, email)];
      expect(await signIn({ accountId: "personal" })).toEqual({
        outcome: "wrong-account",
        wrongAccount: { asked: personal, kind: "different-account", signedIn },
      });
      expect(stored).toEqual(before);
    },
  );

  it("signs in to the account named when it is the one that comes back", async () => {
    seed("personal");
    tokenAnswers = [tokensFor("user-personal", personal)];
    expect(await signIn({ accountId: "personal" })).toMatchObject({
      account: { id: "personal", state: "signed-in" },
      outcome: "signed-in",
    });
  });

  it("takes whoever comes back for the account named where xAI's tokens name nobody", async () => {
    seed("personal");
    tokenAnswers = [
      json({
        access_token: jwt({}),
        expires_in: 3600,
        refresh_token: "refresh-unnamed",
      }),
    ];
    expect(await signIn({ accountId: "personal" })).toMatchObject({
      account: { id: "personal", state: "signed-in" },
      outcome: "signed-in",
    });
    expect(states()).toHaveLength(2);
  });

  it("says one added is here already, and brings back one signed out", async () => {
    seed("personal");
    tokenAnswers = [tokensFor("user-work", work)];
    expect(await signIn({ another: true })).toEqual({
      outcome: "wrong-account",
      wrongAccount: { account: work, kind: "already-added" },
    });
    expect(states()).toEqual([
      ["personal", personal, "signed-out"],
      ["work", work, "signed-in"],
    ]);

    tokenAnswers = [tokensFor("user-personal", personal)];
    expect(await signIn({ another: true })).toMatchObject({
      account: { id: "personal", state: "signed-in" },
      outcome: "signed-in",
    });
    expect(states()).toHaveLength(2);
  });
});

describe("Grok account refresh", () => {
  function seed(overrides: Record<string, unknown> = {}) {
    stored = {
      registrations: {
        "account-1": {
          accessToken: "old",
          addedAt: 1,
          email: "grok@example.com",
          expiresAt: Date.now() - 1,
          id: "account-1",
          refreshToken: "refresh-1",
          subject: "user-1",
          tier: "SuperGrok",
          ...overrides,
        },
      },
    };
  }

  function account() {
    return (stored.registrations as Record<string, Record<string, unknown>>)[
      "account-1"
    ];
  }

  it("replaces an expired token before a request goes out", async () => {
    seed();
    tokenAnswers = [
      json({
        access_token: "new",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    ];
    await expect(grok.refreshExpiredGrokTokens("account-1")).resolves.toBe(
      true,
    );
    expect(account()).toMatchObject({
      accessToken: "new",
      email: "grok@example.com",
      refreshToken: "refresh-2",
      tier: "SuperGrok",
    });
  });

  it("keeps the account, signed out, when xAI refuses the refresh token", async () => {
    seed();
    tokenAnswers = [json({ error: "invalid_grant" }, 400)];
    await grok.refreshExpiredGrokTokens();
    expect(grok.grokAccountsStatus().accounts[0]?.state).toBe("signed-out");

    expect(grok.grokAccountProviderConfigs()).toEqual([]);
  });

  it("waits on nothing for another provider's config", async () => {
    seed();
    await expect(
      grok.refreshExpiredGrokTokens("some-other-config"),
    ).resolves.toBe(false);
    expect(requests).toEqual([]);
  });

  it("replaces a token xAI refused before it expired", async () => {
    seed({ expiresAt: Date.now() + 60 * 60 * 1000 });
    tokenAnswers = [
      json({
        access_token: "new",
        expires_in: 3600,
        refresh_token: "refresh-2",
      }),
    ];
    expect(await grok.replaceRefusedGrokToken("account-1", "old")).toBe(true);
    expect(account()).toMatchObject({
      accessToken: "new",
      refreshToken: "refresh-2",
    });
  });

  it("refreshes nothing when another request already replaced the refused token", async () => {
    seed({ expiresAt: Date.now() + 60 * 60 * 1000 });
    expect(await grok.replaceRefusedGrokToken("account-1", "older")).toBe(true);
    expect(requests).toEqual([]);
  });

  it("answers false when xAI refuses the refresh token too", async () => {
    seed({ expiresAt: Date.now() + 60 * 60 * 1000 });
    tokenAnswers = [json({ error: "invalid_grant" }, 400)];
    expect(await grok.replaceRefusedGrokToken("account-1", "old")).toBe(false);
  });
});

describe("spellTier", () => {
  it.each([
    ["XPremiumPlus", "X Premium Plus"],
    ["SuperGrokHeavy", "SuperGrok Heavy"],
    ["SuperGrok", "SuperGrok"],
  ])("spells %s as %s", (raw, spelled) => {
    expect(grok.spellTier(raw)).toBe(spelled);
  });
});
