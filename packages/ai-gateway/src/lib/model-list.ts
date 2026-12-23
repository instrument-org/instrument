import { z } from "zod";

import { AIGatewayModel } from "../schemas/model";
import { AIGatewayModelURI } from "../schemas/model-uri";
import { AIGatewayProviderConfig } from "../schemas/provider-config";
import { type ModelRouteTable } from "./route-model";
import { modelChoicesFor } from "./model-choices";
import { modelDetailsFor } from "./model-details";

/** A connection whose list failed, and why. */
const ListErrorsSchema = z.array(
  z.object({
    config: AIGatewayProviderConfig.Schema.pick({
      displayName: true,
      id: true,
      type: true,
    }),
    message: z.string(),
  }),
);

/**
 * Every connection's chat models, as the model picker and Settings read
 * them: the models with what a person may choose about each, the lists that
 * failed, and what `routeModel` reads of this computer.
 */
export const ModelListSchema = z.object({
  errors: ListErrorsSchema,
  models: z.array(AIGatewayModel.Schema),
  /**
   * This computer's connections in the order added, and the routes it
   * settled on for models other computers chose: what `routeModel` reads,
   * so the composer reaches a stored model the way the send does.
   */
  connections: z.array(
    AIGatewayProviderConfig.Schema.pick({ id: true, type: true }),
  ),
  routes: z.record(z.string(), z.string()),
});

export type ModelList = z.output<typeof ModelListSchema>;

/**
 * The list of `models`, each with what a person may choose about it and its
 * details card, beside `providers` and `routes`.
 */
export function modelListOf({
  errors = [],
  models,
  providers,
  routes,
}: {
  errors?: ModelList["errors"];
  models: AIGatewayModel.Type[];
  providers: readonly AIGatewayProviderConfig.Type[];
  routes: ModelRouteTable;
}): ModelList {
  return {
    connections: providers.map(({ id, type }) => ({ id, type })),
    errors,
    models: models.map((model) => ({
      ...model,
      choices: modelChoicesFor(model),
      details: modelDetailsFor(model),
    })),
    routes: { ...routes },
  };
}

/**
 * The connections that make images, or videos, with their models: what
 * Settings › Image model and Settings › Video model read.
 */
export function mediaModelListSchema<Model extends z.ZodType>(model: Model) {
  return z.object({
    /** The connections that make it, in the order added. */
    connections: z.array(
      AIGatewayProviderConfig.Schema.pick({
        displayName: true,
        id: true,
        type: true,
      }).extend({
        /**
         * The model the app picks on this connection, which a connection
         * just added from the setting is set to.
         */
        firstModelURI: AIGatewayModelURI.Schema.optional(),
      }),
    ),
    errors: ListErrorsSchema,
    /**
     * Every connection's models, each with the URI that stores it as the
     * setting, whose `providerConfigId` names its connection.
     */
    models: z.array(model),
  });
}
