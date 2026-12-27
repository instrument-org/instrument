import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { canonicalizeAnthropicModelId } from "../canonicalize-model-id";
import { fetchJson } from "../fetch-json";
import { generateModelName } from "../generate-model-name";
import { featuresByModelId } from "../get-model-features";
import { isModelNew } from "../is-model-new";
import { modelReleaseDate, parseModelDate } from "../parse-model-date";
import { apiURL } from "../providers/api-url";
import { getProviderMetadata } from "../providers/metadata";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";
import { listedModels, type OnDropped, readModels } from "./read-models";

const ModelSchema = z.object({
  created_at: z.string().optional(),
  display_name: z.string().optional(),
  id: z.string(),
  type: z.string().optional(),
});

const PageSchema = z.object({ has_more: z.boolean().optional() });

type MinimalProviderConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

export function fetchAndParseAnthropicModels(
  config: AIGatewayProviderConfig.Type,
  onDropped?: OnDropped,
) {
  return Result.gen(function* () {
    const data = yield* fetchAnthropicModels(config);
    const metadata = getProviderMetadata(config.type);

    const listed = yield* listedModels(data, "data", config);
    if (PageSchema.safeParse(data).data?.has_more) {
      console.warn(
        "Anthropic models response indicates pagination (has_more: true), but pagination is not supported",
      );
    }

    const author = config.type;
    const read = yield* readModels({
      config,
      listed,
      onDropped,
      schema: ModelSchema,
      toModel: (model) => {
        const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(
          canonicalizeAnthropicModelId(model.id),
        );
        const params = { provider: config.type, providerConfigId: config.id };
        const tags: AIGatewayModel.ModelTag[] = [];
        if (isModelNew(model.created_at)) {
          tags.push("new");
        }

        return {
          createdAt: parseModelDate(model.created_at),
          model: addHeuristicTags(
            {
              author,
              canonicalId,
              ...featuresByModelId(canonicalId),
              name: model.display_name ?? generateModelName(canonicalId),
              params,
              providerId: AIGatewayModel.ProviderIdSchema.parse(model.id),
              providerName: config.displayName ?? metadata.name,
              releasedAt: modelReleaseDate(model.created_at),
              tags,
              uri: AIGatewayModelURI.fromModel({
                author,
                canonicalId,
                params,
              }),
            },
            config,
          ),
        };
      },
    });

    // A dated release and its alias are one model, listed as the newer.
    const newest = new Map<string, (typeof read)[number]>();
    for (const each of read) {
      const kept = newest.get(each.model.canonicalId);
      if (!kept || each.createdAt > kept.createdAt) {
        newest.set(each.model.canonicalId, each);
      }
    }
    return [...newest.values()].map(({ model }) => model);
  });
}

export function fetchAnthropicModels(
  config: MinimalProviderConfig,
  { cache = true }: { cache?: boolean } = {},
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  setProviderAuthHeaders(headers, config);

  const url = new URL(apiURL({ config, path: "/models" }));
  url.searchParams.set("limit", "1000");

  return fetchJson({
    cache,
    headers,
    url: url.toString(),
  });
}
