import { refusalError } from "./usage-limit-reset";

/** The Claude limits that cover every model on the account, as Claude Code names them. */
const ACCOUNT_LIMITS = new Set(["five_hour", "seven_day"]);

/** The Claude limits that cover one family of models, by the word its model ids carry. */
const FAMILY_LIMITS: Record<string, string | undefined> = {
  seven_day_opus: "opus",
  seven_day_sonnet: "sonnet",
};

/** The models a usage limit covers, where it is not the whole account's. */
export type LimitedModels = { family: string } | { modelId: string };

/**
 * Which limit a Claude refusal says was reached, as Claude Code names it.
 * Undefined where it did not say, as in every refusal recorded before the
 * body carried it.
 */
export function usageLimitReached(responseBody: unknown): string | undefined {
  const error = refusalError(responseBody);
  return error && "limit" in error && typeof error.limit === "string"
    ? error.limit
    : undefined;
}

/** The family of models a limit is on, or undefined where it is not on one. */
export function limitedFamily(
  limit: string | undefined,
): { family: string } | undefined {
  const family = limit === undefined ? undefined : FAMILY_LIMITS[limit];
  return family === undefined ? undefined : { family };
}

/**
 * The models a Claude refusal's limit covers: a family's, or only the model
 * refused where the refusal does not say. Undefined for the account's own.
 */
export function limitedModels(
  responseBody: unknown,
  refusedModelId: string,
): LimitedModels | undefined {
  const limit = usageLimitReached(responseBody);
  if (limit !== undefined && ACCOUNT_LIMITS.has(limit)) {
    return undefined;
  }
  return limitedFamily(limit) ?? { modelId: refusedModelId };
}

/** Whether a limit on `models` covers a model, by its canonical id. */
export function coversModel(models: LimitedModels, modelId: string): boolean {
  return "family" in models
    ? modelId.toLowerCase().includes(models.family)
    : modelId === models.modelId;
}
