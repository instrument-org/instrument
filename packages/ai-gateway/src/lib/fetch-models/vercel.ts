import ms from "ms";
import { unique } from "radashi";
import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { createResultCache } from "../cache";
import { TypedError } from "../errors";
import { featuresByModelId } from "../get-model-features";
import { getProviderMetadata } from "../providers/metadata";
import { listedModels, type OnDropped, readModels } from "./read-models";

// Unlike the other providers, Vercel model fetching goes through the AI SDK
// gateway (not fetchJson), whose getAvailableModels() takes no abort signal.
// Bound it with a timeout race so a hanging gateway fails fast and falls back
// to the disk cache instead of blocking startup.
const MODELS_FETCH_TIMEOUT = ms("15 seconds");

const modelsCache = createResultCache<AIGatewayModel.Type[]>();

const ModelSchema = z.object({
  id: z.string(),
  modelType: z.string().nullish(),
  name: z.string(),
  // The one version of the language model interface the gateway client speaks.
  specification: z.object({ specificationVersion: z.literal("v4") }),
});

export function fetchModelsForVercel(
  config: AIGatewayProviderConfig.Type,
  onDropped?: OnDropped,
) {
  return Result.gen(function* () {
    const metadata = getProviderMetadata(config.type);
    const cacheKey = `vercel-models-${config.apiKey}`;
    const cachedModels = modelsCache.get(cacheKey);

    if (cachedModels !== undefined) {
      return cachedModels;
    }

    // The gateway client checks its list whole, so it is handed an empty one,
    // and the models it asked for are read here one at a time.
    let answer: unknown;
    yield* Result.try(
      async () => {
        // Loaded here, so main, which lists models without calling one,
        // loads none of the AI SDK at startup.
        const { createGateway } = await import("@ai-sdk/gateway");
        return await withTimeout(
          createGateway({
            apiKey: config.apiKey,
            fetch: async (input, init) => {
              const response = await fetch(input, init);
              if (!response.ok) {
                return response;
              }
              answer = await response.json();
              return Response.json({ models: [] });
            },
          }).getAvailableModels(),
          "Fetching models from Vercel AI Gateway timed out",
        );
      },
      (error) =>
        new TypedError.Fetch("Fetching models from Vercel AI Gateway failed", {
          cause: error,
        }),
    );

    const listed = yield* listedModels(answer, "models", config);
    const models = yield* readModels({
      config,
      listed,
      onDropped,
      schema: ModelSchema,
      toModel: (model) => {
        // The gateway lists embedding/image/video models alongside
        // language ones. Only language models can use tools, so skip the rest
        // rather than surfacing them as falsely tool-capable chat models. Entries
        // with no modelType are treated as language to preserve prior behavior.
        if (model.modelType && model.modelType !== "language") {
          return undefined;
        }

        const providerId = AIGatewayModel.ProviderIdSchema.parse(model.id);
        const [author, modelId] = providerId.split("/");
        if (!author || !modelId) {
          throw new Error(`Invalid model ID for vercel: ${model.id}`);
        }

        const canonicalModelId =
          AIGatewayModel.CanonicalIdSchema.parse(modelId);
        const byId = featuresByModelId(canonicalModelId);
        let { features } = byId;

        if (model.modelType === "language") {
          features = unique([...features, "tools", "inputText", "outputText"]);
        }

        const params = { provider: config.type, providerConfigId: config.id };

        return addHeuristicTags(
          {
            author,
            canonicalId: canonicalModelId,
            ...byId,
            features,
            name: model.name,
            params,
            providerId,
            providerName: config.displayName ?? metadata.name,
            tags: [],
            uri: AIGatewayModelURI.fromModel({
              author,
              canonicalId: canonicalModelId,
              params,
            }),
          },
          config,
        );
      },
    });

    modelsCache.set(cacheKey, models);
    return models;
  });
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message));
    }, MODELS_FETCH_TIMEOUT);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
