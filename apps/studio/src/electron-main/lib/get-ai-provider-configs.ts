import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { claudeAccountProviderConfigs } from "@/electron-main/lib/claude-account";
import { getToken } from "@/electron-main/platform-api/utils";
import { publisher } from "@/electron-main/rpc/publisher";
import { getNoticesStore } from "@/electron-main/stores/machine/notices";
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/electron";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { type ModelsService } from "@instrument-org/workspace/workspace-host-protocol";

type HostConnections = Parameters<
  NonNullable<ModelsService["noteConnections"]>
>[0];

/**
 * The ChatGPT and Grok accounts and the saved keys, without their tokens
 * and keys, the people the accounts name, and the connections turned off,
 * as the host last told them (`noteConnections`): the host keeps them all.
 * None before it first does.
 */
let fromHost: HostConnections = {
  accounts: [],
  disabled: [],
  keys: [],
  people: [],
};

let firstTold: () => void = () => undefined;
const told = new Promise<void>((resolve) => {
  firstTold = resolve;
});

/** Settles once the host has first told its connections. */
export function hostConnectionsTold(): Promise<void> {
  return told;
}

/** Takes in what the host told of its connections, for main's readers of them. */
export function noteHostConnections(connections: HostConnections): void {
  fromHost = connections;
  firstTold();
  publisher.publish("provider-config.updated", null);
}

/** The people the ChatGPT and Grok accounts kept here name, as the host last told them. */
export function hostAccountPeople(): HostConnections["people"] {
  return fromHost.people;
}

/** The connections turned off in Settings, as the host last told them. */
function getDisabledProviderConfigIds(): ReadonlySet<string> {
  return new Set(fromHost.disabled);
}

/**
 * The connections every model path reaches, as main shows them: all of
 * them but the ones turned off in Settings, the accounts and saved keys as
 * the host told them, without their tokens and keys. Only for listing
 * them; the host sends.
 */
export function getAIProviderConfigs(): AIGatewayProviderConfig.Type[] {
  const disabled = getDisabledProviderConfigIds();
  return getAllAIProviderConfigs().filter(({ id }) => !disabled.has(id));
}

/** The accounts signed out without the person asking, by id. */
export function signedOutProviderConfigIds(): ReadonlySet<string> {
  return new Set(Object.keys(getNoticesStore().store.signedOut));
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
  return [
    ...mainProviderConfigs(),
    ...[...fromHost.accounts, ...fromHost.keys].map((connection) => ({
      ...connection,
      apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
    })),
  ];
}
