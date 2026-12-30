import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const { claude, host, keys, me, token } = vi.hoisted(() => ({
  claude: {
    accounts: [
      { email: "sam@claude.example", id: "claude-account", kind: "signed-in" },
      { email: "sam@work.example", id: "claude-account-2", kind: "signed-in" },
      { id: "claude-account-3", kind: "signed-out" },
    ],
  },
  host: {
    people: [] as {
      email: string;
      name?: string;
      providerConfigId: string;
      signedIn: boolean;
      type: string;
    }[],
  },
  /** What each key file read answers with; "none" where a test sets nothing. */
  keys: {
    read: (_name: string): Promise<{ json?: string; kind: string }> =>
      Promise.resolve({ kind: "none" }),
  },
  me: {
    cached: undefined as undefined | { email: string; name: string },
    fails: false,
    fetched: { email: "sam@instrument.example", name: "Sam Rivera" },
  },
  token: { value: true },
}));

const HOST_PEOPLE = [
  {
    email: "sam@chatgpt.example",
    name: "Sam",
    providerConfigId: "chatgpt-account",
    signedIn: false,
    type: "chatgpt-account",
  },
  {
    email: "sam@grok.example",
    providerConfigId: "grok-account",
    signedIn: true,
    type: "grok-account",
  },
];

vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  hostAccountPeople: () => host.people,
}));
vi.mock("@/electron-main/lib/main-services/key-files", () => ({
  keyFiles: { read: (name: string) => keys.read(name) },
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

beforeEach(() => {
  host.people = HOST_PEOPLE;
});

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

  it("reads the ChatGPT and Grok accounts from their files while the host has told none", async () => {
    host.people = [];
    keys.read = (name) =>
      Promise.resolve({
        json: JSON.stringify({
          registrations: {
            one: { email: `sam@${name}.example`, name: "Sam", subject: "s" },
            two: { subject: "unnamed" },
          },
        }),
        kind: "read",
      });

    const { people } = await signedInPeople();

    expect(people).toEqual(
      expect.arrayContaining([
        { email: "sam@chatgpt-account.example", name: "Sam" },
        { email: "sam@grok-account.example", name: "Sam" },
      ]),
    );
  });

  it("answers with who else it knows where the account files can't be read or never answer", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    host.people = [];
    keys.read = (name) =>
      name === "grok-account"
        ? Promise.reject(new Error("EBUSY"))
        : new Promise(() => {});

    const answered = signedInPeople();
    await vi.advanceTimersByTimeAsync(60_000);

    expect((await answered).people).toContainEqual({
      email: "sam@claude.example",
    });
  });

  it("says the account is unknown when asking fails while signed in", async () => {
    me.fails = true;
    expect((await signedInPeople()).unknownAccount).toBe(true);

    token.value = false;
    expect((await signedInPeople()).unknownAccount).toBe(false);
  });
});
