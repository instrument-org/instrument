import {
  AIGatewayModel,
  type AIGatewayProviderConfig,
} from "@instrument-org/ai-gateway";
import { noteReportedContextLength } from "@instrument-org/ai-gateway/context-windows";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMockServices } from "../../test/helpers/mock-services";
import { type ModelAccess } from "../../lib/model-access/model-access";
import { type WorkspaceRPCContext } from "../base";
import { publisher } from "../publisher";
import { imageModels, models } from "./models";

const mocks = vi.hoisted(() => ({
  fetchModels: vi.fn(),
  listImageModels: vi.fn(),
}));

vi.mock(
  import("@instrument-org/ai-gateway/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    fetchModelResultsForProviders: mocks.fetchModels,
    listImageModels: mocks.listImageModels,
  }),
);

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

// The Claude account's connection holds no key: Claude Code keeps the sign-in.
const claude = {
  ...CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  apiKey: "NOT_NEEDED",
} as AIGatewayProviderConfig.Type;

const openRouter = {
  apiKey: "key",
  cacheIdentifier: "o",
  id: "o",
  type: "openrouter",
} as AIGatewayProviderConfig.Type;
const google = {
  apiKey: "key",
  cacheIdentifier: "g",
  id: "g",
  type: "google",
} as AIGatewayProviderConfig.Type;

/** A context whose models have `configs` and these caches. */
function contextWith({
  claudeStatusKnown,
  configs,
  imageCache,
  modelCache,
  refresh,
}: {
  claudeStatusKnown?: () => Promise<void>;
  configs: () => AIGatewayProviderConfig.Type[];
  imageCache?: (cacheIdentifier: string) => unknown[] | undefined;
  modelCache?: (cacheIdentifier: string) => unknown[] | undefined;
  refresh?: (id: string) => Promise<boolean>;
}) {
  const access = {
    ...(claudeStatusKnown && {
      claudeAccount: {
        isRead: () => false,
        status: vi.fn(),
        statusKnown: claudeStatusKnown,
        usage: vi.fn(),
      },
    }),
    getAIProviderConfigs: configs,
    imageModelCache: {
      read: (cacheIdentifier: string) => imageCache?.(cacheIdentifier),
      write: vi.fn(),
    },
    modelCache: {
      read: (cacheIdentifier: string) => modelCache?.(cacheIdentifier),
      write: vi.fn(),
    },
    modelRoutes: {
      read: () => ({}),
      remember: vi.fn(),
      unavailable: () => new Set(),
    },
    refreshExpiredCredentials: refresh,
  } as ModelAccess;
  return {
    services: createMockServices({ models: access }),
  } as WorkspaceRPCContext;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.fetchModels.mockResolvedValue([]);
});

it("streams the models as last listed, then the fresh list, and lists again when the connections change", async () => {
  const configs = vi.fn(() => [claude]);
  const context = contextWith({ configs, modelCache: () => [cachedModel] });
  mocks.fetchModels.mockResolvedValue([{ ok: true, value: [cachedModel] }]);
  const abort = new AbortController();
  const stream = await call(models.live.list, undefined, {
    context,
    signal: abort.signal,
  });

  const cached = await stream.next();
  expect(cached.value).toEqual({
    connections: [
      { id: "claude-account", name: "Claude account", type: "claude-account" },
    ],
    errors: [],
    models: [{ ...cachedModel, details: { inputs: [] } }],
    routes: {},
  });
  expect(mocks.fetchModels).not.toHaveBeenCalled();

  expect((await stream.next()).value).toEqual(cached.value);
  expect(mocks.fetchModels).toHaveBeenCalledTimes(1);

  const again = stream.next();
  publisher.publish("models.changed", null);
  await again;
  expect(mocks.fetchModels).toHaveBeenCalledTimes(2);
  abort.abort();
  await stream.return?.();
});

it("lists again when a provider reports a new window for a model", async () => {
  const context = contextWith({
    configs: () => [claude],
    modelCache: () => [cachedModel],
  });
  mocks.fetchModels.mockResolvedValue([{ ok: true, value: [cachedModel] }]);
  const abort = new AbortController();
  const stream = await call(models.live.list, undefined, {
    context,
    signal: abort.signal,
  });
  await stream.next();
  await stream.next();
  expect(mocks.fetchModels).toHaveBeenCalledTimes(1);

  const again = stream.next();
  noteReportedContextLength(
    {
      params: { providerConfigId: "claude-account" },
      providerId: "claude-opus-5-5",
    },
    1_000_000,
  );
  await again;
  expect(mocks.fetchModels).toHaveBeenCalledTimes(2);
  abort.abort();
  await stream.return?.();
});

it("lists no models, cached or fresh, until Claude Code's status is known, and asks for it once", async () => {
  let known = () => {};
  const claudeStatusKnown = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        known = resolve;
      }),
  );
  // Main gives the Claude account its connection once the status is read.
  let configs: AIGatewayProviderConfig.Type[] = [];
  const context = contextWith({
    claudeStatusKnown,
    configs: () => configs,
    modelCache: () => [cachedModel],
  });
  const abort = new AbortController();
  const stream = await call(models.live.list, undefined, {
    context,
    signal: abort.signal,
  });
  const first = stream.next();
  const listed = call(models.list, undefined, { context });
  let isAnswered = false;
  void Promise.race([first, listed]).then(() => {
    isAnswered = true;
  });
  await vi.waitFor(() => {
    expect(claudeStatusKnown).toHaveBeenCalled();
  });
  await Promise.resolve();
  expect(isAnswered).toBe(false);

  configs = [claude];
  known();

  expect((await first).value).toMatchObject({
    connections: [
      { id: "claude-account", name: "Claude account", type: "claude-account" },
    ],
    models: [{ uri: cachedModel.uri }],
  });
  await listed;
  expect(claudeStatusKnown).toHaveBeenCalledOnce();
  abort.abort();
  await stream.return?.();
});

