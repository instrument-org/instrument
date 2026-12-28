import { z } from "zod";

import { AIGatewayModelURI } from "./model-uri";

export namespace AIGatewayModel {
  export const ProviderIdSchema = z
    .string()
    .brand<"AIGatewayProviderModelId">();
  export type ProviderId = z.output<typeof ProviderIdSchema>;

  export const ModelTagSchema = z.enum([
    "coding",
    "default",
    "legacy",
    "recommended",
    "new",
    "exacto",
  ]);
  export type ModelTag = z.output<typeof ModelTagSchema>;

  /**
   * Drops tags this build does not recognize rather than rejecting the model.
   * Assistant messages persist a snapshot of their model's tags, so a task
   * recorded by another build can name a tag that has since been retired, and
   * a strict enum would fail the parse for every message in that session over
   * a label nothing reads back. Tags are descriptive, so dropping one costs a
   * badge; refusing the message costs the transcript.
   */
  const ModelTagsSchema = z
    .array(z.string())
    .transform((tags) =>
      tags.filter(
        (tag): tag is ModelTag => ModelTagSchema.safeParse(tag).success,
      ),
    );
  export const ModelFeaturesSchema = z.enum([
    "inputAudio",
    "inputFile",
    "inputImage",
    "inputText",
    "inputVideo",
    "outputText",
    "tools",
  ]);
  export type ModelFeatures = z.output<typeof ModelFeaturesSchema>;

  export const CanonicalIdSchema = AIGatewayModelURI.CanonicalIdSchema;
  export type CanonicalId = z.output<typeof CanonicalIdSchema>;

  /**
   * Set by the gateway when the signed-in user cannot run this model, and
   * absent otherwise. Deciding that is the server's job, so treat this as the
   * answer rather than re-deriving one: render `message` as-is, and keep
   * `reason` an open string so a policy can name a criterion this client has
   * never heard of without failing to parse.
   */
  export const RestrictionSchema = z.object({
    message: z.string(),
    reason: z.string(),
  });
  export type Restriction = z.output<typeof RestrictionSchema>;

  /**
   * What the model does about thinking, when the provider says anything at all.
   *
   * `efforts` holds the provider's own words rather than ours, and stays an
   * open string list because there is no vocabulary to write down: across the
   * models that name their levels there are more than twenty distinct sets,
   * from `high,medium,low` to a model whose only level is `high`. An enum would
   * be wrong for most of them the day it was written.
   *
   * `mandatory` means the model thinks whether or not we ask, so a level of
   * none is not reachable. `enabledByDefault` is the weaker form: it thinks
   * unless told otherwise.
   */
  export const ReasoningSchema = z.object({
    defaultEffort: z.string().optional(),
    /** The provider's own sentence about a level, by level, when it gives one. */
    descriptions: z.record(z.string(), z.string()).optional(),
    efforts: z.array(z.string()),
    enabledByDefault: z.boolean(),
    mandatory: z.boolean(),
  });
  export type Reasoning = z.output<typeof ReasoningSchema>;

  /** What a person may choose about the model, as the picker shows it. */
  export const ChoicesSchema = z.object({
    /** The name of the level Default runs at, when anything says. */
    defaultLabel: z.string().optional(),
    /** Lowest first. Empty where only Fast can be chosen. */
    efforts: z.array(
      z.object({
        description: z.string().optional(),
        id: z.string(),
        label: z.string(),
      }),
    ),
    /** Present where the model has a faster mode. */
    fast: z
      .object({
        /** The provider's own words for what it does. */
        note: z.string().optional(),
        /** Why the account cannot run it, for its row and for a note. */
        off: z.object({ note: z.string(), row: z.string() }).optional(),
      })
      .optional(),
  });
  export type Choices = z.output<typeof ChoicesSchema>;

  export const PricingSchema = z.object({
    /**
     * Prompt tokens from which a request is billed at a higher rate (Claude
     * Haiku 5.5 bills every token of a prompt past 100,000 at five times the
     * rate), when the list says so. Absent means one rate at every size.
     */
    higherPriceFromPromptTokens: z.number().int().positive().optional(),
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
  });
  export type Pricing = z.output<typeof PricingSchema>;

  /**
   * What the picker's details card shows of a model, gathered from its own
   * list and from what our API serves for the providers whose lists say
   * little. Every figure is optional: the card shows only what is known.
   */
  export const DetailsSchema = z.object({
    /** The maker's page for one of our own models. */
    aboutUrl: z.string().optional(),
    contextLength: z.number().int().positive().optional(),
    /** `added` where the date is when OpenRouter listed the model. */
    dateKind: z.enum(["added", "released"]).optional(),
    description: z.string().optional(),
    /** What it reads beside text. */
    inputs: z.array(z.enum(["audio", "image", "pdf", "video"])),
    /** The model's page on OpenRouter, for a model listed there. */
    openRouterUrl: z.string().optional(),
    /** Dollars per million tokens, where the person pays per token. */
    pricing: z
      .object({
        input: z.number().nonnegative(),
        output: z.number().nonnegative(),
      })
      .optional(),
    releasedAt: z.iso.date().optional(),
  });
  export type Details = z.output<typeof DetailsSchema>;

