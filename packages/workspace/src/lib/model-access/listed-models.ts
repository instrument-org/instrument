import {
  type AIGatewayModel,
  AIGatewayModelURI,
  findReplacement,
  modelChoicesFor,
  modelDetailsFor,
  routeKeyOf,
} from "@instrument-org/ai-gateway";
import { type ListedModel } from "../records/device-models-file";
import { pick, shake } from "radashi";

/**
 * The models this computer lists for the others, from its own: one row per
 * kind of provider and model, with every connection that lists it, leaving
 * out the ones an account may not run, each with what the model picker shows
 * of it, its choices and details card as the picker's list adds them. The
 * one new chats start on is the default, by its kind and model, since
 * another connection of its kind may list it first.
 */
export function listedModelsOf(
  models: readonly AIGatewayModel.Type[],
  defaultURI: string | undefined,
): ListedModel[] {
  const parsedDefault =
    defaultURI === undefined
      ? undefined
      : AIGatewayModelURI.parse(defaultURI).getOrNull();
  const defaultKey = parsedDefault && defaultKeyIn(models, parsedDefault);
  const listed = new Map<string, ListedModel>();
  for (const model of models) {
    const key = routeKeyOf(model.params.provider, model.canonicalId);
    if (model.restricted) {
      continue;
    }
    const already = listed.get(key);
    if (already) {
      already.connections?.push(model.params.providerConfigId);
      continue;
    }
    listed.set(key, {
      ...(key === defaultKey ? { default: true } : {}),
      connections: [model.params.providerConfigId],
      id: model.canonicalId,
      name: model.name,
      provider: model.params.provider,
      ...shake({
        ...pick(model, PICKER_FIELDS),
        choices: modelChoicesFor(model),
        details: modelDetailsFor(model),
      }),
    });
  }
  return [...listed.values()];
}

/** The default's key, or its newer release's where its kind no longer lists it, as `routeModel` reaches it. */
function defaultKeyIn(
  models: readonly AIGatewayModel.Type[],
  {
    canonicalId,
    params,
  }: { canonicalId: string; params: AIGatewayModel.Type["params"] },
) {
  const sameKind = models.filter((m) => m.params.provider === params.provider);
  const reached = sameKind.some((m) => m.canonicalId === canonicalId)
    ? canonicalId
    : (findReplacement(canonicalId, sameKind)?.canonicalId ?? canonicalId);
  return routeKeyOf(params.provider, reached);
}

/**
 * What another computer's picker shows of a model, as the gateway gives it.
 * Nothing of the connection it came through (`params`, `uri`,
 * `providerName`), which the list gives by id, or that only this account
 * says (`restricted`).
 */
const PICKER_FIELDS = [
  "aboutUrl",
  "author",
  "autoCompactTokenLimit",
  "contextLength",
  "description",
  "family",
  "fast",
  "features",
  "maker",
  "note",
  "offeredEfforts",
  "pricing",
  "providerId",
  "reasoning",
  "releasedAt",
  "replacedBy",
  "sourceModelId",
  "tags",
] as const satisfies readonly (keyof AIGatewayModel.Type)[];
