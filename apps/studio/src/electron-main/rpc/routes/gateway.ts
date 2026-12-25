import { liveRead } from "@instrument-org/workspace/electron";
import { captureFor } from "@/electron-main/lib/capture-server-exception";
import { refreshExpiredTokens } from "@/electron-main/lib/chatgpt-account";
import { claudeAccountStatusKnown } from "@/electron-main/lib/claude-account";
import { getAIProviderConfigs } from "@/electron-main/lib/get-ai-provider-configs";
import { refreshExpiredGrokTokens } from "@/electron-main/lib/grok-account";
import { holdVideoWake } from "@/electron-main/lib/video-provider-watch";
import { base } from "@/electron-main/rpc/base";
import { diskImageModelCache } from "@/electron-main/stores/machine/image-model-cache";
import { diskModelCache } from "@/electron-main/stores/machine/model-cache";
import { diskVideoModelCache } from "@/electron-main/stores/machine/video-model-cache";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";
import {
  AIGatewayImageModel,
  AIGatewayModel,
  AIGatewayModelURI,
  AIGatewayProviderConfig,
  AIGatewayVideoModel,
  fetchModelResultsForProviders,
  firstImageModelURI,
  firstVideoModelURI,
  listImageModels,
  listVideoModels,
  makesImages,
  makesVideo,
  modelChoicesFor,
  modelDetailsFor,
} from "@instrument-org/ai-gateway/electron";
import { eventIterator } from "@orpc/server";
import { Result } from "typescript-result";
import { z } from "zod";

import { publisher } from "../publisher";

const ListSchema = z.object({
  errors: z.array(
    z.object({
      config: AIGatewayProviderConfig.Schema.pick({
        displayName: true,
        id: true,
        type: true,
      }),
      message: z.string(),
    }),
  ),
  models: z.array(AIGatewayModel.Schema),
  /**
   * This computer's connections in the order added, and the routes it
   * settled on for models other computers chose: what `routeModel` reads,
   * so the composer reaches a stored model the way the send does.
   */
  connections: z.array(
    AIGatewayProviderConfig.Schema.pick({ id: true, type: true }),
  ),
  routes: z.record(z.string(), z.string()),
});

type ListErrors = z.output<typeof ListSchema>["errors"];

/** The models with what a person may choose about each, and their details card. */
function withChoices(models: AIGatewayModel.Type[]) {
  return models.map((model) => ({
    ...model,
    choices: modelChoicesFor(model),
    details: modelDetailsFor(model),
  }));
}

/** What the list says about this computer, beside the models. */
function routing(providers: AIGatewayProviderConfig.Type[]) {
  return {
    connections: providers.map(({ id, type }) => ({ id, type })),
    routes: { ...workspaceModelRoutes.read() },
  };
}

/** Where a failed model list is reported, as the workspace's own are. */
const captureException = captureFor("workspace");

/**
 * Every connection's models, fetched or cached. Read by the list and by its
 * live stream, whose own output validation is the only one it goes through.
 */
async function listModels(): Promise<z.output<typeof ListSchema>> {
  await Promise.all([
    refreshExpiredTokens(),
    refreshExpiredGrokTokens(),
    claudeAccountStatusKnown(),
  ]);
  const providers = getAIProviderConfigs();
  const modelsForProviders = await fetchModelResultsForProviders(providers, {
    captureException,
    modelCache: diskModelCache,
  });

  const errors: ListErrors = [];
  const models: AIGatewayModel.Type[] = [];

  for (const modelResults of modelsForProviders) {
    if (modelResults.ok) {
      models.push(...modelResults.value);
    } else {
      errors.push({
        config: modelResults.error.config,
        message: modelResults.error.message,
      });
    }
  }

  return {
    errors,
    models: withChoices(models),
    ...routing(providers),
  };
}

const list = base
  .errors({
    FETCH_ERROR: {},
    PARSE_ERROR: {},
  })
  .output(ListSchema)
  .handler(() => listModels());

const live = {
  list: base.output(eventIterator(ListSchema)).handler(async function* ({
    signal,
  }) {
    // Subscribed before anything is read, so a change that lands while the
    // cached or fresh list is on its way is read again rather than lost.
    const changes = [
      publisher.subscribe("provider-config.updated", { signal }),
      publisher.subscribe("session.apiBearerToken.updated", { signal }),
      publisher.subscribe("model-choices.updated", { signal }),
      publisher.subscribe("model-routes.updated", { signal }),
    ];

    // Claude's provider config depends on the CLI's first sign-in check.
    // Until it finishes, even a warm cache would omit the account's models.
    await claudeAccountStatusKnown();

    // Serve stale cached models while the fresh fetch runs.
    const providers = getAIProviderConfigs();
    const cachedModels = providers.flatMap(
      (config) => diskModelCache.read(config.cacheIdentifier) ?? [],
    );
    if (cachedModels.length > 0) {
      yield {
        errors: [],
        models: withChoices(cachedModels),
        ...routing(providers),
      };
    }

    // Fetch fresh data. fetchModelsForProvider writes to cache on success.
    yield* liveRead({
      changes,
      read: () => listModels(),
    });
  }),
};

const models = {
  list,
  live,
};

