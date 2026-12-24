import type { GatewayModelEntry } from "@ai-sdk/gateway";
import ms from "ms";
import { unique } from "radashi";
import { Result } from "typescript-result";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { createResultCache } from "../cache";
import { TypedError } from "../errors";
import { featuresByModelId } from "../get-model-features";
import { getProviderMetadata } from "../providers/metadata";

// Unlike the other providers, Vercel model fetching goes through the AI SDK
// gateway (not fetchJson), whose getAvailableModels() takes no abort signal.
// Bound it with a timeout race so a hanging gateway fails fast and falls back
// to the disk cache instead of blocking startup.
const MODELS_FETCH_TIMEOUT = ms("15 seconds");

// The gateway's list as it sent it, by key: what is made of it names the
// connection, which a key removed and added again is a new one of.
const listsCache = createResultCache<{ models: GatewayModelEntry[] }>();

export function fetchModelsForVercel(config: AIGatewayProviderConfig.Type) {
  return Result.gen(function* () {
    const metadata = getProviderMetadata(config.type);
    const cacheKey = `vercel-models-${config.apiKey}`;
    const { models } =
      listsCache.get(cacheKey) ?? (yield* fetchList(config, cacheKey));

    const validModels: AIGatewayModel.Type[] = [];

    for (const model of models) {
      // The gateway lists embedding/image/video models alongside
      // language ones. Only language models can use tools, so skip the rest
      // rather than surfacing them as falsely tool-capable chat models. Entries
      // with no modelType are treated as language to preserve prior behavior.
      if (model.modelType && model.modelType !== "language") {
        continue;
      }

      const providerId = AIGatewayModel.ProviderIdSchema.parse(model.id);
      const [author, modelId] = providerId.split("/");
      // One the list names oddly is left out, and the rest still listed.
      if (!author || !modelId) {
        continue;
      }

      const canonicalModelId = AIGatewayModel.CanonicalIdSchema.parse(modelId);
      const byId = featuresByModelId(canonicalModelId);
      let { features } = byId;

      if (model.modelType === "language") {
        features = unique([...features, "tools", "inputText", "outputText"]);
      }

      const params = { provider: config.type, providerConfigId: config.id };

      validModels.push(
        addHeuristicTags(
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
        ),
      );
    }

    return validModels;
  });
}

/** The gateway's list for the connection's key, kept under `cacheKey`. */
function fetchList(config: AIGatewayProviderConfig.Type, cacheKey: string) {
  return Result.try(
    async () => {
      // Loaded here, so main, which lists models without calling one,
      // loads none of the AI SDK at startup.
      const { createGateway } = await import("@ai-sdk/gateway");
      return await withTimeout(
        createGateway({ apiKey: config.apiKey }).getAvailableModels(),
        "Fetching models from Vercel AI Gateway timed out",
      );
    },
    (error) =>
      new TypedError.Fetch("Fetching models from Vercel AI Gateway failed", {
        cause: error,
      }),
  ).onSuccess((listed) => {
    listsCache.set(cacheKey, listed);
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
