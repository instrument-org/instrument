import {
  AIGatewayModelURI,
  AIGatewayProviderConfig,
  aiGatewayApp,
} from "@instrument-org/ai-gateway";
import { AI_GATEWAY_API_PATH } from "@instrument-org/shared";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { call } from "@orpc/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { aiGatewayFetchOf } from "../../../logic/ai-gateway";
import { type WorkspaceRPCContext } from "../../../rpc/base";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../../schemas/paths";
import { WEB_SEARCH_CANCELED } from "../../../schemas/web-search";
import { createSnapshot, type Snapshot } from "../../snapshot";
import { loadChatGPTAccounts } from "../../model-access/chatgpt-account";
import { type ModelAccess } from "../../model-access/model-access";
import { loadModelRoutes } from "../../model-access/model-routes";
import { loadProviderConnections } from "../../model-access/provider-connections";
import { loadModelPicks, modelPicks } from "../../settings/model-picks";
import { closeHeldStores } from "../../synced-store/held-stores";
import { workspacePlaces } from "../../workspace-places";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import {
  mainServicesOf,
  standInMain,
} from "../../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver, servicesFromMain } from ".";
import { serveMain } from "./serve-main";
import { type HostServices, type MainState } from "../protocol";
import { NO_MODELS } from "../../../test/helpers/no-models";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";
import { createMockServices } from "../../../test/helpers/mock-services";
import { withTempDir } from "../../../test/helpers/temp-dir";
import { usePlaces } from "../../../test/helpers/use-places";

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

/** Main's model connections and the routes it keeps, noting what reached them. */
function makeMain() {
  const told: unknown[] = [];
  const models: ModelAccess = {
    ...NO_MODELS,
    accountState: {
      lastRead: () => ({ state: "trial-ended", tier: "free" }),
      read: () => Promise.resolve("active"),
    },
    getAIProviderConfigs: () => [providerConfig("expired-key")],
    getUser: () => Promise.resolve({ email: "sam@example.com", name: "Sam" }),
    modelRoutes: {
      read: () => ({}),
      remember: () => undefined,
      unavailable: () => new Set(["chatgpt-signed-out"]),
    },
    storedModelRoutes: {
      read: () =>
        Promise.resolve({ "openrouter:claude-sonnet": "openrouter-home" }),
      remember: (key, providerConfigId) => {
        told.push({ remember: key, providerConfigId });
      },
    },
    platformSearchRequest: () => {
      told.push({ searchRequestAsked: true });
      return Promise.resolve({
        headers: { authorization: "Bearer account-token" },
        url: "https://api.example.com/search",
      });
    },
  };
  const main = standInMain({
    hosted: {
      webSearch: () => {
        told.push({ searchedInMain: true });
        return Promise.resolve(WEB_SEARCH_CANCELED);
      },
    },
    models,
    telemetry: {
      captureException: (error) => {
        told.push({ captured: error });
      },
    },
  });
  return { main, told };
}

/**
 * The host's services from main over a node MessageChannel, read from `state`
 * (a copy of its own where not given).
 */
