import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { generateModelName } from "../generate-model-name";
import { featuresByModelId } from "../get-model-features";
import { openCodeAuthor } from "../opencode";
import { getProviderMetadata } from "../providers/metadata";
import { fetchOpenAICompatibleModels } from "./openai-compatible";
import { listedModels, type OnDropped, readModels } from "./read-models";

const ModelSchema = z.object({ id: z.string() });

/**
 * OpenCode's model list, in OpenAI's shape but carrying only ids worth
 * reading: every entry names OpenCode as its owner and the moment of the
 * request as its creation, so the vendor comes from the id and no release
 * date is claimed.
 */
export function fetchAndParseOpenCodeModels(
  config: AIGatewayProviderConfig.Type,
  onDropped?: OnDropped,
) {
  return Result.gen(function* () {
    const data = yield* fetchOpenAICompatibleModels(config);
    const listed = yield* listedModels(data, "data", config);
    const metadata = getProviderMetadata(config.type);
    return yield* readModels({
      config,
      listed,
      onDropped,
      schema: ModelSchema,
      toModel: ({ id }) => {
        const providerId = AIGatewayModel.ProviderIdSchema.parse(id);
        const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(id);
        const author = openCodeAuthor(id);
        const params = { provider: config.type, providerConfigId: config.id };
        return addHeuristicTags(
          {
            author,
            canonicalId,
            ...featuresByModelId(canonicalId),
            name: generateModelName(canonicalId),
            params,
            providerId,
            providerName: config.displayName ?? metadata.name,
            tags: [],
            uri: AIGatewayModelURI.fromModel({ author, canonicalId, params }),
          },
          config,
        );
      },
    });
  });
}
