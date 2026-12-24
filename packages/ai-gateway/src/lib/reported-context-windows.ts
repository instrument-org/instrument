/**
 * Context windows a provider reported while serving a model, which outrank
 * the catalog's figure: a Claude account's Claude Code says at the end of each
 * turn how large a window it ran the model in, and a server the person runs
 * says how large a window it loaded the model with. Kept for as long as this
 * process runs, so the catalog's figure stands in until the model has
 * answered once.
 *
 * Its own entry point, apart from the provider stack, so the context budget
 * can read it without loading every provider SDK.
 */

/** Which model, as one provider connection serves it. */
interface ServedModel {
  params: { providerConfigId: string };
  providerId: string;
}

const reported = new Map<string, number>();
const listeners = new Set<(model: ServedModel, tokens: number) => void>();

function keyOf(model: ServedModel) {
  return JSON.stringify([model.params.providerConfigId, model.providerId]);
}

export function noteReportedContextLength(model: ServedModel, tokens: number) {
  if (!Number.isInteger(tokens) || tokens <= 0) {
    return;
  }
  const key = keyOf(model);
  if (reported.get(key) === tokens) {
    return;
  }
  reported.set(key, tokens);
  const { params, providerId } = model;
  for (const listener of listeners) {
    listener(
      { params: { providerConfigId: params.providerConfigId }, providerId },
      tokens,
    );
  }
}

/** The window the provider last reported for `model`, if it has reported one. */
export function reportedContextLength(model: ServedModel): number | undefined {
  return reported.get(keyOf(model));
}

/** Calls `listener` with a model and its window whenever the window reported for it changes. */
export function onReportedContextLength(
  listener: (model: ServedModel, tokens: number) => void,
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
