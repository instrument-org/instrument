import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../../schemas/model";
import { AIGatewayModelURI } from "../../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { addHeuristicTags } from "../add-heuristic-tags";
import { TypedError } from "../errors";
import { generateModelName } from "../generate-model-name";
import { getModelFeatures } from "../get-model-features";
import { getProviderMetadata } from "../providers/metadata";
import { outranksRelease, readModelRelease } from "../read-model-release";
import { fetchOpenAIModels } from "./openai";

/**
 * The catalog a ChatGPT account answers `/v1/models` with: the models this
 * account may use, in the order ChatGPT shows them. It is not the API's
 * `{ data: [{ id }] }` list.
 */
const ChatGPTAccountModelsSchema = z.object({
  models: z.array(
    z.object({
      auto_compact_token_limit: z.number().int().positive().nullish(),
      context_window: z.number().int().positive().optional(),
      default_reasoning_level: z.string().optional(),
      display_name: z.string().optional(),
      input_modalities: z.array(z.string()).nullish(),
      service_tiers: z
        .array(z.object({ description: z.string().optional(), id: z.string() }))
        .nullish(),
      slug: z.string(),
      supported_reasoning_levels: z
        .array(
          z.object({ description: z.string().optional(), effort: z.string() }),
        )
        .optional(),
      supported_in_api: z.boolean().optional(),
      visibility: z.string().optional(),
    }),
  ),
});

export function fetchAndParseChatGPTAccountModels(
  config: AIGatewayProviderConfig.Type,
) {
  return Result.gen(function* () {
    // The catalog is per account and changes with the plan, so it is always
    // read fresh.
    const data = yield* fetchOpenAIModels(config, { cache: false });

    const { models } = yield* Result.try(
      () => ChatGPTAccountModelsSchema.parse(data),
      (error) =>
        new TypedError.Parse(
          "Failed to validate the ChatGPT account's models",
          {
            cause: error,
          },
        ),
    );

    const metadata = getProviderMetadata(config.type);
    const author = "openai";
    const params = { provider: config.type, providerConfigId: config.id };

    return models.filter(isOfferedModel).map((model) => {
      const providerId = AIGatewayModel.ProviderIdSchema.parse(model.slug);
      const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(providerId);
      const fast = model.service_tiers?.find(({ id }) => id === "priority");
      return addHeuristicTags(
        {
          author,
          autoCompactTokenLimit: autoCompactTokenLimitOf(model),
          canonicalId,
          contextLength: model.context_window,
          fast: fast && { note: fast.description },
          features: chatGPTAccountModelFeatures(
            canonicalId,
            model.input_modalities,
          ),
          name: model.display_name
            ? spaceBeforeFamily(model.display_name)
            : generateModelName(canonicalId),
          params,
          providerId,
          providerName: config.displayName ?? metadata.name,
          // The plan's own levels, so the effort picker offers what the
          // plan accepts. Every model it lists reasons, and cannot be told
          // not to.
          reasoning: model.supported_reasoning_levels?.length
            ? {
                defaultEffort: model.default_reasoning_level,
                descriptions: Object.fromEntries(
                  model.supported_reasoning_levels.flatMap((level) =>
                    level.description
                      ? [[level.effort, level.description]]
                      : [],
                  ),
                ),
                efforts: model.supported_reasoning_levels.map(
                  (level) => level.effort,
                ),
                enabledByDefault: true,
                mandatory: true,
              }
            : undefined,
          tags: [],
          uri: AIGatewayModelURI.fromModel({ author, canonicalId, params }),
        },
        config,
      );
    });
  });
}

/**
 * Whether the catalog offers a model to this sign-in: one it lists for
 * people to pick, and one its API serves (`supported_in_api`), as OpenCode
 * reads the same catalog. A model the API does not serve is refused on every
 * request this sign-in sends.
 */
export function isOfferedModel(model: {
  supported_in_api?: boolean;
  visibility?: string;
}): boolean {
  return (
    (model.visibility === undefined || model.visibility === "list") &&
    model.supported_in_api !== false
  );
}