it("lists an account's models with the token its expired one is refreshed to", async () => {
  let chatgpt = {
    apiKey: "expired",
    cacheIdentifier: "c",
    id: "c",
    type: "chatgpt-account",
  } as AIGatewayProviderConfig.Type;
  const refresh = vi.fn(() => {
    chatgpt = { ...chatgpt, apiKey: "fresh" };
    return Promise.resolve(true);
  });
  const context = contextWith({ configs: () => [chatgpt, google], refresh });

  await call(models.list, undefined, { context });

  expect(refresh).toHaveBeenCalledExactlyOnceWith("c");
  expect(mocks.fetchModels).toHaveBeenCalledExactlyOnceWith(
    [{ ...chatgpt, apiKey: "fresh" }, google],
    expect.anything(),
  );
});

it("lists the image models of only the connections that make images, with each failure and each one's first pick", async () => {
  mocks.listImageModels.mockImplementation(({ type }: { type: string }) =>
    Promise.resolve(
      type === "google"
        ? { ok: true, value: [banana] }
        : { error: new Error("offline"), ok: false },
    ),
  );
  const context = contextWith({
    configs: () => [claude, openRouter, google],
  });

  const listed = await call(imageModels.list, undefined, { context });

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
    errors: [
      {
        config: { id: "o", type: "openrouter" },
        message: "offline",
        reason: "unknown",
      },
    ],
    models: [banana],
  });
});

it("streams the image models known without reading before the fresh list, and waits when OpenRouter's was never read", async () => {
  // OpenRouter's catalog never answers; Google's list is kept in the app.
  mocks.listImageModels.mockImplementation(({ type }: { type: string }) =>
    type === "openrouter"
      ? new Promise(() => {})
      : Promise.resolve({ ok: true, value: [banana] }),
  );
  const streamWith = async (cached: unknown[] | undefined) => {
    const context = contextWith({
      configs: () => [openRouter, google],
      imageCache: () => cached,
    });
    return call(imageModels.live.list, undefined, {
      context,
      signal: new AbortController().signal,
    });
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

describe("a connection whose list failed", () => {
  const key = {
    apiKey: "revoked",
    cacheIdentifier: "k",
    id: "k",
    type: "anthropic",
  } as unknown as AIGatewayProviderConfig.Type; // Its id and secret are branded.
  const failure = {
    config: { id: "k", type: "anthropic" },
    message: "no",
    reason: "refused",
  };

  /** The first list a new subscription gives, which asks no provider. */
  async function firstListed(context: WorkspaceRPCContext) {
    const abort = new AbortController();
    const stream = await call(models.live.list, undefined, {
      context,
      signal: abort.signal,
    });
    const { value } = await stream.next();
    abort.abort();
    await stream.return?.();
    return value;
  }

  it("stays failed, with none of its last listed models, while it is asked again, until its key changes", async () => {
    let config = key;
    const context = contextWith({
      configs: () => [config],
      modelCache: () => [cachedModel],
    });
    mocks.fetchModels.mockResolvedValue([{ error: failure, ok: false }]);
    await call(models.list, undefined, { context });

    expect(await firstListed(context)).toMatchObject({
      connections: [{ id: "k", isLoading: true }],
      errors: [failure],
      models: [],
    });

    config = { ...key, apiKey: "replaced" };
    expect(await firstListed(context)).toMatchObject({
      errors: [],
      models: [{ uri: cachedModel.uri }],
    });
  });

  it("lists its models again once it answers", async () => {
    const context = contextWith({
      configs: () => [key],
      modelCache: () => [cachedModel],
    });
    mocks.fetchModels.mockResolvedValueOnce([{ error: failure, ok: false }]);
    await call(models.list, undefined, { context });
    mocks.fetchModels.mockResolvedValueOnce([
      { ok: true, value: [cachedModel] },
    ]);
    await call(models.list, undefined, { context });

    expect(await firstListed(context)).toMatchObject({
      errors: [],
      models: [{ uri: cachedModel.uri }],
    });
  });
});

it("lists a connection just added as loading while its provider is asked", async () => {
  let configs = [claude];
  const context = contextWith({
    configs: () => configs,
    modelCache: (identifier) =>
      identifier === claude.cacheIdentifier ? [cachedModel] : undefined,
  });
  mocks.fetchModels.mockResolvedValue([{ ok: true, value: [cachedModel] }]);
  const abort = new AbortController();
  const stream = await call(models.live.list, undefined, {
    context,
    signal: abort.signal,
  });
  await stream.next();
  await stream.next();

  configs = [claude, google];
  mocks.fetchModels.mockReturnValue(new Promise(() => {}));
  const next = stream.next();
  publisher.publish("models.changed", null);

  expect((await next).value).toMatchObject({
    connections: [{ id: "claude-account" }, { id: "g", isLoading: true }],
    models: [{ uri: cachedModel.uri }],
  });
  abort.abort();
});
