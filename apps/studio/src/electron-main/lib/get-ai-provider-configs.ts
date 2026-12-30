import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { hostConnections } from "@/electron-main/lib/agent-facts";
import { claudeAccountProviderConfigs } from "@/electron-main/lib/claude-account";
import { getToken } from "@/electron-main/platform-api/utils";
import { getNoticesStore } from "@/electron-main/stores/machine/notices";
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/electron";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";

/** The people the ChatGPT and Grok accounts kept here name, as the host last told them. */
export function hostAccountPeople() {
  return hostConnections()?.people ?? [];
}

/**
 * The connections every model path reaches, as main shows them: all of
 * them but the ones turned off in Settings, the accounts and saved keys as
 * the host told them, without their tokens and keys. Only for listing
 * them; the host sends.
 */
export function getAIProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const disabled = new Set<string>(hostConnections()?.disabled);
  return getAllAIProviderConfigs().filter(({ id }) => !disabled.has(id));
}

/**
 * The Claude accounts signed out without the person asking, by id. The host
 * knows its own ChatGPT and Grok accounts.
 */
export function signedOutProviderConfigIds(): ReadonlySet<string> {
  return new Set(
    Object.entries(getNoticesStore().store.signedOut).flatMap(
      ([id, { type }]) =>
        type === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type ? [id] : [],
    ),
  );
}

/**
 * The connections main signs in to: Instrument's while the person is
 * signed in, and the Claude account while the Claude Code CLI is signed in
 * to one, whether turned off or not. The host has them in its copy of
 * main's state.
 */
export function mainProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const token = getToken();
  return [
    ...(token
      ? [
          {
            ...OUR_PROVIDER_CONFIG,
            apiKey: token,
            baseURL: `${platformApiBaseUrl()}/gateway/openrouter`,
          },
        ]
      : []),
    ...claudeAccountProviderConfigs(),
  ];
}

/**
 * Every connection, turned off or not: main's, then the accounts and the
 * saved keys as the host told them.
 */
export function getAllAIProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const { accounts = [], keys = [] } = hostConnections() ?? {};
  return [
    ...mainProviderConfigs(),
    ...[...accounts, ...keys].map((connection) => ({
      ...connection,
      apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
    })),
  ];
}
