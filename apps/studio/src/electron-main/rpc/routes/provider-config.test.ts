import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/electron";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  AIProviderConfigIdSchema,
} from "@instrument-org/shared";
import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { KEYS_NOT_SAVABLE } from "@/electron-main/lib/key-file";

import { getProviderConfigsStore } from "../../stores/workspace/provider-configs";
import { type InitialRPCContext } from "../context";
import { providerConfig } from "./provider-config";

const mocks = vi.hoisted(() => ({
  canSaveKeys: true,
  configs: [] as AIGatewayProviderConfig.Type[],
  forgetImageModelOf: vi.fn(),
  forgetVideoModelOf: vi.fn(),
  grokPlanSwitchedOnHere: vi.fn(() => Promise.resolve()),
  setProviderConfigEnabled: vi.fn(),
  verifyAPIKey: vi.fn(),
}));

vi.mock("@/electron-main/auth/server", () => ({
  startAuthCallbackServer: vi.fn(),
}));
vi.mock("@/electron-main/lib/openrouter-connect", () => ({
  cancelOpenRouterConnect: vi.fn(),
  connectOpenRouter: vi.fn(),
}));
vi.mock("@/electron-main/lib/set-default-model", () => ({
  setDefaultModel: vi.fn(),
}));
vi.mock("@/electron-main/lib/image-model", () => ({
  forgetImageModelOf: mocks.forgetImageModelOf,
}));
vi.mock("@/electron-main/lib/video-model", () => ({
  forgetVideoModelOf: mocks.forgetVideoModelOf,
}));
vi.mock("@/electron-main/lib/actions", () => ({
  recordPersonAction: vi.fn(),
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("@/electron-main/lib/key-file", () => ({
  canSaveKeys: () => mocks.canSaveKeys,
  KEYS_NOT_SAVABLE: "The keyring isn’t available.",
}));
vi.mock("@/electron-main/rpc/base", () => ({
  base: os.errors({ FETCH_FAILED: {}, NOT_FOUND: {}, VALIDATION_ERROR: {} }),
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAIProviderConfigs: () => mocks.configs,
  getAllAIProviderConfigs: () => mocks.configs,
}));
vi.mock("../../stores/workspace/provider-configs", () => ({
  getDisabledProviderConfigIds: () => new Set(),
  getProviderConfigsStore: vi.fn(),
  setProviderConfigEnabled: mocks.setProviderConfigEnabled,
}));
vi.mock(
  import("@instrument-org/ai-gateway/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    verifyAPIKey: mocks.verifyAPIKey,
  }),
);
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({
    internal: {
      appConnections: { grokPlanSwitchedOnHere: mocks.grokPlanSwitchedOnHere },
    },
  }),
}));

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

const config = (id: string, type: "grok-account" | "openai") => ({
  apiKey: "key",
  cacheIdentifier: id,
  id: AIProviderConfigIdSchema.parse(id),
  type,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canSaveKeys = true;
  mocks.configs = [config("g1", "grok-account"), config("k1", "openai")];
});

describe("providerConfig.setEnabled", () => {
  it("tells X a Grok plan is back once a Grok account is enabled", async () => {
    await call(
      providerConfig.setEnabled,
      { enabled: true, id: AIProviderConfigIdSchema.parse("g1") },
      options,
    );

    expect(mocks.setProviderConfigEnabled).toHaveBeenCalledWith("g1", true);
    expect(mocks.grokPlanSwitchedOnHere).toHaveBeenCalledOnce();
  });

  it("tells X nothing for another provider, or a Grok account disabled", async () => {
    await call(
      providerConfig.setEnabled,
      { enabled: true, id: AIProviderConfigIdSchema.parse("k1") },
      options,
    );
    await call(
      providerConfig.setEnabled,
      { enabled: false, id: AIProviderConfigIdSchema.parse("g1") },
      options,
    );

    expect(mocks.grokPlanSwitchedOnHere).not.toHaveBeenCalled();
  });
});

describe("providerConfig.remove", () => {
  it("clears an image and a video model on the connection removed", async () => {
    const set = vi.fn();
    vi.mocked(getProviderConfigsStore).mockReturnValue({
      get: () => mocks.configs,
      set,
    } as unknown as ReturnType<typeof getProviderConfigsStore>);

    await call(
      providerConfig.remove,
      { id: AIProviderConfigIdSchema.parse("k1") },
      options,
    );

    expect(set).toHaveBeenCalledWith("providers", [
      config("g1", "grok-account"),
    ]);
    for (const forget of [mocks.forgetImageModelOf, mocks.forgetVideoModelOf]) {
      expect(forget).toHaveBeenCalledWith(config("k1", "openai"));
    }
  });
});