/**
 * The routes that list the models of the connections that make images, or
 * videos, for Settings › Image model and Settings › Video model.
 */
function mediaModelRoutes<Model extends Stored, Stored>({
  cached,
  firstURI,
  list: listModelsOf,
  makes,
  model,
}: {
  /**
   * A connection's last list where its models are read from a catalog,
   * undefined where that was never read, and "kept" where the app keeps them.
   */
  cached: (
    config: AIGatewayProviderConfig.Type,
  ) => "kept" | undefined | Model[];
  firstURI: (
    configs: AIGatewayProviderConfig.Type[],
  ) => AIGatewayModelURI.Type | undefined;
  list: (
    config: AIGatewayProviderConfig.Type,
  ) => Promise<Result<Model[], Error>>;
  makes: (type: AIGatewayProviderConfig.Type["type"]) => boolean;
  model: z.ZodType<Model, Stored>;
}) {
  const MediaListSchema = z.object({
    /** The connections that make it, in the order added. */
    connections: z.array(
      AIGatewayProviderConfig.Schema.pick({
        displayName: true,
        id: true,
        type: true,
      }).extend({
        /**
         * The model the app picks on this connection, which a connection
         * just added from the setting is set to.
         */
        firstModelURI: AIGatewayModelURI.Schema.optional(),
      }),
    ),
    errors: ListSchema.shape.errors,
    /**
     * Every connection's models, each with the URI that stores it as the
     * setting, whose `providerConfigId` names its connection.
     */
    models: z.array(model),
  });

  const connectionsOf = () =>
    getAIProviderConfigs().filter((config) => makes(config.type));

  const answer = (
    results: {
      config: AIGatewayProviderConfig.Type;
      result: Result<Model[], Error>;
    }[],
  ) => ({
    connections: results.map(({ config }) => ({
      displayName: config.displayName,
      firstModelURI: firstURI([config]),
      id: config.id,
      type: config.type,
    })),
    errors: results.flatMap(({ config, result }) =>
      result.ok
        ? []
        : [
            {
              config: {
                displayName: config.displayName,
                id: config.id,
                type: config.type,
              },
              message: result.error.message,
            },
          ],
    ),
    models: results.flatMap(({ result }) => (result.ok ? result.value : [])),
  });

  const read = async () => {
    await Promise.all([refreshExpiredTokens(), refreshExpiredGrokTokens()]);
    return answer(
      await Promise.all(
        connectionsOf().map(async (config) => ({
          config,
          result: await listModelsOf(config),
        })),
      ),
    );
  };

  /**
   * The models known without reading anything: each connection's kept list,
   * and a catalog's as last read. Undefined while one has never been read,
   * so the stream waits for the fresh list rather than show it missing.
   */
  const readCached = async () => {
    const results = [];
    for (const config of connectionsOf()) {
      const last = cached(config);
      if (last === undefined) {
        return undefined;
      }
      results.push({
        config,
        result: last === "kept" ? await listModelsOf(config) : Result.ok(last),
      });
    }
    return answer(results);
  };

  return {
    list: base.output(MediaListSchema).handler(() => read()),
    live: {
      list: base
        .output(eventIterator(MediaListSchema))
        .handler(async function* ({ signal }) {
          // Subscribed before anything is read, as the chat models' stream is.
          const changes = [
            publisher.subscribe("provider-config.updated", { signal }),
            publisher.subscribe("session.apiBearerToken.updated", { signal }),
          ];
          // Serve the lists known without reading while the fresh read runs.
          const known = await readCached();
          if (known) {
            yield known;
          }
          yield* liveRead({ changes, read: () => read() });
        }),
    },
  };
}

const imageModels = mediaModelRoutes({
  cached: ({ cacheIdentifier, type }) =>
    type === "openrouter" ? diskImageModelCache.read(cacheIdentifier) : "kept",
  firstURI: firstImageModelURI,
  list: (config) =>
    listImageModels(config, { cache: diskImageModelCache, captureException }),
  makes: makesImages,
  model: AIGatewayImageModel.Schema,
});

const videoModels = mediaModelRoutes({
  cached: ({ cacheIdentifier, type }) =>
    type === "openrouter" || type === "vercel"
      ? diskVideoModelCache.read(cacheIdentifier)
      : "kept",
  firstURI: firstVideoModelURI,
  list: (config) =>
    listVideoModels(config, { cache: diskVideoModelCache, captureException }),
  makes: makesVideo,
  model: AIGatewayVideoModel.Schema,
});

/**
 * Open for as long as a window asks which video provider and model to use:
 * chats waiting on a video wait for the answer (`holdVideoWake`). It ends with
 * the call, so a window that closes, reloads or crashes ends it too.
 */
const choosingVideoModel = base
  .output(eventIterator(z.object({ isHeld: z.literal(true) })))
  .handler(async function* ({ signal }) {
    const release = holdVideoWake();
    try {
      yield { isHeld: true as const };
      await new Promise<void>((resolve) => {
        if (!signal || signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            resolve();
          },
          { once: true },
        );
      });
    } finally {
      release();
    }
  });

export const gateway = {
  imageModels,
  models,
  videoModels: {
    ...videoModels,
    live: { ...videoModels.live, choosing: choosingVideoModel },
  },
};
