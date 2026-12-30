import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { fetchJson } from "../fetch-json";
import { generateModelName } from "../generate-model-name";
import { featuresByModelId } from "../get-model-features";
import { isModelNew } from "../is-model-new";
import { fetchLocalImageInput } from "./local-image-input";
import { listedModels, type OnDropped, readModels } from "./read-models";
import { modelReleaseDate } from "../parse-model-date";
import { isLocalConnection } from "../providers/is-local-connection";
import { getProviderMetadata } from "../providers/metadata";
import { openAICompatibleURL } from "../providers/openai-compatible-url";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";

const ModelSchema = z.object({
  // How lists in OpenRouter's shape declare what a model reads, llama.cpp's
  // `llama-server` among them.
  architecture: z
    .object({ input_modalities: z.array(z.string()) })
    .optional()
    .catch(undefined),
  // Mistral's list.
  capabilities: z.object({ vision: z.boolean() }).optional().catch(undefined),
  created: z.number().optional(),
  id: z.string(),
  object: z.string().optional(),
  owned_by: z.string().optional(),
});

type MinimalProviderConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

export function fetchAndParseOpenAICompatibleModels(
  config: AIGatewayProviderConfig.Type,
  onDropped?: OnDropped,
) {
  return Result.gen(function* () {
    // A server on this computer answers at once, and what it has changes as
    // models are downloaded to it, so its list is always read fresh.
    const data = yield* fetchOpenAICompatibleModels(config, {
      cache: !isLocalConnection(config),
    });
    const listed = yield* listedModels(data, "data", config);
    const metadata = getProviderMetadata(config.type);
    const localImageInput = isLocalConnection(config)
      ? yield* Result.fromAsync(fetchLocalImageInput(config))
      : new Map<string, boolean>();
    return yield* readModels({
      config,
      listed,
      onDropped,
      schema: ModelSchema,
      toModel: (model) => {
        const providerId = AIGatewayModel.ProviderIdSchema.parse(model.id);

        let canonicalId: AIGatewayModel.CanonicalId;
        let author: string = config.type;
        let modelName: string | undefined;

        // Handle Fireworks model ID format: accounts/{author}/models/{modelId}
        if (
          config.type === "fireworks" &&
          model.id.startsWith("accounts/") &&
          model.id.includes("/models/")
        ) {
          const regex = /^accounts\/([^/]+)\/models\/(.+)$/;
          const match = regex.exec(model.id);
          if (match?.[1] && match[2]) {
            const modelId = match[2];
            canonicalId = AIGatewayModel.CanonicalIdSchema.parse(modelId);
          } else {
            canonicalId = AIGatewayModel.CanonicalIdSchema.parse(providerId);
          }
        } else if (config.type === "groq" && model.id.includes("/")) {
          // Handle Groq model ID format: author/model-id
          const [authorPart, modelId] = model.id.split("/");
          if (authorPart && modelId) {
            canonicalId = AIGatewayModel.CanonicalIdSchema.parse(modelId);
            author = authorPart;
          } else {
            canonicalId = AIGatewayModel.CanonicalIdSchema.parse(providerId);
          }
        } else if (config.type === "cerebras" && model.id.includes("-")) {
          // Handle Cerebras model ID format with known prefixes
          const cerebrasAuthorMap: Record<string, string> = {
            gpt: "openai",
            llama: "meta",
            llama3: "meta",
            llama4: "meta",
            qwen: "qwen",
            zai: "zai",
          };

          const firstDashIndex = model.id.indexOf("-");
          const prefix = model.id.slice(0, firstDashIndex).toLowerCase();
          const mappedAuthor = cerebrasAuthorMap[prefix];

          if (mappedAuthor) {
            const modelId = model.id.slice(firstDashIndex + 1);
            canonicalId = AIGatewayModel.CanonicalIdSchema.parse(modelId);
            author = mappedAuthor;
            // Use the original provider ID to generate the model name so it's still readable
            modelName = generateModelName(
              AIGatewayModel.CanonicalIdSchema.parse(providerId),
            );
          } else {
            canonicalId = AIGatewayModel.CanonicalIdSchema.parse(providerId);
          }
        } else {
          canonicalId = AIGatewayModel.CanonicalIdSchema.parse(providerId);
        }

        modelName ||= generateModelName(canonicalId);

        const tags: AIGatewayModel.ModelTag[] = [];
        const isNew = isModelNew(model.created);
        if (isNew) {
          tags.push("new");
        }
        const params = {
          provider: config.type,
          providerConfigId: config.id,
        };

        return addHeuristicTags(
          {
            author,
            canonicalId,
            ...featuresByModelId(canonicalId, {
              declaresImages:
                model.architecture?.input_modalities.includes("image") ??
                model.capabilities?.vision ??
                localImageInput.get(model.id),
            }),
            name: modelName,
            params,
            providerId,
            providerName: config.displayName ?? metadata.name,
            releasedAt: modelReleaseDate(model.created),
            tags,
            uri: AIGatewayModelURI.fromModel({
              author,
              canonicalId,
              params,
            }),
          },
          config,
        );
      },
    });
  });
}

export function fetchOpenAICompatibleModels(
  config: MinimalProviderConfig,
  { cache = true }: { cache?: boolean } = {},
) {
  const metadata = getProviderMetadata(config.type);
  const headers = new Headers({ "Content-Type": "application/json" });
  setProviderAuthHeaders(headers, config);

  return fetchJson({
    // Local servers (Ollama, LM Studio, ...) change their model list while the
    // app runs, so their responses are never worth an hour in the cache.
    cache: cache && !metadata.api.defaultBaseURL.startsWith("http://localhost"),
    headers,
    url: openAICompatibleURL({ config, path: "/models" }),
  });
}
