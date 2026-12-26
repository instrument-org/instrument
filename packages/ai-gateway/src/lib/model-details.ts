import { type AIProviderType, OUR_MODELS } from "@instrument-org/shared";
import { z } from "zod";

import { AIGatewayModel } from "../schemas/model";

/**
 * What the picker's details card shows of a model. OpenRouter's list and our
 * own describe their models themselves; the lists of a key or an account
 * give little more than a name, so for those our API serves what models.dev
 * says, in the `details` section of the model settings.
 */

const ServedSchema = z.object({
  details: z.record(
    z.string(),
    z.record(
      z.string(),
      AIGatewayModel.DetailsSchema.pick({
        contextLength: true,
        description: true,
        inputs: true,
        releasedAt: true,
      }).extend({ pricing: AIGatewayModel.PricingSchema.optional() }),
    ),
  ),
  /** Whose entries a connection reads, where they are another's. */
  detailsFor: z.record(z.string(), z.string()).optional(),
});

let served: z.output<typeof ServedSchema> = { details: {} };

/**
 * Uses the details in the model settings our API serves, or keeps the last
 * ones when these do not parse, as an API older than them serves none.
 */
export function applyServedModelDetails(document: unknown) {
  const parsed = ServedSchema.safeParse(document);
  if (parsed.success) {
    served = parsed.data;
  }
}

/**
 * Whose entries an account reads, its provider's, where the served settings
 * predate `detailsFor`. Any other connection reads its own.
 */
const SERVED_FOR: Partial<Record<AIProviderType, string>> = {
  "chatgpt-account": "openai",
  "claude-account": "anthropic",
  "grok-account": "x-ai",
};

/** Connections whose models run on the person's own paid subscription. */
const SUBSCRIPTIONS = new Set<AIProviderType>([
  "chatgpt-account",
  "claude-account",
  "grok-account",
]);

/** A snapshot's date, as OpenAI (`-2025-08-07`) and Anthropic (`-20250929`) write it. */
const SNAPSHOT_DATE = /-20\d{2}(?:-\d{2}-\d{2}|\d{4})$/;

/** The served entry for a provider's model id; a dated snapshot reads its model's. */
function servedEntry(provider: AIProviderType, providerId: string) {
  const source = served.detailsFor?.[provider] ?? SERVED_FOR[provider];
  const models = served.details[source ?? provider];
  if (!models) {
    return undefined;
  }
  const id = providerId.replace(/^models\//, "");
  return models[id] ?? models[id.replace(SNAPSHOT_DATE, "")];
}

/**
 * The context window our API serves for a key's or an account's model, for
 * the lists that give none (xAI's, Anthropic's, OpenAI's). Undefined for our
 * own models and OpenRouter's, whose lists give their own.
 */
export function servedContextLength(
  model: Pick<AIGatewayModel.Type, "params" | "providerId">,
): number | undefined {
  const { provider } = model.params;
  if (provider === OUR_MODELS.providerType || provider === "openrouter") {
    return undefined;
  }
  return servedEntry(provider, model.providerId)?.contextLength;
}

/**
 * The prompt size past which a key's model bills at a higher rate, as our API
 * serves it, for the lists that carry no prices. None for a subscription,
 * which is not billed per token.
 */
export function servedPriceStep(
  model: Pick<AIGatewayModel.Type, "params" | "providerId">,
): number | undefined {
  const { provider } = model.params;
  return SUBSCRIPTIONS.has(provider)
    ? undefined
    : servedEntry(provider, model.providerId)?.pricing
        ?.higherPriceFromPromptTokens;
}

/**
 * The model with whether it reads images as our API serves it, where its own
 * list left that to a guess.
 */
export function withServedImageInput(
  model: AIGatewayModel.Type,
): AIGatewayModel.Type {
  const inputs = model.assumesImageInput
    ? servedEntry(model.params.provider, model.providerId)?.inputs
    : undefined;
  if (inputs === undefined) {
    return model;
  }
  const { assumesImageInput: _settled, ...settled } = model;
  return inputs.includes("image")
    ? settled
    : {
        ...settled,
        features: model.features.filter((feature) => feature !== "inputImage"),
      };
}

/** What the model reads beside text, as far as its own list says. */
function listedInputs({
  assumesImageInput,
  features,
}: Pick<AIGatewayModel.Type, "assumesImageInput" | "features">) {
  return [
    ...(features.includes("inputImage") && !assumesImageInput
      ? (["image"] as const)
      : []),
    ...(features.includes("inputFile") ? (["pdf"] as const) : []),
    ...(features.includes("inputAudio") ? (["audio"] as const) : []),
    ...(features.includes("inputVideo") ? (["video"] as const) : []),
  ];
}

export function modelDetailsFor(
  model: AIGatewayModel.Type,
): AIGatewayModel.Details {
  const provider = model.params.provider;
  const isOurs = provider === OUR_MODELS.providerType;
  const isOpenRouter = provider === "openrouter";
  const entry =
    isOurs || isOpenRouter
      ? undefined
      : servedEntry(provider, model.providerId);
  // Our models run on the person's Instrument plan and an account's on their
  // own subscription, so neither has a price to show.
  const paysPerToken = !isOurs && !SUBSCRIPTIONS.has(provider);
  const pricing = paysPerToken ? (model.pricing ?? entry?.pricing) : undefined;
  const releasedAt = entry?.releasedAt ?? model.releasedAt;
  return {
    ...(model.aboutUrl && { aboutUrl: model.aboutUrl }),
    ...((model.contextLength ?? entry?.contextLength) !== undefined && {
      contextLength: model.contextLength ?? entry?.contextLength,
    }),
    ...(releasedAt && {
      dateKind: isOpenRouter ? ("added" as const) : ("released" as const),
      releasedAt,
    }),
    ...((model.description ?? entry?.description) && {
      description: model.description ?? entry?.description,
    }),
    inputs: entry?.inputs ?? listedInputs(model),
    ...(isOpenRouter && {
      openRouterUrl: `https://openrouter.ai/${model.providerId}`,
    }),
    ...(pricing && {
      pricing: { input: pricing.input, output: pricing.output },
    }),
  };
}
