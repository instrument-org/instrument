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
import { modelReleaseDate } from "../parse-model-date";
import { apiURL } from "../providers/api-url";
import { getProviderMetadata } from "../providers/metadata";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";
import { listedModels, type OnDropped, readModels } from "./read-models";

const ModelSchema = z.object({
  created: z.number().optional(),
  id: z.string(),
  object: z.string().optional(),
  owned_by: z.string().optional(),
});

type MinimalProviderConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

export function fetchAndParseOpenAIModels(
  config: AIGatewayProviderConfig.Type,
  onDropped?: OnDropped,
) {
  return Result.gen(function* () {
    const data = yield* fetchOpenAIModels(config);
    const listed = yield* listedModels(data, "data", config);
    const metadata = getProviderMetadata(config.type);

    return yield* readModels({
      config,
      listed,
      onDropped,
      schema: ModelSchema,
      toModel: (model) => {
        const providerId = AIGatewayModel.ProviderIdSchema.parse(model.id);
        const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(providerId);
        const author = "openai";
        const modelName = generateModelName(canonicalId);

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
            ...featuresByModelId(canonicalId),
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

export function fetchOpenAIModels(
  config: MinimalProviderConfig,
  { cache = true }: { cache?: boolean } = {},
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  setProviderAuthHeaders(headers, config);

  return fetchJson({
    cache,
    headers,
    url: apiURL({ config, path: "/models" }),
  });
}