describe("providerConfig.create", () => {
  it("refuses a key there is no keyring to save, saying so, and stores nothing", async () => {
    const set = vi.fn();
    vi.mocked(getProviderConfigsStore).mockReturnValue({
      get: () => [],
      set,
    } as unknown as ReturnType<typeof getProviderConfigsStore>);
    mocks.canSaveKeys = false;

    await expect(
      call(
        providerConfig.create,
        {
          config: { apiKey: "sk-test", type: "openai" },
          skipValidation: true,
        },
        options,
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: KEYS_NOT_SAVABLE });
    expect(set).not.toHaveBeenCalled();
  });

  it("refuses OpenRouter before the browser opens", async () => {
    mocks.canSaveKeys = false;

    await expect(
      call(providerConfig.connectOpenRouter, {}, options),
    ).resolves.toEqual({ error: KEYS_NOT_SAVABLE, outcome: "failed" });
    expect(startAuthCallbackServer).not.toHaveBeenCalled();
  });
});

const storeWith = (providers: AIGatewayProviderConfig.Type[]) => {
  const set = vi.fn();
  vi.mocked(getProviderConfigsStore).mockReturnValue({
    get: () => providers,
    set,
  } as unknown as ReturnType<typeof getProviderConfigsStore>);
  return set;
};

describe("providerConfig.create while the list changes", () => {
  it("keeps a removal made while the new key was being checked", async () => {
    let saved: AIGatewayProviderConfig.Type[] = [
      config("k1", "openai"),
      config("k2", "openai"),
    ];
    vi.mocked(getProviderConfigsStore).mockReturnValue({
      get: () => saved,
      set: (_key: string, next: AIGatewayProviderConfig.Type[]) => {
        saved = next;
      },
    } as unknown as ReturnType<typeof getProviderConfigsStore>);
    mocks.verifyAPIKey.mockImplementation(async () => {
      await call(
        providerConfig.remove,
        { id: AIProviderConfigIdSchema.parse("k1") },
        options,
      );
      return { ok: true };
    });

    const { id } = await call(
      providerConfig.create,
      { config: { apiKey: "sk-new", displayName: "New", type: "openai" } },
      options,
    );

    expect(saved.map((each) => each.id)).toEqual(["k2", id]);
  });
});

describe("providerConfig.update", () => {
  const saved = {
    apiKey: "sk-old",
    cacheIdentifier: "cache-k1",
    displayName: "Work",
    id: AIProviderConfigIdSchema.parse("k1"),
    type: "openai" as const,
  };

  it("replaces a key in place once the provider accepts it", async () => {
    const set = storeWith([saved]);
    mocks.verifyAPIKey.mockResolvedValue({ ok: true });

    await call(
      providerConfig.update,
      { apiKey: " sk-new ", displayName: "Work", id: saved.id },
      options,
    );

    expect(mocks.verifyAPIKey).toHaveBeenCalledWith({
      ...saved,
      apiKey: "sk-new",
    });
    expect(set).toHaveBeenCalledWith("providers", [
      { ...saved, apiKey: "sk-new" },
    ]);
  });

  it("keeps the old key when the provider refuses the new one", async () => {
    const set = storeWith([saved]);
    mocks.verifyAPIKey.mockResolvedValue({
      error: new Error("Unable to verify OpenAI API key"),
      ok: false,
    });

    await expect(
      call(
        providerConfig.update,
        { apiKey: "sk-bad", displayName: "Work", id: saved.id },
        options,
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(set).not.toHaveBeenCalled();
  });

  it("renames without touching the key", async () => {
    const set = storeWith([saved]);

    await call(
      providerConfig.update,
      { displayName: "Home", id: saved.id },
      options,
    );

    expect(mocks.verifyAPIKey).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith("providers", [
      { ...saved, displayName: "Home" },
    ]);
  });
});

describe("providerConfig.list", () => {
  it("shows no key for a provider added without one", async () => {
    storeWith([
      {
        apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
        baseURL: "http://127.0.0.1:8080/v1",
        cacheIdentifier: "cache-c1",
        id: AIProviderConfigIdSchema.parse("c1"),
        type: "openai-compatible",
      },
    ]);

    const [listed] = await call(providerConfig.list, undefined, options);

    expect(listed?.maskedApiKey).toBe("");
  });
});
