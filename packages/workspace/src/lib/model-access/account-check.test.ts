import { beforeEach, describe, expect, it, vi } from "vitest";

import { checkAccount, connectAccount } from "./account-check";
import { NO_MODELS } from "../../test/helpers/no-models";
import { type ModelAccess } from "./model-access";

const mocks = vi.hoisted(() => ({
  checkAccountInHost: vi.fn(),
  checkGrokSubscriptions: vi.fn(),
  chatGPTAccounts: [] as { id: string; label?: string; state: string }[],
  claudeRead: true,
  claudeStatus: vi.fn(),
  claudeUsage: vi.fn(),
  defaultModel: undefined as string | undefined,
  grokAccounts: [] as {
    id: string;
    label?: string;
    plan?: string;
    state: string;
  }[],
  models: vi.fn(),
  setChatGPT: vi.fn(),
  setClaude: vi.fn(),
  setGrok: vi.fn(),
}));

vi.mock("../check-account", () => ({
  checkAccountWithRequest: mocks.checkAccountInHost,
}));
vi.mock("./chatgpt-account", () => ({
  chatGPTAccountPlan: () => "plus",
  chatGPTAccountsStatus: () => ({ accounts: mocks.chatGPTAccounts }),
  refreshExpiredTokens: () => Promise.resolve(),
}));
vi.mock("./grok-account", () => ({
  checkGrokSubscriptions: mocks.checkGrokSubscriptions,
  grokAccountsStatus: () => ({ accounts: mocks.grokAccounts }),
}));
vi.mock("./default-model", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./default-model")>()),
  isDefaultModelChosen: () => Promise.resolve(mocks.defaultModel !== undefined),
  setAccountDefaultModel: (_: ModelAccess, account: { provider: string }) => {
    const set = {
      chatgpt: mocks.setChatGPT,
      claude: mocks.setClaude,
      grok: mocks.setGrok,
    }[account.provider as "chatgpt" | "claude" | "grok"];
    return set(account);
  },
}));
vi.mock("@instrument-org/ai-gateway/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/ai-gateway/electron")
  >()),
  chatGPTAccountDefaultModel: (models: { uri: string }[]) => models[0],
  fetchModelResultsForProviders: mocks.models,
}));

const access: ModelAccess = {
  ...NO_MODELS,
  claudeAccount: {
    isRead: () => mocks.claudeRead,
    status: mocks.claudeStatus,
    statusKnown: () => Promise.resolve(),
    usage: mocks.claudeUsage,
  },
  getAIProviderConfigs: () =>
    [
      { id: "gpt-1", type: "chatgpt-account" },
      { id: "claude", type: "claude-account" },
      { id: "claude-2", type: "claude-account" },
    ] as never,
};

const never = () => new Promise<never>(() => {});

beforeEach(() => {
  mocks.chatGPTAccounts = [{ id: "gpt-1", state: "signed-in" }];
  mocks.grokAccounts = [];
  mocks.claudeRead = true;
  mocks.defaultModel = undefined;
  mocks.models.mockResolvedValue([
    { ok: true, value: [{ tags: ["default"], uri: "gpt/model" }] },
  ]);
  mocks.checkAccountInHost.mockResolvedValue({ state: "ready" });
  mocks.claudeStatus.mockResolvedValue({
    accounts: [{ id: "claude", kind: "signed-in", plan: "max" }],
    kind: "signed-in",
  });
  mocks.claudeUsage.mockResolvedValue({ windows: [] });
  mocks.checkGrokSubscriptions.mockResolvedValue(undefined);
  mocks.setChatGPT.mockResolvedValue("GPT");
  mocks.setClaude.mockResolvedValue("Opus");
  mocks.setGrok.mockResolvedValue("Grok 5");
});

