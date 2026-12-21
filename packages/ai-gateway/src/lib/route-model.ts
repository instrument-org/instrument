import {
  type AIProviderConfigId,
  type AIProviderType,
} from "@instrument-org/shared";

import { type AIGatewayModel } from "../schemas/model";
import { AIGatewayModelURI } from "../schemas/model-uri";
import { findReplacement } from "./find-replacement";

/**
 * The connection this computer settled on for a model a stored URI names
 * through a connection it does not have, by `routeKeyOf`: kept on this
 * computer only, so a chat another computer last chose for always goes
 * through the same one here.
 */
export type ModelRouteTable = Readonly<Record<string, string>>;

/** Where this computer keeps its routes, read whole and added to one at a time. */
export interface ModelRoutes {
  read(): ModelRouteTable;
  remember(key: string, providerConfigId: string): void;
  /** {@link routeModel}'s `unavailable`, read at each send. */
  unavailable(): ReadonlySet<string>;
}

export const noopModelRoutes: ModelRoutes = {
  read: () => ({}),
  remember: () => undefined,
  unavailable: () => new Set(),
};

/** One of this computer's connections, in the order they were added. */
export interface ModelConnection {
  id: AIProviderConfigId;
  type: AIProviderType;
}

/** The route table's key for a model reached through a kind of provider. */
export function routeKeyOf(provider: AIProviderType, canonicalId: string) {
  return `${provider}:${canonicalId}`;
}

export type ModelRoute =
  /** The URI's own connection is on this computer: used as it is. */
  | { kind: "exact"; uri: AIGatewayModelURI.Type }
  /** Another computer's connection, reached through the one this computer remembered. */
  | { kind: "remembered"; uri: AIGatewayModelURI.Type }
  /**
   * Another computer's connection, reached through the first connection of
   * the same kind here that lists the model, to remember under `key`.
   */
  | {
      key: string;
      kind: "found";
      providerConfigId: AIProviderConfigId;
      uri: AIGatewayModelURI.Type;
    }
  /**
   * The connection it goes through lists models and this is not one of them,
   * but a newer release of it is: that release, on the same connection.
   */
  | { kind: "replaced"; uri: AIGatewayModelURI.Type }
  /** Nothing here reaches it without crossing to another kind of provider. */
  | { kind: "none" };

/**
 * Which URI this computer sends a stored model URI as. Never crosses
 * provider kinds and never consults anything but its inputs, so the composer
 * and the send, given the same inputs, always agree:
 *
 * 1. the URI's own connection, when this computer has it, and none when
 *    it is one of this computer's `unavailable` ones, so a chat on an
 *    account turned off or signed out never sends through another account
 *    of the same kind;
 * 2. the connection this computer remembered for the model and its kind;
 * 3. the first connection of the same kind, in the order added, that lists
 *    the model, preferring one that does not restrict it;
 * 4. none, for the caller's "gone" status.
 *
 * A connection that lists models but dropped this one answers with the newest
 * release of it that it does list (`replaced`). The stored URI stays as the
 * person chose it, so a model listed again is used again.
 *
 * A caller that has no list yet still gets steps 1 and 2.
 */
export function routeModel({
  connections,
  models,
  routes,
  unavailable,
  uri,
}: {
  connections: readonly ModelConnection[];
  models: readonly AIGatewayModel.Type[];
  routes: ModelRouteTable;
  /** This computer's connections that are turned off or signed out without the person asking, by id. */
  unavailable?: ReadonlySet<string>;
  uri: string;
}): ModelRoute {
  const parsed = AIGatewayModelURI.parse(uri);
  if (!parsed.ok) {
    return { kind: "none" };
  }
  const { author, canonicalId, params } = parsed.value;
  if (connections.some((c) => c.id === params.providerConfigId)) {
    return (
      replaced(models, [params.providerConfigId], canonicalId) ?? {
        kind: "exact",
        uri: AIGatewayModelURI.Schema.parse(uri),
      }
    );
  }
  if (unavailable?.has(params.providerConfigId)) {
    return { kind: "none" };
  }

  const sameKind = connections.filter((c) => c.type === params.provider);
  const key = routeKeyOf(params.provider, canonicalId);
  const remembered = sameKind.find((c) => c.id === routes[key]);
  if (remembered) {
    return (
      replaced(models, [remembered.id], canonicalId) ?? {
        kind: "remembered",
        uri:
          listed(models, remembered.id, canonicalId)?.uri ??
          AIGatewayModelURI.fromModel({
            author,
            canonicalId: AIGatewayModelURI.CanonicalIdSchema.parse(canonicalId),
            params: { ...params, providerConfigId: remembered.id },
          }),
      }
    );
  }

  const offers = sameKind.flatMap((c) => {
    const model = listed(models, c.id, canonicalId);
    return model ? [model] : [];
  });
  const found = offers.find((m) => !m.restricted) ?? offers[0];
  return found
    ? {
        key,
        kind: "found",
        providerConfigId: found.params.providerConfigId,
        uri: found.uri,
      }
    : (replaced(
        models,
        sameKind.map((c) => c.id),
        canonicalId,
      ) ?? { kind: "none" });
}

/** The newer release to use when none of these connections lists the model. */
function replaced(
  models: readonly AIGatewayModel.Type[],
  providerConfigIds: readonly string[],
  canonicalId: string,
): Extract<ModelRoute, { kind: "replaced" }> | undefined {
  if (providerConfigIds.some((id) => listed(models, id, canonicalId))) {
    return undefined;
  }
  const replacement = findReplacement(
    canonicalId,
    models.filter((m) => providerConfigIds.includes(m.params.providerConfigId)),
  );
  return replacement && { kind: "replaced", uri: replacement.uri };
}

function listed(
  models: readonly AIGatewayModel.Type[],
  providerConfigId: string,
  canonicalId: string,
) {
  return models.find(
    (m) =>
      m.params.providerConfigId === providerConfigId &&
      m.canonicalId === canonicalId,
  );
}
