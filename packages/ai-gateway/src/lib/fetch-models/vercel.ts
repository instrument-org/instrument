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

// The gateway's list as it sent it, by key: what is made of it names the
// connection, which a key removed and added again is a new one of.
const listsCache = createResultCache<unknown[]>();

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
    const kept = listsCache.get(cacheKey);
    const listed =
      kept ?? (yield* listedModels(yield* fetchList(config), "models", config));
    const models = yield* readModels({
      config,
      listed,
      // Told when the list came, not each time it is read again.
      onDropped: kept ? undefined : onDropped,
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

    listsCache.set(cacheKey, listed);
    return models;
  });
}

/** The gateway's answer for the connection's key, as it sent it. */
function fetchList(config: AIGatewayProviderConfig.Type) {
  return Result.try(
    async () => {
      // Loaded here, so main, which lists models without calling one,
      // loads none of the AI SDK at startup.
      const { createGateway } = await import("@ai-sdk/gateway");
      // The gateway client checks its list whole, so it is handed an empty
      // one, and the models it asked for are read one at a time.
      let answer: unknown;
      await withTimeout(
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
      return answer;
    },
    (error) =>
      new TypedError.Fetch("Fetching models from Vercel AI Gateway failed", {
        cause: error,
      }),
  );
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
