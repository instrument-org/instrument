import {
  AIGatewayModel,
  AIGatewayModelURI,
  AIGatewayProviderConfig,
  aiGatewayApp,
} from "@instrument-org/ai-gateway";
import { AI_GATEWAY_API_PATH } from "@instrument-org/shared";
import { MessageChannel } from "node:worker_threads";
import { call } from "@orpc/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { aiGatewayFetchOf } from "../../../logic/ai-gateway";
import { type WorkspaceRPCContext } from "../../../rpc/base";
import { WEB_SEARCH_CANCELED } from "../../../schemas/web-search";
import { type WorkspaceConfig } from "../../../types";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { createSnapshot, type Snapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { loadChatGPTAccounts } from "../../model-access/chatgpt-account";
import { loadProviderConnections } from "../../model-access/provider-connections";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import { configFromMain, mainClientOver, mainLinkOver, serveMain } from ".";
import { type MainState } from "../protocol";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

function channel(): MessageChannel {
  const made = new MessageChannel();
  channels.push(made);
  return made;
}

function providerConfig(apiKey: string) {
  return AIGatewayProviderConfig.Schema.parse({
    apiKey,
    cacheIdentifier: "openrouter-home",
    id: "openrouter-home",
    type: "openrouter",
  });
}

function model(name: string): AIGatewayModel.Type {
  const params = {
    provider: "openrouter" as const,
    providerConfigId: providerConfig("").id,
  };
  return AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: name,
    features: ["inputText", "outputText", "tools"],
    name,
    params,
    providerId: `anthropic/${name}`,
    providerName: "Anthropic",
    tags: [],
    uri: AIGatewayModelURI.fromModel({
      author: "anthropic",
      canonicalId: AIGatewayModel.CanonicalIdSchema.parse(name),
      params,
    }),
  });
}

/** Main's model connections and caches, noting what reached them. */
function makeConfig() {
  const told: unknown[] = [];
  const listed = [model("claude-sonnet")];
  let storedDefault = { modelURI: listed[0]?.uri };
  const config: Partial<WorkspaceConfig> = {
    accountState: {
      lastRead: () => "trial-ended",
      read: () => Promise.resolve("active"),
    },
    apps: createMemoryAppsConfig(),
    browser: getWorkspaceConfig().browser,
    captureException: (error: unknown) => {
      told.push({ captured: error });
    },
    getAIProviderConfigs: () => [providerConfig("expired-key")],
    getUser: () => Promise.resolve({ email: "sam@example.com", name: "Sam" }),
    hostedLimiter: {
      acquire: () => Promise.resolve({ lease: "lease-1" }),
      release: () => undefined,
    },
    imageModelCache: { read: () => undefined, write: () => undefined },
    imageModelURI: () => Promise.resolve(undefined),
    modelCache: {
      read: (cacheIdentifier) =>
        cacheIdentifier === "openrouter-home" ? listed : undefined,
      write: (cacheIdentifier, models) => {
        told.push({ modelCache: cacheIdentifier, models: models.length });
      },
    },
    modelRoutes: {
      read: () => ({ "openrouter:claude-sonnet": "openrouter-home" }),
      remember: (key, providerConfigId) => {
        told.push({ remember: key, providerConfigId });
      },
      unavailable: () => new Set(["chatgpt-signed-out"]),
    },
    storedDefaultModel: {
      read: () => storedDefault,
      save: (modelURI) => {
        storedDefault = { modelURI };
        told.push({ savedDefault: modelURI });
        return Promise.resolve();
      },
    },
    videoModelCache: { read: () => undefined, write: () => undefined },
    videoModelURI: () => Promise.resolve(undefined),
    platformSearchRequest: () => {
      told.push({ searchRequestAsked: true });
      return Promise.resolve({
        headers: { authorization: "Bearer account-token" },
        url: "https://api.example.com/search",
      });
    },
    webSearch: () => {
      told.push({ searchedInMain: true });
      return Promise.resolve(WEB_SEARCH_CANCELED);
    },
  };
  // Only the members above are reached.
  return { config: config as WorkspaceConfig, told };
}

/**
 * The host's config from main over a node MessageChannel, read from `state`
 * (a copy of its own where not given).
 */
function linked(
  config: WorkspaceConfig,
  {
    state = createSnapshot<MainState>("Main's state"),
  }: {
    state?: Snapshot<MainState>;
  } = {},
) {
  const toMain = channel();
  serveOnPort(serveMain(servicesOfConfig(config)), toMain.port2, {});
  const { client } = overPort(toMain.port1);
  state.set(mainStateOf(config));
  return {
    host: configFromMain({
      main: mainClientOver(mainLinkOver(client, () => undefined)),
      start: {
        canAnswerTabAsks: true,
        hasCamera: true,
        hasPersonHistory: true,
        hasWindow: true,
      },
      state,
    }),
    state,
  };
}