  export const Schema = z.object({
    /** The maker's page for one of our own models, as our gateway gives it. */
    aboutUrl: z.string().optional(),
    /**
     * Set where nothing says whether the model reads images, and `features`
     * has it reading them on a guess: a refusal that could be about its images
     * is taken to be, and the picker does not claim it reads them.
     */
    assumesImageInput: z.boolean().optional(),
    author: z.string(),
    /**
     * Tokens of conversation at which the provider's own harness compacts
     * this model, when its list says: a working limit below `contextLength`,
     * which a conversation is held to rather than the whole window. Absent
     * where the list says nothing, and the window is the only limit.
     */
    autoCompactTokenLimit: z.number().int().positive().optional(),
    canonicalId: AIGatewayModelURI.CanonicalIdSchema,
    /** Set on the list the app shows, from `modelChoicesFor`. */
    choices: ChoicesSchema.optional(),
    /**
     * Tokens the model accepts in one request, when the provider tells us.
     *
     * Optional because most provider model endpoints omit it: only
     * OpenRouter-shaped responses (`context_length`, which covers our own
     * gateway) and Google (`inputTokenLimit`) carry one. Absent means unknown,
     * and every consumer treats unknown as "do not act" rather than
     * substituting a guess. Guessing low is the harmful direction, since it
     * would spend a session's remaining room on a limit the model does not
     * have.
     */
    contextLength: z.number().int().positive().optional(),
    /**
     * One sentence on what the model is good at: the first of an
     * OpenRouter-shaped list's description, or our gateway's own for one of
     * our models. Absent from every other list.
     */
    description: z.string().optional(),
    /** Set on the list the app shows, from `modelDetailsFor`. */
    details: DetailsSchema.optional(),
    /**
     * Whether the model answers with pictures as well as words, when the list
     * says so. Not one of `features`, whose names an earlier build reads as a
     * closed set.
     */
    drawsPictures: z.boolean().optional(),
    /**
     * The model line behind one of our own models ("Claude Haiku" behind
     * "Claude"), as our gateway names it, so the picker can say which line a
     * brand name serves. Absent for every other provider and an older gateway.
     */
    family: z.string().optional(),
    /** The account's own faster mode for this model, when its list has one. */
    fast: z.object({ note: z.string().optional() }).optional(),
    features: ModelFeaturesSchema.array(),
    /**
     * Who makes the model behind one of our own models, as an author slug
     * ("anthropic", "xai"), when our gateway names one. An open string so a
     * maker this client has no mark for still parses.
     */
    maker: z.string().optional(),
    name: z.string(),
    /** A short line our gateway wants shown beside one of our models. */
    note: z.string().optional(),
    /** The levels our gateway offers people on one of our models. */
    offeredEfforts: z.array(z.string()).optional(),
    params: AIGatewayModelURI.ParamsSchema,
    /**
     * Dollars per million tokens in and out, when the provider's list prices
     * the model. Only OpenRouter-shaped responses do. Absent means unknown,
     * not free.
     */
    pricing: PricingSchema.optional(),
    providerId: ProviderIdSchema,
    providerName: z.string(),
    /**
     * Optional for the reason `contextLength` is: only OpenRouter-shaped
     * responses carry it, and absent means unknown rather than none.
     */
    reasoning: ReasoningSchema.optional(),
    /**
     * The calendar date the provider's list gives for the model's release.
     * Absent where the list carries none, as Google's does, rather than a
     * guess read off the id.
     */
    releasedAt: z.iso.date().optional(),
    /**
     * The canonical id of the model in the same provider's list that replaced
     * this one: a higher version of its series, read off the ids by
     * `markReplacedModels`. Absent when nothing newer is listed.
     */
    replacedBy: AIGatewayModelURI.CanonicalIdSchema.optional(),
    restricted: RestrictionSchema.optional(),
    /**
     * For a model that stands for another, such as `instrument/auto`, the
     * provider id of the model it resolves to right now, as our gateway
     * reports it. Absent for every other model and from an older gateway.
     */
    sourceModelId: z.string().optional(),
    tags: ModelTagsSchema,
    uri: AIGatewayModelURI.Schema,
  });

  export type Type = z.output<typeof Schema>;
}