/**
 * A model's features, with image input as the catalog's `input_modalities`
 * says where it says, and by the model's id where it says nothing.
 */
export function chatGPTAccountModelFeatures(
  canonicalId: AIGatewayModel.CanonicalId,
  inputModalities: null | string[] | undefined,
): AIGatewayModel.ModelFeatures[] {
  const features = getModelFeatures(canonicalId).filter(
    (feature) => feature !== "inputImage",
  );
  const readsImages = inputModalities
    ? inputModalities.includes("image")
    : getModelFeatures(canonicalId).includes("inputImage");
  return readsImages ? [...features, "inputImage"] : features;
}

/**
 * Where Codex compacts a conversation on the model, by Codex's own rule
 * (`ModelInfo::auto_compact_token_limit`): the catalog's limit, held to 90% of
 * the window, or 90% of the window when the catalog names no limit.
 */
export function autoCompactTokenLimitOf(model: {
  auto_compact_token_limit?: number | null;
  context_window?: number;
}): number | undefined {
  const listed = model.auto_compact_token_limit ?? undefined;
  if (model.context_window === undefined) {
    return listed;
  }
  const ceiling = Math.floor((model.context_window * 9) / 10);
  return listed === undefined ? ceiling : Math.min(listed, ceiling);
}

/**
 * ChatGPT's label with a space, not a dash, between the version and the
 * model family: "GPT-5.6-Luna" reads as "GPT-5.6 Luna", the way the model is
 * named everywhere else. The dash after "GPT" stays.
 */
export function spaceBeforeFamily(label: string): string {
  return label.replace(/^(GPT-\d+(?:\.\d+)?)-(?=\p{L})/u, "$1 ");
}

/**
 * The plan's tiers a sign-in defaults to, most preferred first. Terra is left
 * out: it costs more than Sol and is not the line to point a new user at.
 */
const DEFAULT_TIERS = ["sol", "luna"];

/**
 * The tiers a web search runs on: the lightest first, since a search is a
 * lookup and the plan's hosted search is slow at any depth.
 */
const SEARCH_TIERS = ["luna", "sol", "terra"];

/**
 * The model a ChatGPT sign-in makes the default: the newest Sol the account
 * lists, then Luna, then the first model it lists at all.
 */
export function chatGPTAccountDefaultModel<
  Model extends { canonicalId: string },
>(models: Model[]): Model | undefined {
  return newestOfTiers(models, DEFAULT_TIERS) ?? models[0];
}

/**
 * The model a web search on the plan runs: the newest Luna the account
 * lists, then Sol, then Terra. Undefined when it lists none of them.
 */
export function chatGPTAccountSearchModel<
  Model extends { canonicalId: string },
>(models: Model[]): Model | undefined {
  return newestOfTiers(models, SEARCH_TIERS);
}

/**
 * The plan's fast model: the newest Luna the account lists. Undefined when it
 * lists none, so a call that only makes sense on a fast model is not made.
 */
export function chatGPTAccountFastModel<Model extends { canonicalId: string }>(
  models: Model[],
): Model | undefined {
  return newestOfTiers(models, ["luna"]);
}

/**
 * The newest release of the most preferred tier the list has, so a plan that
 * gains `gpt-6-luna` gets it over `gpt-5.6-luna` without a change here.
 */
function newestOfTiers<Model extends { canonicalId: string }>(
  models: Model[],
  tiers: string[],
): Model | undefined {
  for (const tier of tiers) {
    let newest: Model | undefined;
    let newestRelease: ReturnType<typeof readModelRelease>;
    for (const model of models) {
      if (!model.canonicalId.endsWith(`-${tier}`)) {
        continue;
      }
      const release = readModelRelease(model.canonicalId);
      if (
        !newest ||
        (release && (!newestRelease || outranksRelease(release, newestRelease)))
      ) {
        newest = model;
        newestRelease = release;
      }
    }
    if (newest) {
      return newest;
    }
  }
  return undefined;
}
