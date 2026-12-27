import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";

import { type WorkspaceConfig } from "../../../types";

/**
 * The connections main signs in to and the accounts signed out without the
 * person asking, as main reads them (`WorkspaceConfig.getAIProviderConfigs`
 * and `modelRoutes.unavailable`), and whether it has read Claude Code's
 * (`claudeAccount.isRead`), for the host to read synchronously. The
 * saved keys, the ChatGPT and Grok accounts, the connections turned off,
 * the routes and the model caches are the host's own (`model-access/`).
 */
export interface ModelsState {
  /** Whether main has read every Claude account's sign-in: until it has, one with no connection is not known to be signed out (`claudeAccount.isRead`). */
  claudeAccountsRead: boolean;
  /** The connections main signs in to: Instrument's and the accounts', whether turned off or not (`getAIProviderConfigs`). */
  providerConfigs: AIGatewayProviderConfig.Type[];
  /** The accounts signed out without the person asking, by id (`modelRoutes.unavailable`). */
  unavailableProviders: string[];
}

/** `ModelsState` read from a config's own functions, as main or a test has it; a test's config may leave either out. */
export function modelsStateOf(
  config: Partial<Pick<WorkspaceConfig, "getAIProviderConfigs">> & {
    claudeAccount?: Pick<
      NonNullable<WorkspaceConfig["claudeAccount"]>,
      "isRead"
    >;
    modelRoutes?: Pick<
      NonNullable<WorkspaceConfig["modelRoutes"]>,
      "unavailable"
    >;
  },
): ModelsState {
  return {
    claudeAccountsRead: config.claudeAccount?.isRead() ?? true,
    providerConfigs: config.getAIProviderConfigs?.() ?? [],
    unavailableProviders: [...(config.modelRoutes?.unavailable() ?? [])],
  };
}
