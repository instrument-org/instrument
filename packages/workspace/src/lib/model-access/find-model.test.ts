import {
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
} from "@instrument-org/ai-gateway";
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import { describe, expect, it, vi } from "vitest";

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
