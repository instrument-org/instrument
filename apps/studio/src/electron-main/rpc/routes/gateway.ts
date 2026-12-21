import { liveRead } from "@instrument-org/workspace/electron";
import { refreshExpiredTokens } from "@/electron-main/lib/chatgpt-account";
import { claudeAccountStatusKnown } from "@/electron-main/lib/claude-account";
import { refreshExpiredGrokTokens } from "@/electron-main/lib/grok-account";
import { base } from "@/electron-main/rpc/base";
import { type InitialRPCContext } from "@/electron-main/rpc/context";
import {
  AIGatewayImageModel,
  AIGatewayModel,
  AIGatewayModelURI,
  AIGatewayProviderConfig,
  fetchModelResultsForProviders,
  firstImageModelURI,
  listImageModels,
  makesImages,
  modelChoicesFor,
  modelDetailsFor,
  type ModelRoutes,
} from "@instrument-org/ai-gateway";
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
function routing(
  providers: AIGatewayProviderConfig.Type[],
  routes: ModelRoutes | undefined,
) {
  return {
    connections: providers.map(({ id, type }) => ({ id, type })),
    routes: { ...routes?.read() },
  };
}

/**
 * Every connection's models, fetched or cached. Read by the list and by its
 * live stream, whose own output validation is the only one it goes through.
 */
async function listModels(
  context: InitialRPCContext,
): Promise<z.output<typeof ListSchema>> {
  await Promise.all([
    refreshExpiredTokens(),
    refreshExpiredGrokTokens(),
    claudeAccountStatusKnown(),
  ]);
  const providers = context.workspaceConfig.getAIProviderConfigs();
  const modelsForProviders = await fetchModelResultsForProviders(providers, {
    captureException: context.workspaceConfig.captureException,
    modelCache: context.workspaceConfig.modelCache,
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
    ...routing(providers, context.workspaceConfig.modelRoutes),
  };
}

const list = base
  .errors({
    FETCH_ERROR: {},
    PARSE_ERROR: {},
  })
  .output(ListSchema)
  .handler(({ context }) => listModels(context));

const live = {
  list: base.output(eventIterator(ListSchema)).handler(async function* ({
    context,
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
    const providers = context.workspaceConfig.getAIProviderConfigs();
    const cachedModels = providers.flatMap(
      (config) =>
        context.workspaceConfig.modelCache.read(config.cacheIdentifier) ?? [],
    );
    if (cachedModels.length > 0) {
      yield {
        errors: [],
        models: withChoices(cachedModels),
        ...routing(providers, context.workspaceConfig.modelRoutes),
      };
    }

    // Fetch fresh data. fetchModelsForProvider writes to cache on success.
    yield* liveRead({
      changes,
      read: () => listModels(context),
    });
  }),
};

const models = {
  list,
  live,
};

const ImageListSchema = z.object({
  /** The connections that make images, in the order added. */
  connections: z.array(
    AIGatewayProviderConfig.Schema.pick({
      displayName: true,
      id: true,
      type: true,
    }).extend({
      /**
       * The model the app picks on this connection, which a connection just
       * added from Settings › Image model is set to.
       */
      firstModelURI: AIGatewayModelURI.Schema.optional(),
    }),
  ),
  errors: ListSchema.shape.errors,
  /**
   * Every connection's image models, each with the URI that stores it as the
   * image model, whose `providerConfigId` names its connection.
   */
  models: z.array(AIGatewayImageModel.Schema),
});

/** This computer's connections that make images, in the order added. */
function imageConnections(context: InitialRPCContext) {
  return context.workspaceConfig
    .getAIProviderConfigs()
    .filter((config) => makesImages(config.type));
}

/** Every connection's image models, for Settings › Image model. */
async function listImageModelsOfConnections(
  context: InitialRPCContext,
): Promise<z.output<typeof ImageListSchema>> {
  await Promise.all([refreshExpiredTokens(), refreshExpiredGrokTokens()]);
  const providers = imageConnections(context);
  const results = await Promise.all(
    providers.map(async (config) => ({
      config,
      result: await listImageModels(config, {
        captureException: context.workspaceConfig.captureException,
        imageModelCache: context.workspaceConfig.imageModelCache,
      }),
    })),
  );
  return imageList(providers, results);
}

/**
 * The image models known without reading anything: each connection's kept
 * list, and OpenRouter's as last read. Undefined while OpenRouter's has never
 * been read, so the stream waits for the fresh list rather than show it
 * missing.
 */
async function cachedImageModelsOfConnections(
  context: InitialRPCContext,
): Promise<z.output<typeof ImageListSchema> | undefined> {
  const providers = imageConnections(context);
  const results = [];
  for (const config of providers) {
    if (config.type === "openrouter") {
      const cached = context.workspaceConfig.imageModelCache?.read(
        config.cacheIdentifier,
      );
      if (!cached) {
        return undefined;
      }
      results.push({ config, result: Result.ok(cached) });
    } else {
      results.push({ config, result: await listImageModels(config) });
    }
  }
  return imageList(providers, results);
}

function imageList(
  providers: AIGatewayProviderConfig.Type[],
  results: {
    config: AIGatewayProviderConfig.Type;
    result: Awaited<ReturnType<typeof listImageModels>>;
  }[],
): z.output<typeof ImageListSchema> {
  return {
    connections: providers.map((config) => ({
      displayName: config.displayName,
      firstModelURI: firstImageModelURI([config]),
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
  };
}

const imageModels = {
  list: base
    .output(ImageListSchema)
    .handler(({ context }) => listImageModelsOfConnections(context)),
  live: {
    list: base.output(eventIterator(ImageListSchema)).handler(async function* ({
      context,
      signal,
    }) {
      // Subscribed before anything is read, as the chat models' stream is.
      const changes = [
        publisher.subscribe("provider-config.updated", { signal }),
        publisher.subscribe("session.apiBearerToken.updated", { signal }),
      ];
      // Serve the lists known without reading while the fresh read runs.
      const cached = await cachedImageModelsOfConnections(context);
      if (cached) {
        yield cached;
      }
      yield* liveRead({
        changes,
        read: () => listImageModelsOfConnections(context),
      });
    }),
  },
};

export const gateway = {
  imageModels,
  models,
};
