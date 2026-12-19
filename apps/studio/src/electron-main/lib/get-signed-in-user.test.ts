import { beforeEach, describe, expect, it, vi } from "vitest";

const { claude, me, token } = vi.hoisted(() => ({
  claude: {
    accounts: [
      { email: "sam@claude.example", id: "claude-account", kind: "signed-in" },
      { email: "sam@work.example", id: "claude-account-2", kind: "signed-in" },
      { id: "claude-account-3", kind: "signed-out" },
    ],
  },
  me: {
    cached: undefined as undefined | { email: string; name: string },
    fails: false,
    fetched: { email: "sam@instrument.example", name: "Sam Rivera" },
  },
  token: { value: true },
}));

vi.mock("@/electron-main/lib/chatgpt-account", () => ({
  chatGPTAccountPeople: () => [
    {
      email: "sam@chatgpt.example",
      name: "Sam",
      providerConfigId: "chatgpt-account",
    },
  ],
  chatGPTAccountUser: () => undefined,
}));
vi.mock("@/electron-main/lib/grok-account", () => ({
  grokAccountPeople: () => [
    { email: "sam@grok.example", providerConfigId: "grok-account" },
  ],
}));
vi.mock("@/electron-main/lib/claude-account", () => ({
  claudeAccountStatus: () => claude,
  claudeAccountStatusKnown: () => Promise.resolve(),
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  hasToken: () => token.value,
}));
vi.mock("@/electron-main/platform-api/client", () => ({
  platformApiQueryClient: {
    fetchQuery: () => {
      if (me.fails) {
        return Promise.reject(new Error("offline"));
      }
      me.cached = me.fetched;
      return Promise.resolve(me.fetched);
    },
    getQueryData: () => me.cached,
  },
  platformApiRpcClient: {
    users: {
      getMe: { queryKey: () => ["me"], queryOptions: () => ({}) },
    },
  },
}));

const { knownSignedInPeople, signedInPeople, subscriptionAddress } =
  await import("./get-signed-in-user");

describe("subscription address", () => {
  it("answers with the account the chat's model runs on", () => {
    expect(subscriptionAddress("claude-account-2")).toBe("sam@work.example");
  });

  it("answers with the first account when the chat names none signed in", () => {
    expect(subscriptionAddress(undefined)).toBe("sam@chatgpt.example");
    expect(subscriptionAddress("claude-account-3")).toBe("sam@chatgpt.example");
  });
});

describe("signed-in people", () => {
  beforeEach(() => {
    me.cached = undefined;
    me.fails = false;
    token.value = true;
  });

  it("names every provider account known without asking, the Instrument one only once fetched", () => {
    expect(knownSignedInPeople()).toEqual([
      {
        email: "sam@chatgpt.example",
        name: "Sam",
        providerConfigId: "chatgpt-account",
      },
      { email: "sam@grok.example", providerConfigId: "grok-account" },
      { email: "sam@claude.example" },
      { email: "sam@work.example" },
    ]);
  });

  it("asks who the Instrument account is before answering", async () => {
    const { people, unknownAccount } = await signedInPeople();

    expect(people[0]).toEqual({
      email: "sam@instrument.example",
      name: "Sam Rivera",
    });
    expect(unknownAccount).toBe(false);
  });

  it("says the account is unknown when asking fails while signed in", async () => {
    me.fails = true;
    expect((await signedInPeople()).unknownAccount).toBe(true);

    token.value = false;
    expect((await signedInPeople()).unknownAccount).toBe(false);
  });
});
