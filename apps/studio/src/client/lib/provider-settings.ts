import { type SettingsRequest } from "@/client/atoms/settings-modal";
import {
  type AIProviderType,
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  GROK_ACCOUNT_PROVIDER_CONFIG,
  OUR_MODELS,
} from "@instrument-org/shared";

/** The plans whose accounts share one row in Settings, named by their type. */
const PLAN_ACCOUNTS: ReadonlySet<AIProviderType> = new Set([
  CHATGPT_ACCOUNT_PROVIDER_CONFIG.type,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
  GROK_ACCOUNT_PROVIDER_CONFIG.type,
]);

/**
 * Where in Settings a connection is: the account for Instrument, a plan's own
 * row, or a key's by its config id. AI providers alone where neither is known.
 */
export function providerSettingsRequest({
  configId,
  provider,
}: {
  configId: string | undefined;
  provider: AIProviderType | undefined;
}): SettingsRequest {
  if (provider === OUR_MODELS.providerType) {
    return { tab: "Account" };
  }
  const setting =
    provider !== undefined && PLAN_ACCOUNTS.has(provider)
      ? provider
      : configId && `provider:${configId}`;
  return { tab: "Providers", ...(setting && { setting }) };
}