describe("checkAccount", () => {
  it.each([
    {
      check: { state: "ready" },
      expected: { kind: "ready", plan: "plus" },
    },
    {
      check: { state: "not-eligible" },
      expected: { kind: "no-plan", plan: "plus" },
    },
    {
      check: { resetsAt: "2026-10-21T20:00:00Z", state: "out-of-usage" },
      expected: { kind: "out-of-usage", resetsAt: "2026-10-21T20:00:00Z" },
    },
    { check: { state: "signed-out" }, expected: { kind: "signed-out" } },
    {
      check: { message: "upstream broke", state: "unknown" },
      expected: { kind: "failed", message: "upstream broke" },
    },
  ])("reads ChatGPT's $check.state as $expected.kind", async (row) => {
    mocks.checkAccountInHost.mockResolvedValue(row.check);
    await expect(
      checkAccount(access, { provider: "chatgpt" }),
    ).resolves.toEqual(row.expected);
  });

  it("checks the plan's model with one request", async () => {
    await checkAccount(access, { provider: "chatgpt" });
    expect(mocks.checkAccountInHost).toHaveBeenLastCalledWith(
      expect.objectContaining({
        modelURI: "gpt/model",
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("answers a ChatGPT sign-in that left plan access out as declined, without a request", async () => {
    mocks.chatGPTAccounts = [{ id: "gpt-1", state: "plan-disabled" }];
    await expect(
      checkAccount(access, { provider: "chatgpt" }),
    ).resolves.toEqual({
      kind: "declined",
    });
    expect(mocks.checkAccountInHost).not.toHaveBeenCalled();
  });

  it("answers a plan that lists no models as no-plan", async () => {
    mocks.models.mockResolvedValue([{ ok: true, value: [] }]);
    await expect(
      checkAccount(access, { provider: "chatgpt" }),
    ).resolves.toEqual({
      kind: "no-plan",
      plan: "plus",
    });
  });

  it("answers Claude ready at a full window when its request goes through", async () => {
    // Usage comes in whole percents, so 100 can still have room.
    mocks.claudeUsage.mockResolvedValue({
      windows: [
        { label: "Weekly", resetsAt: "2026-10-24T09:00:00Z", used: 100 },
      ],
    });
    await expect(checkAccount(access, { provider: "claude" })).resolves.toEqual(
      {
        kind: "ready",
        plan: "max",
      },
    );
    expect(mocks.checkAccountInHost).toHaveBeenCalledOnce();
    expect(mocks.claudeUsage).not.toHaveBeenCalled();
  });

  it("answers a refused Claude request out of usage until the last full window resets", async () => {
    mocks.checkAccountInHost.mockResolvedValue({ state: "out-of-usage" });
    mocks.claudeUsage.mockResolvedValue({
      windows: [
        { label: "5-hour", resetsAt: "2026-10-21T15:40:00Z", used: 100 },
        { label: "Weekly", resetsAt: "2026-10-24T09:00:00Z", used: 100 },
        { label: "Opus", resetsAt: "2026-10-30T09:00:00Z", used: 40 },
      ],
    });
    await expect(checkAccount(access, { provider: "claude" })).resolves.toEqual(
      {
        kind: "out-of-usage",
        resetsAt: "2026-10-24T09:00:00Z",
      },
    );
  });

  it("answers a refused Claude request out of usage when its usage can't be read", async () => {
    mocks.checkAccountInHost.mockResolvedValue({ state: "out-of-usage" });
    mocks.claudeUsage.mockRejectedValue(new Error("no usage"));
    await expect(checkAccount(access, { provider: "claude" })).resolves.toEqual(
      {
        kind: "out-of-usage",
      },
    );
  });

  it("checks the Claude account named, with its own plan", async () => {
    mocks.claudeStatus.mockResolvedValue({
      accounts: [
        { id: "claude", kind: "signed-in", plan: "max" },
        { id: "claude-2", kind: "signed-in", plan: "pro" },
      ],
      kind: "signed-in",
    });
    await expect(
      checkAccount(access, { accountId: "claude-2", provider: "claude" }),
    ).resolves.toEqual({ kind: "ready", plan: "pro" });
    await expect(
      checkAccount(access, { accountId: "claude-gone", provider: "claude" }),
    ).resolves.toEqual({ kind: "signed-out" });
  });

  it("answers a Claude account Claude Code gave no status for as a failed check", async () => {
    mocks.claudeRead = false;
    mocks.claudeStatus.mockResolvedValue({ accounts: [], kind: "signed-out" });
    await expect(checkAccount(access, { provider: "claude" })).resolves.toEqual(
      {
        kind: "failed",
        message: "Claude Code didn’t say whether the account is signed in",
      },
    );
  });

  it.each([
    {
      expected: { kind: "signed-out" },
      status: {
        accounts: [{ expired: true, id: "claude", kind: "signed-out" }],
        kind: "signed-out",
      },
    },
    {
      expected: { kind: "signed-out" },
      status: { accounts: [], kind: "signed-out" },
    },
    {
      expected: { kind: "signed-out" },
      status: { accounts: [], kind: "not-installed" },
    },
    {
      expected: { kind: "no-plan" },
      status: {
        accounts: [{ authMethod: "apiKey", id: "claude", kind: "not-a-plan" }],
        kind: "not-a-plan",
      },
    },
  ])("answers Claude's $status.kind as $expected.kind", async (row) => {
    mocks.claudeStatus.mockResolvedValue(row.status);
    await expect(checkAccount(access, { provider: "claude" })).resolves.toEqual(
      row.expected,
    );
  });

  it.each([
    {
      account: { id: "g", plan: "SuperGrok", state: "signed-in" },
      expected: { kind: "ready", plan: "SuperGrok" },
    },
    {
      account: { id: "g", state: "no-subscription" },
      expected: { kind: "no-plan" },
    },
    {
      account: { id: "g", state: "signed-out" },
      expected: { kind: "signed-out" },
    },
  ])("answers Grok's $account.state from the plan xAI names", async (row) => {
    mocks.grokAccounts = [row.account];
    await expect(
      checkAccount(access, { accountId: "g", provider: "grok" }),
    ).resolves.toEqual(row.expected);
  });

  it("answers timed-out at its deadline, and ends the request", async () => {
    let requestSignal: AbortSignal | undefined;
    mocks.checkAccountInHost.mockImplementation(
      ({ signal }: { signal: AbortSignal }) => {
        requestSignal = signal;
        return never();
      },
    );
    await expect(
      checkAccount(access, { deadlineMs: 20, provider: "chatgpt" }),
    ).resolves.toEqual({ kind: "timed-out" });
    expect(requestSignal?.aborted).toBe(true);
  });

  it("answers canceled when its caller ends it, even mid-step", async () => {
    mocks.claudeStatus.mockImplementation(never);
    const controller = new AbortController();
    const check = checkAccount(access, {
      provider: "claude",
      signal: controller.signal,
    });
    controller.abort();
    await expect(check).resolves.toEqual({ kind: "canceled" });
  });
});

describe("connectAccount", () => {
  it("makes a ready account's model the default when none is chosen", async () => {
    await expect(
      connectAccount(access, { provider: "claude" }),
    ).resolves.toEqual({
      modelName: "Opus",
      outcome: { kind: "ready", plan: "max" },
    });
  });

  it.each([
    ["chatgpt", "gpt-1"],
    ["claude", "claude-2"],
    ["grok", "grok-1"],
  ] as const)(
    "names a ready %s account only when it is one of several",
    async (provider, id) => {
      const work: Record<"id" | "kind" | "label" | "state", string> = {
        id,
        kind: "signed-in",
        label: "sam@harborline.example",
        state: "signed-in",
      };
      const have = (...accounts: (typeof work)[]) => {
        mocks.chatGPTAccounts = accounts;
        mocks.grokAccounts = accounts;
        mocks.claudeStatus.mockResolvedValue({ accounts, kind: "signed-in" });
      };
      const connect = () => connectAccount(access, { accountId: id, provider });

      have(work);
      const alone = await connect();
      expect(alone.outcome.kind).toBe("ready");
      expect(alone.outcome).not.toHaveProperty("account");

      have({ ...work, id: "personal", label: "sam@finchmail.example" }, work);
      expect((await connect()).outcome).toMatchObject({
        account: { id, label: "sam@harborline.example" },
        kind: "ready",
      });
    },
  );

  it("leaves a chosen default alone for a ready account", async () => {
    mocks.defaultModel = "someone/else";
    await expect(
      connectAccount(access, { provider: "claude" }),
    ).resolves.toEqual({
      outcome: { kind: "ready", plan: "max" },
    });
    expect(mocks.setClaude).not.toHaveBeenCalled();
  });

  it.each([
    { check: { state: "not-eligible" } },
    { check: { state: "signed-out" } },
  ])("never makes a $check.state account the default", async ({ check }) => {
    mocks.checkAccountInHost.mockResolvedValue(check);
    const { modelName } = await connectAccount(access, { provider: "chatgpt" });
    expect(modelName).toBeUndefined();
    expect(mocks.setChatGPT).not.toHaveBeenCalled();
  });

  it.each([
    { check: { state: "out-of-usage" } },
    { check: { message: "offline", state: "unknown" } },
  ])(
    "makes a $check.state account the default only when none is chosen",
    async ({ check }) => {
      mocks.checkAccountInHost.mockResolvedValue(check);
      mocks.defaultModel = "someone/else";
      await connectAccount(access, { provider: "chatgpt" });
      expect(mocks.setChatGPT).not.toHaveBeenCalled();
      mocks.defaultModel = undefined;
      await connectAccount(access, { provider: "chatgpt" });
      expect(mocks.setChatGPT).toHaveBeenCalledWith({
        accountId: "gpt-1",
        provider: "chatgpt",
      });
    },
  );
});