function linked(
  main: HostServices,
  {
    state = createSnapshot<MainState>("Main's state"),
  }: {
    state?: Snapshot<MainState>;
  } = {},
) {
  const toMain = channel();
  serveOnPort(serveMain(mainServicesOf(main)), toMain.port2, {});
  const { client } = overPort(toMain.port1);
  state.set(mainStateOf(main));
  return {
    host: servicesFromMain({
      main: mainClientOver(mainLinkOver(client, () => undefined)),
      modelCaches: NOOP_MODEL_CACHES,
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
  it("reaches main's calls, and reads the connections from the host's copy of main's state", async () => {
    const { main } = makeMain();
    const { host } = linked(main);

    expect(host.models.getAIProviderConfigs()).toEqual([
      providerConfig("expired-key"),
    ]);
    expect(host.models.modelRoutes?.unavailable()).toEqual(
      new Set(["chatgpt-signed-out"]),
    );

    expect(host.models.accountState?.lastRead()).toEqual({
      state: "trial-ended",
      tier: "free",
    });
    expect(await host.models.accountState?.read()).toBe("active");
    expect(await host.models.getUser?.()).toEqual({
      email: "sam@example.com",
      name: "Sam",
    });
  });

  it("says who a Claude account is alike on every computer, without its address", () => {
    const printsOn = (
      accounts: MainState["claudeAccountIdentities"],
    ): Readonly<Record<string, string>> => {
      const state = createSnapshot<MainState>("Main's state");
      const { main } = makeMain();
      const { host } = linked(main, { state });
      state.set({ ...mainStateOf(main), claudeAccountIdentities: accounts });
      return host.models.accountFingerprints?.() ?? {};
    };
    const email = "sam@finchmail.example";
    const desk = printsOn({ "claude-account": { email, orgId: "org-1" } });
    const laptop = printsOn({
      "claude-account": { email, orgId: "org-2" },
      "claude-account-a": { email: "Sam@finchmail.example", orgId: "org-1" },
    });

    expect(laptop["claude-account-a"]).toBe(desk["claude-account"]);
    expect(laptop["claude-account"]).not.toBe(desk["claude-account"]);
    expect(desk["claude-account"]).toMatch(/^[\da-f]{16}$/);
  });

  it("adds the accounts the host keeps: one signed out is unavailable, and one signed in is who the person is where main has nobody", async () => {
    const account = (id: string, session: object) => ({
      [id]: {
        addedAt: 1,
        clientId: "client-1",
        email: `${id}@example.com`,
        expiresAt: Date.now() + 86_400_000,
        id,
        scopes: ["openid", "chatgpt.tokens.use.direct"],
        subject: id,
        ...session,
      },
    });
    const { main } = makeMain();
    const { host } = linked({
      ...main,
      models: {
        ...main.models,
        getUser: () => Promise.resolve(undefined),
        keyFiles: {
          canSave: () => Promise.resolve(true),
          read: () =>
            Promise.resolve({
              json: JSON.stringify({
                registrations: {
                  ...account("ended", {}),
                  ...account("home", {
                    accessToken: "access",
                    refreshToken: "refresh",
                  }),
                },
              }),
              kind: "read",
            }),
          write: () => Promise.resolve({ saved: true }),
        },
      },
    });
    await loadChatGPTAccounts(host.models);
    try {
      expect(host.models.modelRoutes?.unavailable()).toEqual(
        new Set(["chatgpt-signed-out", "ended"]),
      );
      expect(await host.models.getUser?.()).toEqual({
        email: "home@example.com",
      });
    } finally {
      await loadChatGPTAccounts({});
    }
  });

  it("searches the web from the host, asking main only what the request is sent with", async () => {
    const { main, told } = makeMain();
    const { host } = linked(main);
    const fetched = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ results: [] }));

    const result = await host.hosted.webSearch({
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

  it("reads the routes from main once a run, and remembers one in the host at once, telling main to keep it", async () => {
    const { main, told } = makeMain();
    const { host } = linked(main);
    await loadModelRoutes(host.models.storedModelRoutes, console);
    try {
      expect(host.models.modelRoutes?.read()).toEqual({
        "openrouter:claude-sonnet": "openrouter-home",
      });

      host.models.modelRoutes?.remember(
        "openrouter:claude-opus",
        "openrouter-work",
      );
      host.models.modelRoutes?.remember(
        "openrouter:claude-opus",
        "openrouter-work",
      );

      expect(host.models.modelRoutes?.read()).toEqual({
        "openrouter:claude-opus": "openrouter-work",
        "openrouter:claude-sonnet": "openrouter-home",
      });
      await vi.waitFor(() => {
        expect(told).toEqual([
          {
            providerConfigId: "openrouter-work",
            remember: "openrouter:claude-opus",
          },
        ]);
      });
    } finally {
      await loadModelRoutes(undefined, console);
    }
  });
});

describe("the models used where no one names one", () => {
  const root = withTempDir("models-from-main");
  afterEach(async () => {
    modelPicks().stop();
    await closeHeldStores();
  });

  it("answers the default, image and video model picked on this computer", async () => {
    const at = (name: string) => path.join(root.path, name);
    usePlaces({
      rootDir: WorkspaceDirSchema.parse(at("workspace")),
      workspaceMachineDir: AbsolutePathSchema.parse(at("machine")),
    });
    await loadModelPicks(workspacePlaces());
    const uri = (model: string) =>
      AIGatewayModelURI.Schema.parse(
        `${model}?provider=openrouter&providerConfigId=openrouter-home`,
      );
    const picked = {
      "chat-model": uri("anthropic/claude-sonnet-5"),
      "image-model": uri("x-ai/grok-imagine-image-2.0"),
      "video-model": uri("google/veo-4"),
    } as const;
    for (const kind of ["chat-model", "image-model", "video-model"] as const) {
      await modelPicks().pick(kind, { by: "person", model: picked[kind] });
    }
    const { models } = linked(makeMain().main).host;

    expect({
      "chat-model": await models.defaultModelURI?.(),
      "image-model": await models.imageModelURI?.(),
      "video-model": await models.videoModelURI?.(),
    }).toEqual(picked);
  });
});

describe("a key saved in Settings", () => {
  it("is what the host's next model call reaches once main has sealed it, and not before", async () => {
    const { main } = makeMain();
    let sealed: (() => void) | undefined;
    const written = vi.fn();
    const { host } = linked({
      ...main,
      models: {
        ...main.models,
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
      },
    });
    await loadProviderConnections(host.models.keyFiles);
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
            services: createMockServices({ models: host.models }),
          } as WorkspaceRPCContext,
        },
      );
      await vi.waitFor(() => {
        expect(written).toHaveBeenCalledOnce();
      });
      const keys = () =>
        host.models.getAIProviderConfigs().map(({ apiKey }) => apiKey);
      expect(keys()).not.toContain("sk-or-new");

      sealed?.();
      await created;
      expect(keys()).toContain("sk-or-new");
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
    const { main, told } = makeMain();
    const sealed: string[] = [];
    const keyFiles: ModelAccess["keyFiles"] = {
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
    const { host } = linked({ ...main, models: { ...main.models, keyFiles } });
    await loadChatGPTAccounts(host.models);
    try {
      const gatewayFetch = aiGatewayFetchOf({
        aiGatewayApp,
        models: host.models,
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
