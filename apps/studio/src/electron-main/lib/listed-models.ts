import {
  type AIGatewayModel,
  AIGatewayModelURI,
  routeKeyOf,
} from "@instrument-org/ai-gateway";
import type { ListedModel } from "@instrument-org/workspace/electron";

/**
 * The models this computer lists for the others, from its own: one row per
 * kind of provider and model, whichever connection lists it, leaving out
 * the ones the account may not run. The one new chats start on is the
 * default, by its kind and model, since another connection of its kind may
 * list it first.
 */
export function listedModelsOf(
  models: readonly AIGatewayModel.Type[],
  defaultURI: string | undefined,
): ListedModel[] {
  const parsedDefault =
    defaultURI === undefined
      ? undefined
      : AIGatewayModelURI.parse(defaultURI).getOrNull();
  const defaultKey =
    parsedDefault &&
    routeKeyOf(parsedDefault.params.provider, parsedDefault.canonicalId);
  const listed = new Map<string, ListedModel>();
  for (const model of models) {
    const key = routeKeyOf(model.params.provider, model.canonicalId);
    if (model.restricted || listed.has(key)) {
      continue;
    }
    listed.set(key, {
      ...(key === defaultKey ? { default: true } : {}),
      id: model.canonicalId,
      name: model.name,
      provider: model.params.provider,
    });
  }
  return [...listed.values()];
}
