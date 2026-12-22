import { z } from "zod";

import { AIGatewayModelURI } from "./model-uri";

/**
 * One video model a connection runs, as Settings › Video model lists it and
 * as a request reads it: what to ask the provider for, whose model it is,
 * and what it takes.
 */
export namespace AIGatewayVideoModel {
  export const ParamsSchema = z.object({
    /** The shapes it makes, as the provider spells them. Empty when not known. */
    aspectRatios: z.array(z.string()),
    /** The lengths it makes, in seconds, ascending. Empty when not known. */
    durations: z.array(z.number()),
    /** The resolutions it makes, as the provider spells them. Empty when not known. */
    resolutions: z.array(z.string()),
    /** Whether its clips have sound. */
    sound: z.boolean(),
    /** Whether a clip can start from a picture. */
    startImage: z.boolean(),
  });
  export type Params = z.output<typeof ParamsSchema>;

  export const Schema = z.object({
    /** What a request names the model by on its connection. */
    id: z.string(),
    /** Whose model it is, as an author slug (`x-ai`, `google`), for its mark. */
    maker: z.string(),
    name: z.string(),
    params: ParamsSchema,
    /** Whether the picker lists it ahead of the rest of a long catalog. */
    recommended: z.boolean().optional(),
    /** The canonical id of the model on the same connection that replaced this one. */
    replacedBy: AIGatewayModelURI.CanonicalIdSchema.optional(),
    /** The model on its connection, as the setting stores it. */
    uri: AIGatewayModelURI.Schema,
  });
  export type Type = z.output<typeof Schema>;
}
