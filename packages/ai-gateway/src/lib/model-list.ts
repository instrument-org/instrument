import { z } from "zod";

import { AIGatewayModel } from "../schemas/model";
import { AIGatewayModelURI } from "../schemas/model-uri";
import { AIGatewayProviderConfig } from "../schemas/provider-config";
import { ListFailureReasonSchema } from "./list-failure-reason";
import { type ModelRouteTable } from "./route-model";
import { modelChoicesFor } from "./model-choices";
import { modelDetailsFor } from "./model-details";
import { baseURLWithDefault } from "./providers/base-url-with-default";
import { isLocalConnection } from "./providers/is-local-connection";
import { getProviderMetadata } from "./providers/metadata";

/** A connection whose list failed, and why. */
const ListErrorsSchema = z.array(
  z.object({
    config: AIGatewayProviderConfig.Schema.pick({
      displayName: true,
      id: true,
      type: true,
    }),
    message: z.string(),
    reason: ListFailureReasonSchema,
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
    AIGatewayProviderConfig.Schema.pick({ id: true, type: true }).extend({
      /** Its provider's page for what its key has left. None for a key sent to another server, which is billed there. */
      billingURL: z.string().optional(),
      /** Its provider is being asked, and nothing is listed for it meanwhile. */
      isLoading: z.literal(true).optional(),
      /** A server on this computer or its network. */
      isLocal: z.literal(true).optional(),
      name: z.string(),
    }),
  ),
  routes: z.record(z.string(), z.string()),
});

export type ModelList = z.output<typeof ModelListSchema>;

function billingURLOf(config: AIGatewayProviderConfig.Type) {
  const { api } = getProviderMetadata(config.type);
  return baseURLWithDefault(config) === api.defaultBaseURL
    ? api.billingURL
    : undefined;
}

/**
 * The list of `models`, each with what a person may choose about it and its
 * details card, beside `providers` and `routes`. `isListing` while the
 * providers are still being asked, so what is listed may not be all of it.
 */
export function modelListOf({
  errors = [],
  isListing = false,
  models,
  providers,
  routes,
}: {
  errors?: ModelList["errors"];
  isListing?: boolean;
  models: AIGatewayModel.Type[];
  providers: readonly AIGatewayProviderConfig.Type[];
  routes: ModelRouteTable;
}): ModelList {
  const listed = new Set(models.map((model) => model.params.providerConfigId));
  return {
    connections: providers.map((config) => ({
      billingURL: billingURLOf(config),
      id: config.id,
      ...(isListing && !listed.has(config.id) && { isLoading: true as const }),
      ...(isLocalConnection(config) && { isLocal: true as const }),
      name: config.displayName || getProviderMetadata(config.type).name,
      type: config.type,
    })),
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
