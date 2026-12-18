import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { TypedError } from "../errors";
import { mapOpenRouterShapedModel } from "./map-openrouter-shaped-model";

const OpenRouterModelSchema = z.object({
  architecture: z.object({
    input_modalities: z.array(z.string()),
    instruct_type: z.string().nullish(),
    output_modalities: z.array(z.string()),
    tokenizer: z.string(),
  }),
  context_length: z.number().nullish(),
  created: z.number(),
  description: z.string(),
  id: z.string(),
  // Namespaced so our additions cannot collide with a field OpenRouter adds
  // later. Only our own gateway sends this; a user's OpenRouter key will not.
  instrument: z
    .object({
      // Read loosely, so a value this client cannot read loses the limit
      // rather than the list.
      autoCompactTokenLimit: z
        .number()
        .int()
        .positive()
        .optional()
        .catch(undefined),
      // The maker's page the details card links to; only a web page opens.
      aboutUrl: z
        .url({ protocol: /^https$/ })
        .optional()
        .catch(undefined),
      description: z.string().min(1).optional().catch(undefined),
      efforts: z.array(z.string()).optional(),
      family: z.string().optional(),
      maker: z.string().optional(),
      name: z.string().optional(),
      note: z.string().optional(),
      recommended: z.boolean().optional(),
      releasedAt: z.iso.date().optional().catch(undefined),
      restricted: AIGatewayModel.RestrictionSchema.optional(),
      sourceModelId: z.string().optional(),
    })
    .optional(),
  name: z.string(),
  pricing: z
    .object({
      completion: z.string().nullish(),
      // The rates a request is billed at past a prompt size. Read loosely, so
      // an entry this client cannot read loses its step rather than the list.
      overrides: z
        .array(
          z.object({
            min_prompt_tokens: z.number().nullish().catch(undefined),
            prompt: z.string().nullish().catch(undefined),
          }),
        )
        .nullish()
        .catch(undefined),
      prompt: z.string().nullish(),
    })
    .nullish(),
  reasoning: z
    .object({
      default_effort: z.string().nullish(),
      default_enabled: z.boolean().nullish(),
      mandatory: z.boolean().nullish(),
      supported_efforts: z.array(z.string()).nullish(),
    })
    .nullish(),
  supported_parameters: z.array(z.string()).nullish(),
});

const OpenRouterModelsResponseSchema = z.object({
  data: z.array(OpenRouterModelSchema),
});

export function parseOpenRouterModelsList({
  config,
  data,
}: {
  config: AIGatewayProviderConfig.Type;
  data: unknown;
}) {
  return Result.gen(function* () {
    const modelsResult = yield* Result.try(
      () => OpenRouterModelsResponseSchema.parse(data),
      (error) =>
        new TypedError.Parse(`Failed to validate models from ${config.type}`, {
          cause: error,
        }),
    );

    const validModels: AIGatewayModel.Type[] = [];
    for (const model of modelsResult.data) {
      const providerId = AIGatewayModel.ProviderIdSchema.parse(model.id);
      const split = splitOpenRouterProviderId(providerId);
      // A single catalog entry with an id shape we cannot split must not take
      // down the provider's whole list, so skip it like the other filters do.
      if (!split) {
        continue;
      }

      const { author, modelId } = split;
      // A batch variant is the same model behind a queued endpoint that answers
      // within hours, so it can never serve a turn the user is waiting on.
      if (modelId.endsWith(":batch")) {
        continue;
      }

      const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(modelId);

      const mapped = mapOpenRouterShapedModel({
        author,
        canonicalId,
        config,
        model,
        providerId,
      });

      if (!mapped.features.includes("tools")) {
        continue;
      }

      validModels.push(mapped);
    }

    const baseModelsWithExacto = new Set<string>();

    for (const model of validModels) {
      if (model.canonicalId.endsWith(":exacto")) {
        const baseModelId = model.canonicalId.slice(0, -7);
        baseModelsWithExacto.add(baseModelId);
      }
    }

    for (const model of validModels) {
      const isExactoModel = model.canonicalId.endsWith(":exacto");

      if (isExactoModel) {
        model.tags.push("exacto");
        model.name = model.name.replace(/\s*\(exacto\)\s*$/i, "");
        const baseModelId = model.canonicalId.slice(0, -7);
        const baseModel = addHeuristicTags(
          {
            ...model,
            canonicalId: AIGatewayModel.CanonicalIdSchema.parse(baseModelId),
            tags: [],
          },
          config,
        );

        for (const tag of baseModel.tags) {
          if (!model.tags.includes(tag)) {
            model.tags.push(tag);
          }
        }
      } else if (baseModelsWithExacto.has(model.canonicalId)) {
        model.tags = model.tags.filter(
          (tag) => tag !== "recommended" && tag !== "default",
        );
      }
    }

    return validModels;
  });
}

function splitOpenRouterProviderId(providerId: string) {
  const slashIndex = providerId.indexOf("/");
  if (slashIndex === -1) {
    return null;
  }

  // OpenRouter's "latest" aliases (`~anthropic/claude-opus-latest`) mark the
  // author with a tilde; the maker is the same one its numbered models name.
  const author = providerId.slice(0, slashIndex).replace(/^~/, "");
  const modelId = providerId.slice(slashIndex + 1);
  if (!author || !modelId) {
    return null;
  }

  return { author, modelId };
}