describe("the models service over a port", () => {
  it("reaches main's calls, and reads the connections, routes and caches from the host's copy of main's state", async () => {
    const { config, told } = makeConfig();
    const { host, state } = linked(config);

    expect(host.getAIProviderConfigs()).toEqual([
      providerConfig("expired-key"),
    ]);
    expect(host.modelRoutes?.read()).toEqual({
      "openrouter:claude-sonnet": "openrouter-home",
    });
    expect(host.modelRoutes?.unavailable()).toEqual(
      new Set(["chatgpt-signed-out"]),
    );
    expect(host.modelCache.read("openrouter-home")).toEqual([
      model("claude-sonnet"),
    ]);
    expect(host.modelCache.read("elsewhere")).toBeUndefined();

    state.update({ modelRoutes: { "openrouter:gpt": "openrouter-home" } });
    expect(host.modelRoutes?.read()).toEqual({
      "openrouter:gpt": "openrouter-home",
    });

    expect(host.storedDefaultModel?.read()).toEqual({
      modelURI: model("claude-sonnet").uri,
    });
    const saved = host.storedDefaultModel?.save(model("gpt").uri, {});
    expect(host.storedDefaultModel?.read()).toEqual({
      modelURI: model("gpt").uri,
    });
    await saved;
    expect(told).toContainEqual({ savedDefault: model("gpt").uri });
    expect(host.accountState?.lastRead()).toBe("trial-ended");
    expect(await host.accountState?.read()).toBe("active");
    expect(await host.getUser?.()).toEqual({
      email: "sam@example.com",
      name: "Sam",
    });
  });

  it("searches the web from the host, asking main only what the request is sent with", async () => {
    const { config, told } = makeConfig();
    const { host } = linked(config);
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ results: [] }));

    const result = await host.webSearch({
      input: { query: "tide tables" },
      sessionId: "session-1",
      signal: new AbortController().signal,
    });

    expect(result).toEqual({ data: { results: [] }, ok: true });
    expect(fetched).toHaveBeenCalledWith(
      "https://api.example.com/search",
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: "Bearer account-token",
        }),
      }),
    );
    expect(told).toEqual([{ searchRequestAsked: true }]);
    fetched.mockRestore();
  });

  it("writes a cache list and a route to the host's copy at once, and tells main", async () => {
    const { config, told } = makeConfig();
    const { host } = linked(config);
    const listed = [model("claude-opus")];

    host.modelCache.write("openrouter-work", listed);
    host.modelRoutes?.remember("openrouter:claude-opus", "openrouter-work");

    expect(host.modelCache.read("openrouter-work")).toEqual(listed);
    expect(host.modelRoutes?.read()).toEqual({
      "openrouter:claude-opus": "openrouter-work",
      "openrouter:claude-sonnet": "openrouter-home",
    });
    await vi.waitFor(() => {
      expect(told).toEqual([
        { modelCache: "openrouter-work", models: 1 },
        {
          providerConfigId: "openrouter-work",
          remember: "openrouter:claude-opus",
        },
      ]);
    });

    // An empty list is a cold cache, as main reads it.
    host.modelCache.write("openrouter-home", []);
    expect(host.modelCache.read("openrouter-home")).toBeUndefined();
  });

  it("tells main a list equal to the one it has at most once a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { config, told } = makeConfig();
      const { host } = linked(config);
      const listed = () => [model("claude-opus")];
      const sent = () =>
        told.filter((one) => Object.hasOwn(one as object, "modelCache"));

      host.modelCache.write("openrouter-work", listed());
      host.modelCache.write("openrouter-work", listed());
      // Main has this one in its cache already.
      host.modelCache.write("openrouter-home", [model("claude-sonnet")]);
      vi.setSystemTime(Date.now() + 23 * 60 * 60 * 1000);
      host.modelCache.write("openrouter-work", listed());
      await vi.waitFor(() => {
        expect(sent()).toEqual([
          { modelCache: "openrouter-work", models: 1 },
          { modelCache: "openrouter-home", models: 1 },
        ]);
      });

      vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
      host.modelCache.write("openrouter-work", listed());
      await vi.waitFor(() => {
        expect(sent()).toHaveLength(3);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the host's own model cache and route writes", () => {
  it("are read over main's pushes until main has applied them, then as main has them", async () => {
    const { config } = makeConfig();
    const state = createSnapshot<MainState>("Main's state");
    const listed = [model("claude-opus")];
    const elsewhere = [model("gpt")];
    // Main pushes the list it wrote before it answers; the route it
    // refuses comes to nothing.
    const { host } = linked(
      {
        ...config,
        modelCache: {
          ...config.modelCache,
          write: (cacheIdentifier, models) => {
            state.update({
              modelCache: {
                ...state.current().modelCache,
                [cacheIdentifier]: models,
              },
            });
          },
        },
        modelRoutes: {
          read: () => ({}),
          remember: () => {
            throw new Error("The route was refused");
          },
          unavailable: () => new Set(),
        },
      },
      { state },
    );

    host.modelCache.write("openrouter-work", listed);
    host.modelRoutes?.remember("openrouter:claude-opus", "openrouter-work");
    // Main pushes a list of its own before it has applied either.
    state.update({
      modelCache: { "openrouter-home": elsewhere },
      modelRoutes: {},
    });
    expect(host.modelCache.read("openrouter-home")).toEqual(elsewhere);
    expect(host.modelCache.read("openrouter-work")).toEqual(listed);
    expect(host.modelRoutes?.read()).toEqual({
      "openrouter:claude-opus": "openrouter-work",
    });

    await expect.poll(() => host.modelRoutes?.read()).toEqual({});
    expect(host.modelCache.read("openrouter-work")).toEqual(listed);
    expect(host.modelCache.read("openrouter-home")).toEqual(elsewhere);
  });
});

describe("a key saved in Settings", () => {
  it("is what the host's next model call reaches, before main has sealed it", async () => {
    const { config } = makeConfig();
    let sealed: (() => void) | undefined;
    const written = vi.fn();
    const { host } = linked({
      ...config,
      keyFiles: {
        canSave: () => Promise.resolve(true),
        read: () => Promise.resolve({ kind: "none" }),
        write: (_name, json) => {
          written(json);
          return new Promise((resolve) => {
            sealed = () => {
              resolve({ saved: true });
            };
          });
        },
      },
    });
    await loadProviderConnections(host.keyFiles);
    const routes = await import("../../../rpc/routes/provider-config");
    try {
      const created = call(
        routes.providerConfig.create,
        {
          config: { apiKey: "sk-or-new", type: "openrouter" },
          skipValidation: true,
        },
        {
          context: {
            workspaceConfig: { ...getWorkspaceConfig(), ...host },
          } as WorkspaceRPCContext,
        },
      );
      await vi.waitFor(() => {
        expect(written).toHaveBeenCalledOnce();
      });
      expect(host.getAIProviderConfigs().map(({ apiKey }) => apiKey)).toContain(
        "sk-or-new",
      );

      sealed?.();
      const { id } = await created;
      expect(host.getAIProviderConfigs().map((each) => each.id)).toContain(id);
    } finally {
      sealed?.();
      await loadProviderConnections(undefined);
    }
  });
});

describe("a ChatGPT token the API refuses", () => {
  it("is refreshed in the host and the request sent once more with the new one, main only sealing it", async () => {
    const tokenURL = "https://auth.openai.com/api/accounts/oauth/token";
    const sent: (null | string)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input, init) => {
        const request = new Request(input, init);
        if (request.url === tokenURL) {
          return Promise.resolve(
            Response.json({
              access_token: "access-new",
              expires_in: 3600,
              refresh_token: "refresh-new",
            }),
          );
        }
        const bearer = request.headers.get("authorization");
        sent.push(bearer);
        return Promise.resolve(
          bearer === "Bearer access-new"
            ? new Response("data: {}\n\n")
            : new Response("{}", { status: 401 }),
        );
      }),
    );
    const { config, told } = makeConfig();
    const sealed: string[] = [];
    const keyFiles: WorkspaceConfig["keyFiles"] = {
      canSave: () => Promise.resolve(true),
      read: (name) =>
        Promise.resolve(
          name === "chatgpt-account"
            ? {
                json: JSON.stringify({
                  registrations: {
                    "chatgpt-home": {
                      accessToken: "access-old",
                      addedAt: 1,
                      clientId: "client-1",
                      email: "sam@example.com",
                      // Far from expiring, so only the refusal refreshes it.
                      expiresAt: Date.now() + 3_600_000,
                      id: "chatgpt-home",
                      refreshToken: "refresh-old",
                      scopes: ["openid", "chatgpt.tokens.use.direct"],
                      subject: "user-1",
                    },
                  },
                }),
                kind: "read",
              }
            : { kind: "none" },
        ),
      write: (name, json) => {
        if (name === "chatgpt-account") {
          sealed.push(json);
        }
        return Promise.resolve({ saved: true });
      },
    };
    const { host } = linked({
      ...config,
      keyFiles,
      noteSignedOut: () => undefined,
    });
    await loadChatGPTAccounts(host);
    try {
      const gatewayFetch = aiGatewayFetchOf({
        aiGatewayApp,
        workspaceConfig: { ...host, appVersion: "1.0.0" },
      });

      const response = await gatewayFetch(
        `http://gateway${AI_GATEWAY_API_PATH}/providers/chatgpt-home/responses`,
        {
          body: JSON.stringify({ input: [], model: "m", stream: true }),
          method: "POST",
        },
      );

      expect(response.status).toBe(200);
      expect(sent).toEqual(["Bearer access-old", "Bearer access-new"]);
      expect(
        vi.mocked(fetch).mock.calls.map(([input]) => String(input)),
      ).toContain(tokenURL);
      await vi.waitFor(() => {
        expect(sealed.at(-1)).toContain("access-new");
      });
      expect(told).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      await loadChatGPTAccounts({});
    }
  });
});
