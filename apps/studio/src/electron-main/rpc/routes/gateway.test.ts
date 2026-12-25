import { AIGatewayModel } from "@instrument-org/ai-gateway/schemas";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import { call, os } from "@orpc/server";
import { beforeEach, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { gateway } from "./gateway";

const mocks = vi.hoisted(() => ({
  claudeStatusKnown: vi.fn(),
  getAIProviderConfigs: vi.fn(),
  refreshChatGPT: vi.fn(),
  fetchModels: vi.fn(),
  listImageModels: vi.fn(),
  readImageCache: vi.fn(),
  readModelCache: vi.fn(),
}));

vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
vi.mock("@/electron-main/lib/video-provider-watch", () => ({
  holdVideoWake: vi.fn(),
}));
vi.mock("@/electron-main/lib/claude-account", () => ({
  claudeAccountStatusKnown: mocks.claudeStatusKnown,
}));
vi.mock("@/electron-main/lib/chatgpt-account", () => ({
  refreshExpiredTokens: mocks.refreshChatGPT,
}));
vi.mock("@/electron-main/lib/grok-account", () => ({
  refreshExpiredGrokTokens: vi.fn(),
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAIProviderConfigs: mocks.getAIProviderConfigs,
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureFor: () => vi.fn(),
}));
vi.mock("@/electron-main/stores/machine/model-cache", () => ({
  diskModelCache: { read: mocks.readModelCache, write: vi.fn() },
}));
vi.mock("@/electron-main/stores/machine/image-model-cache", () => ({
  diskImageModelCache: { read: mocks.readImageCache, write: vi.fn() },
}));
vi.mock("@/electron-main/stores/machine/video-model-cache", () => ({
  diskVideoModelCache: { read: vi.fn(), write: vi.fn() },
}));
vi.mock("@/electron-main/stores/workspace/state", () => ({
  workspaceModelRoutes: { read: () => ({}) },
}));
vi.mock("@instrument-org/ai-gateway/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/ai-gateway/electron")
  >()),
  fetchModelResultsForProviders: mocks.fetchModels,
  listImageModels: mocks.listImageModels,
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
  mocks.refreshChatGPT.mockResolvedValue(undefined);
  mocks.fetchModels.mockResolvedValue([]);
});

it.each(["cached", "fresh"])(
  "waits for Claude discovery before reading providers for the %s list",
  async (source) => {
    let finishDiscovery = () => {};
    const discovery = new Promise<void>((resolve) => {
      finishDiscovery = resolve;
    });
    mocks.claudeStatusKnown.mockReturnValue(discovery);
    const getAIProviderConfigs = mocks.getAIProviderConfigs.mockReturnValue([
      CLAUDE_ACCOUNT_PROVIDER_CONFIG,
    ]);
    const readCache = mocks.readModelCache.mockReturnValue([cachedModel]);
    const signal = new AbortController().signal;
    const stream =
      source === "cached"
        ? await call(gateway.models.live.list, {}, { context, signal })
        : undefined;
    const pending = stream
      ? stream.next()
      : call(gateway.models.list, {}, { context, signal });

    await vi.waitFor(() => expect(mocks.claudeStatusKnown).toHaveBeenCalled(), {
      interval: 1,
    });
    expect(getAIProviderConfigs).not.toHaveBeenCalled();
    expect(readCache).not.toHaveBeenCalled();
    expect(mocks.fetchModels).not.toHaveBeenCalled();

    finishDiscovery();
    const result = await pending;
    expect(getAIProviderConfigs).toHaveBeenCalled();
    if (stream) {
      expect(result).toEqual({
        done: false,
        value: {
          connections: [{ id: "claude-account", type: "claude-account" }],
          errors: [],
          models: [{ ...cachedModel, details: { inputs: [] } }],
          routes: {},
        },
      });
      await stream.return?.();
    } else {
      expect(mocks.refreshChatGPT).toHaveBeenCalled();
      expect(mocks.fetchModels).toHaveBeenCalledWith(
        [CLAUDE_ACCOUNT_PROVIDER_CONFIG],
        expect.anything(),
      );
    }
  },
);

it("lists the image models of only the connections that make images, with each failure and each one's first pick", async () => {
  const configs = [
    CLAUDE_ACCOUNT_PROVIDER_CONFIG,
    { apiKey: "key", cacheIdentifier: "o", id: "o", type: "openrouter" },
    { apiKey: "key", cacheIdentifier: "g", id: "g", type: "google" },
  ];
  const banana = {
    id: "gemini-3.1-flash-image",
    maker: "google",
    name: "Nano Banana 2",
    params: {},
    uri: "google/gemini-3.1-flash-image?provider=google&providerConfigId=g",
  };
  mocks.listImageModels.mockImplementation(({ type }: { type: string }) =>
    Promise.resolve(
      type === "google"
        ? { ok: true, value: [banana] }
        : { error: new Error("offline"), ok: false },
    ),
  );
  mocks.getAIProviderConfigs.mockReturnValue(configs);

  const listed = await call(gateway.imageModels.list, {}, { context });

  expect(listed).toEqual({
    connections: [
      {
        firstModelURI:
          "openai/gpt-image-2.6-flare?provider=openrouter&providerConfigId=o",
        id: "o",
        type: "openrouter",
      },
      {
        firstModelURI:
          "google/gemini-3.1-flash-lite-image?provider=google&providerConfigId=g",
        id: "g",
        type: "google",
      },
    ],
    errors: [{ config: { id: "o", type: "openrouter" }, message: "offline" }],
    models: [banana],
  });
});

it("streams the image models known without reading before the fresh list, and waits when OpenRouter's was never read", async () => {
  const configs = [
    { apiKey: "key", cacheIdentifier: "o", id: "o", type: "openrouter" },
    { apiKey: "key", cacheIdentifier: "g", id: "g", type: "google" },
  ];
  const banana = {
    id: "gemini-3.1-flash-image",
    maker: "google",
    name: "Nano Banana 2",
    params: {},
    uri: "google/gemini-3.1-flash-image?provider=google&providerConfigId=g",
  };
  const flare = {
    id: "openai/gpt-image-2.6-flare",
    maker: "openai",
    name: "GPT Image 2.6 Flare",
    params: {},
    uri: "openai/gpt-image-2.6-flare?provider=openrouter&providerConfigId=o",
  };
  // OpenRouter's catalog never answers; Google's list is kept in the app.
  mocks.listImageModels.mockImplementation(({ type }: { type: string }) =>
    type === "openrouter"
      ? new Promise(() => {})
      : Promise.resolve({ ok: true, value: [banana] }),
  );
  mocks.getAIProviderConfigs.mockReturnValue(configs);
  const streamWith = async (cached: unknown[] | undefined) => {
    mocks.readImageCache.mockReturnValue(cached);
    const signal = new AbortController().signal;
    return call(gateway.imageModels.live.list, {}, { context, signal });
  };

  const warm = await streamWith([flare]);
  const first = await warm.next();
  expect(first.value).toMatchObject({ models: [flare, banana] });
  await warm.return?.();

  mocks.listImageModels.mockClear();
  const cold = await streamWith(undefined);
  let yielded = false;
  void cold.next().then(() => {
    yielded = true;
  });
  // The fresh read starts only past the cached yield, so once it has, a
  // cached list would already have arrived.
  await vi.waitFor(
    () =>
      expect(mocks.listImageModels).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
      ),
    { interval: 1 },
  );
  await Promise.resolve();
  expect(yielded).toBe(false);
});
