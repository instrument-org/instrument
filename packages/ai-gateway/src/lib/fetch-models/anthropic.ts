import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { canonicalizeAnthropicModelId } from "../canonicalize-model-id";
import { TypedError } from "../errors";
import { fetchJson } from "../fetch-json";
import { generateModelName } from "../generate-model-name";
import { getModelFeatures } from "../get-model-features";
import { isModelNew } from "../is-model-new";
import { modelReleaseDate, parseModelDate } from "../parse-model-date";
import { apiURL } from "../providers/api-url";
import { getProviderMetadata } from "../providers/metadata";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";

const ModelSchema = z.object({
  created_at: z.string().optional(),
  display_name: z.string().optional(),
  id: z.string(),
  type: z.string().optional(),
});

type Model = z.infer<typeof ModelSchema>;

const AnthropicModelsResponseSchema = z.object({
  data: z.array(ModelSchema),
  first_id: z.string().optional(),
  has_more: z.boolean().optional(),
  last_id: z.string().optional(),
});

/**
 * Anthropic's published prices for a model whose rate rises with the prompt,
 * which its model list does not carry: Claude Haiku 5.5 bills every token of
 * a request at five times the rate once the prompt passes 100,000 tokens,
 * cache reads included. The step is what lets a chat on an Anthropic key clear
 * old tool results and roll over before it, as one on our gateway does.
 * https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing
 */
const PRICING_WITH_A_STEP: Partial<Record<string, AIGatewayModel.Pricing>> = {
  "claude-haiku-5.5": {
    higherPriceFromPromptTokens: 100_000,
    input: 0.1,
    output: 0.5,
  },
};

type MinimalProviderConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

export function fetchAndParseAnthropicModels(
  config: AIGatewayProviderConfig.Type,
) {
  return Result.gen(function* () {
    const data = yield* fetchAnthropicModels(config);
    const metadata = getProviderMetadata(config.type);

    const modelsResult = yield* Result.try(
      () => AnthropicModelsResponseSchema.parse(data),
      (error) =>
        new TypedError.Parse(`Failed to validate models from ${config.type}`, {
          cause: error,
        }),
    );

    if (modelsResult.has_more) {
      console.warn(
        "Anthropic models response indicates pagination (has_more: true), but pagination is not supported",
      );
    }

    const author = config.type;
    const modelMap = new Map<
      string,
      {
        canonicalModelId: AIGatewayModel.CanonicalId;
        model: Model;
      }
    >();

    for (const model of modelsResult.data) {
      const normalizedModelId = canonicalizeAnthropicModelId(model.id);
      const canonicalModelId =
        AIGatewayModel.CanonicalIdSchema.parse(normalizedModelId);

      const existing = modelMap.get(canonicalModelId);
      const shouldReplace =
        !existing ||
        parseModelDate(model.created_at) >
          parseModelDate(existing.model.created_at);

      if (shouldReplace) {
        modelMap.set(canonicalModelId, {
          canonicalModelId,
          model,
        });
      }
    }

    return [...modelMap.values()].map(({ canonicalModelId, model }) => {
      const providerId = AIGatewayModel.ProviderIdSchema.parse(model.id);

      const tags: AIGatewayModel.ModelTag[] = [];
      if (isModelNew(model.created_at)) {
        tags.push("new");
      }

      const features = getModelFeatures(canonicalModelId);

      const params = { provider: config.type, providerConfigId: config.id };

      return addHeuristicTags(
        {
          author,
          canonicalId: canonicalModelId,
          features,
          name: model.display_name ?? generateModelName(canonicalModelId),
          params,
          pricing: PRICING_WITH_A_STEP[canonicalModelId],
          providerId,
          providerName: config.displayName ?? metadata.name,
          releasedAt: modelReleaseDate(model.created_at),
          tags,
          uri: AIGatewayModelURI.fromModel({
            author,
            canonicalId: canonicalModelId,
            params,
          }),
        },
        config,
      );
    });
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
