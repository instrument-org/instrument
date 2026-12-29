import {
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
} from "@instrument-org/ai-gateway";
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { findModel } from "./find-model";

const OPUS = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-opus-5.5?provider=claude-account&providerConfigId=claude-account",
);

/** A main whose Claude account has a connection once `status` has read it, if it can. */
function mainWith({ reads }: { reads: boolean }) {
  let isRead = false;
  const status = vi.fn(() => {
    isRead = reads;
    return Promise.resolve({ accounts: [], kind: "signed-out" });
  });
  return {
    config: {
      claudeAccount: {
        isRead: () => isRead,
        status,
        statusKnown: () => Promise.resolve(),
        usage: () => Promise.resolve(null),
      },
      getAIProviderConfigs: () =>
        isRead
          ? // Only what a look-up reads.
            [CLAUDE_ACCOUNT_PROVIDER_CONFIG as AIGatewayProviderConfig.Type]
          : [],
      modelCache: {
        ...noopModelCache,
        read: () => [
          {
            canonicalId: "claude-opus-5.5",
            params: {
              provider: "claude-account",
              providerConfigId: CLAUDE_ACCOUNT_PROVIDER_CONFIG.id,
            },
            uri: OPUS,
          } as AIGatewayModel.Type,
        ],
      },
    },
    status,
  };
}

describe("a model on a Claude account main has not read", () => {
  it("is found once main has read it", async () => {
    const { config, status } = mainWith({ reads: true });

    expect(await findModel(config, OPUS)).toMatchObject({
      ok: true,
      value: { uri: OPUS },
    });
    expect((await findModel(config, OPUS)).ok).toBe(true);
    expect(status).toHaveBeenCalledOnce();
  });

  it("says the account couldn't be read, not that there is none", async () => {
    const { config } = mainWith({ reads: false });

    const found = await findModel(config, OPUS);

    expect(found.ok ? undefined : found.error.message).toMatchInlineSnapshot(
      `"Couldn’t read your Claude account from Claude Code. Try again."`,
    );
  });
});

describe("a model on a ChatGPT account whose token expired", () => {
  const GPT = AIGatewayModelURI.Schema.parse(
    "openai/gpt-5.5?provider=chatgpt-account&providerConfigId=account-1",
  );

  /** An account whose token is replaced once it is refreshed, and the token each list was asked for with. */
  function expiredAccount(listed: AIGatewayModel.Type[] | undefined) {
    let token = "expired";
    const askedWith: (null | string)[] = [];
    vi.stubGlobal("fetch", (_url: unknown, init?: RequestInit) => {
      askedWith.push(new Headers(init?.headers).get("authorization"));
      return Promise.resolve(new Response("{}", { status: 401 }));
    });
    const refreshExpiredCredentials = vi.fn(() => {
      token = "fresh";
      return Promise.resolve(true);
    });
    const access = {
      getAIProviderConfigs: () => [
        // Only what a look-up reads.
        {
          apiKey: token,
          cacheIdentifier: "chatgpt-account-account-1",
          id: "account-1",
          type: "chatgpt-account",
        } as AIGatewayProviderConfig.Type,
      ],
      modelCache: { ...noopModelCache, read: () => listed },
      refreshExpiredCredentials,
    };
    return { access, askedWith, refreshExpiredCredentials };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is asked for with the replacement where no list here has it", async () => {
    const { access, askedWith } = expiredAccount(undefined);

    await findModel(access, GPT);

    expect(new Set(askedWith)).toEqual(new Set(["Bearer fresh"]));
  });

  it("is found in a list kept here without refreshing", async () => {
    const { access, refreshExpiredCredentials } = expiredAccount([
      {
        canonicalId: "gpt-5.5",
        params: { provider: "chatgpt-account", providerConfigId: "account-1" },
        uri: GPT,
      } as AIGatewayModel.Type,
    ]);

    expect((await findModel(access, GPT)).ok).toBe(true);
    expect(refreshExpiredCredentials).not.toHaveBeenCalled();
  });
});
