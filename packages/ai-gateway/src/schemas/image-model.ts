import { z } from "zod";

import { AIGatewayModelURI } from "./model-uri";

/**
 * One image model a connection runs, as Settings › Image model lists it and
 * as a request reads it: what to ask the provider for, whose model it is,
 * and the settings it takes.
 */
export namespace AIGatewayImageModel {
  /**
   * One setting a model takes and the values it takes for it. `via` is how a
   * value reaches the model: a standard AI SDK image parameter, a provider
   * option, or (`size`) an aspect ratio sent as the WIDTHxHEIGHT the model
   * takes instead.
   */
  export const ParamSpecSchema = z.object({
    values: z.array(z.string()),
    via: z.enum(["providerOption", "size", "standard"]),
  });
  export type ParamSpec = z.output<typeof ParamSpecSchema>;

  export const ParamsSchema = z.object({
    aspectRatio: ParamSpecSchema.optional(),
    background: ParamSpecSchema.optional(),
    quality: ParamSpecSchema.optional(),
  });
  export type Params = z.output<typeof ParamsSchema>;

  export const Schema = z.object({
    /** What a request names the model by on its connection. */
    id: z.string(),
    /** Whose model it is, as an author slug (`openai`, `google`), for its mark. */
    maker: z.string(),
    name: z.string(),
    params: ParamsSchema,
    /**
     * The canonical id of the model on the same connection that replaced this
     * one, as a chat model's `replacedBy` names it. Absent when nothing newer
     * is listed.
     */
    replacedBy: AIGatewayModelURI.CanonicalIdSchema.optional(),
    /** The model on its connection, as the setting stores it. */
    uri: AIGatewayModelURI.Schema,
  });
  export type Type = z.output<typeof Schema>;
}
