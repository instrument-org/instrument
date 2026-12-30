import { AIGatewayTypedError, fetchModel } from "@instrument-org/ai-gateway";
import { readModelURI } from "@instrument-org/ai-gateway/client";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";

import { report } from "../reporter";
import { type ModelAccess } from "./model-access";
import { claudeAccountsRead, refreshExpired } from "./model-list";

/**
 * The model `modelURI` names, as this computer's connections reach it now
 * (`fetchModel`). One on a Claude account with no connection waits for main
 * to read Claude Code, and while that can't be read answers so, rather than
 * that there is no such connection. A model no list kept here names is asked
 * of the provider, each connection it may be on refreshed first where its
 * credential has expired.
 */
export async function findModel(
  access: Pick<
    ModelAccess,
    | "claudeAccount"
    | "getAIProviderConfigs"
    | "modelCache"
    | "modelRoutes"
    | "refreshExpiredCredentials"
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
  const sameKind = access
    .getAIProviderConfigs()
    .filter(({ type }) => type === named?.provider);
  const isListed = sameKind.some(({ cacheIdentifier }) =>
    access.modelCache
      .read(cacheIdentifier)
      ?.some(({ uri }) => uri === modelURI),
  );
  if (!isListed) {
    await refreshExpired(access, sameKind);
  }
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
