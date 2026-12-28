import { AIGatewayTypedError, fetchModel } from "@instrument-org/ai-gateway";
import { readModelURI } from "@instrument-org/ai-gateway/client";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";

import { report } from "../reporter";
import { type ModelAccess } from "./model-access";
import { claudeAccountsRead } from "./model-list";

/**
 * The model `modelURI` names, as this computer's connections reach it now
 * (`fetchModel`). One on a Claude account with no connection waits for main
 * to read Claude Code, and while that can't be read answers so, rather than
 * that there is no such connection.
 */
export async function findModel(
  access: Pick<
    ModelAccess,
    "claudeAccount" | "getAIProviderConfigs" | "modelCache" | "modelRoutes"
  >,
  modelURI: AIGatewayModelURI.Type,
) {
  const named = readModelURI(modelURI);
  const isUnread =
    named?.provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type &&
    !access
      .getAIProviderConfigs()
      .some(({ id }) => id === named.providerConfigId) &&
    !(await claudeAccountsRead(access));
  const found = await fetchModel({
    captureException: report,
    configs: access.getAIProviderConfigs(),
    modelCache: access.modelCache,
    modelRoutes: access.modelRoutes,
    modelURI,
  });
  return isUnread && !found.ok
    ? {
        error: new AIGatewayTypedError.Fetch(
          "Couldn’t read your Claude account from Claude Code. Try again.",
        ),
        ok: false as const,
      }
    : found;
}
