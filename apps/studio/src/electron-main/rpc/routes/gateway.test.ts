import { AIGatewayModel } from "@instrument-org/ai-gateway/schemas";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import { call, os } from "@orpc/server";
import { beforeEach, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { gateway } from "./gateway";

const mocks = vi.hoisted(() => ({
  claudeAccountStatusKnown: vi.fn(),
  getAIProviderConfigs: vi.fn(),
  readModelCache: vi.fn(),
}));

vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
vi.mock("@/electron-main/lib/video-provider-watch", () => ({
  holdVideoWake: vi.fn(),
}));
vi.mock("@/electron-main/lib/claude-account", () => ({
  claudeAccountStatusKnown: mocks.claudeAccountStatusKnown,
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAIProviderConfigs: mocks.getAIProviderConfigs,
}));
vi.mock("@/electron-main/stores/machine/model-cache", () => ({
  cachedModelsOf: mocks.readModelCache,
}));
vi.mock("@/electron-main/stores/workspace/state", () => ({
  workspaceModelRoutes: { read: () => ({ "a/b": "claude-account" }) },
}));

const cachedModel = AIGatewayModel.Schema.parse({
  author: "anthropic",
  canonicalId: "claude-sonnet-4.6",
  features: [],
  name: "Claude Sonnet 4.6",
  params: { provider: "claude-account", providerConfigId: "claude-account" },
  providerId: "claude-sonnet-4-6",
  providerName: "Claude",
  tags: [],
  uri: "anthropic/claude-sonnet-4.6?provider=claude-account&providerConfigId=claude-account",
});

// The routes read nothing of the context; the type asks for one.
const context = {} as InitialRPCContext;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.claudeAccountStatusKnown.mockResolvedValue(undefined);
  mocks.getAIProviderConfigs.mockReturnValue([CLAUDE_ACCOUNT_PROVIDER_CONFIG]);
});

it("answers the models as last listed from disk, with this computer's connections and routes", async () => {
  mocks.readModelCache.mockResolvedValue([cachedModel]);

  expect(await call(gateway.models.cached, undefined, { context })).toEqual({
    connections: [
      { id: "claude-account", name: "Claude account", type: "claude-account" },
    ],
    errors: [],
    models: [{ ...cachedModel, details: { inputs: [] } }],
    routes: { "a/b": "claude-account" },
  });
});

it("answers null where no list was ever kept, so a window waits for the host's", async () => {
  mocks.readModelCache.mockResolvedValue([]);

  expect(await call(gateway.models.cached, undefined, { context })).toBeNull();
});

it("reads the connections only once Claude Code's status is known, so a Claude account's models are there", async () => {
  let known = () => {};
  mocks.claudeAccountStatusKnown.mockReturnValue(
    new Promise<void>((resolve) => {
      known = resolve;
    }),
  );
  mocks.readModelCache.mockResolvedValue([cachedModel]);

  const answer = call(gateway.models.cached, undefined, { context });
  await vi.waitFor(() => {
    expect(mocks.claudeAccountStatusKnown).toHaveBeenCalled();
  });
  expect(mocks.getAIProviderConfigs).not.toHaveBeenCalled();
  known();

  expect(await answer).toMatchObject({ models: [{ uri: cachedModel.uri }] });
});
