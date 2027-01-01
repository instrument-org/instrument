import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";

import { type ModelAccess } from "../../model-access/model-access";

/**
 * The connections main signs in to and the accounts signed out without the
 * person asking, as main reads them (`ModelAccess.getAIProviderConfigs`
 * and `modelRoutes.unavailable`), and whether it has read Claude Code's
 * (`claudeAccount.isRead`), for the host to read synchronously. The
 * saved keys, the ChatGPT and Grok accounts, the connections turned off,
 * the routes and the model caches are the host's own (`model-access/`).
 */
export interface ModelsState {
  /** Who each Claude account is, by its id, where Claude Code has said: its address and organization. */
  claudeAccountIdentities: Record<string, { email: string; orgId: string }>;
  /** Whether main has read every Claude account's sign-in: until it has, one with no connection is not known to be signed out (`claudeAccount.isRead`). */
  claudeAccountsRead: boolean;
  /** The connections main signs in to: Instrument's and the accounts', whether turned off or not (`getAIProviderConfigs`). */
  providerConfigs: AIGatewayProviderConfig.Type[];
  /** The accounts signed out without the person asking, by id (`modelRoutes.unavailable`). */
  unavailableProviders: string[];
}

/** `ModelsState` read from the `models` service's own functions, as main or a test has them; either may be left out. */
export function modelsStateOf(
  models: Partial<Pick<ModelAccess, "getAIProviderConfigs">> & {
    claudeAccount?: Pick<
      NonNullable<ModelAccess["claudeAccount"]>,
      "isRead"
    > & {
      identities?: () => ModelsState["claudeAccountIdentities"];
    };
    modelRoutes?: Pick<NonNullable<ModelAccess["modelRoutes"]>, "unavailable">;
  },
): ModelsState {
  return {
    claudeAccountIdentities: models.claudeAccount?.identities?.() ?? {},
    claudeAccountsRead: models.claudeAccount?.isRead() ?? true,
    providerConfigs: models.getAIProviderConfigs?.() ?? [],
    unavailableProviders: [...(models.modelRoutes?.unavailable() ?? [])],
  };
}
