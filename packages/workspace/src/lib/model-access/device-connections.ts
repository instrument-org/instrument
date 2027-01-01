import {
  type AIGatewayProviderConfig,
  getProviderMetadata,
  readModelURI,
} from "@instrument-org/ai-gateway";
import {
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  GROK_ACCOUNT_PROVIDER_CONFIG,
} from "@instrument-org/shared";

import { publisher } from "../../rpc/publisher";
import { type DeviceId } from "../../schemas/device-id";
import { whenWorkspaceHasOtherDevice } from "../records/device-file";
import {
  isSameConnectionList,
  type ListedConnection,
  readDeviceConnections,
  writeDeviceConnectionsFile,
} from "../records/device-connections-file";
import { signedOutChatGPTAccounts } from "./chatgpt-account";
import {
  claudeUsageReading,
  type ClaudeUsageReading,
  forgetSignedOutUsage,
  startClaudeUsageReads,
} from "./claude-usage";
import { effectiveDefaultModelURI } from "./default-model";
import { cachedModels } from "./device-models";
import { keepDeviceListing } from "./device-listing";
import { signedOutGrokAccounts } from "./grok-account";
import { type ModelAccess } from "./model-access";

/** An account signed out without the person asking, with the name it has where its plan has several. */
interface SignedOutAccount {
  id: string;
  label?: string;
  type: keyof typeof ACCOUNT_NAMES;
}

/** What an account is called where it is its plan's only one. */
const ACCOUNT_NAMES = {
  [CHATGPT_ACCOUNT_PROVIDER_CONFIG.type]:
    CHATGPT_ACCOUNT_PROVIDER_CONFIG.displayName,
  [CLAUDE_ACCOUNT_PROVIDER_CONFIG.type]:
    CLAUDE_ACCOUNT_PROVIDER_CONFIG.displayName,
  [GROK_ACCOUNT_PROVIDER_CONFIG.type]: GROK_ACCOUNT_PROVIDER_CONFIG.displayName,
};

/**
 * Keeps this computer's `connections.json` in the workspace current
 * (`records/device-connections-file.ts`, `keepDeviceListing`): what another
 * device needs to offer the accounts behind the models in `models.json`.
 * Written as the connections, their models, the default or an account's
 * usage change, from what this computer keeps for itself. A Claude
 * account's usage is read for it from when another device uses the
 * workspace.
 */
export function startDeviceConnections(
  access: ModelAccess,
  {
    deviceId,
    devicesDir,
    settleMs,
  }: {
    deviceId: DeviceId;
    /** The local copy's devices folder (`runningDevicesFolder`). */
    devicesDir: string;
    settleMs?: number;
  },
): void {
  const update = keepDeviceListing({
    deviceId,
    devicesDir,
    isSame: isSameConnectionList,
    list: async () => {
      const { configs, models } = cachedModels(access);
      if (configs.length > 0 && models.length === 0) {
        return undefined;
      }
      const defaultURI = await effectiveDefaultModelURI(access).catch(
        () => undefined,
      );
      return listedConnectionsOf({
        accounts: access.accountFingerprints?.() ?? {},
        configs,
        defaultId: defaultURI && readModelURI(defaultURI)?.providerConfigId,
        lists: new Set(
          models
            .filter(({ restricted }) => !restricted)
            .map(({ params }) => params.providerConfigId),
        ),
        signedOut: [
          ...(await signedOutClaudeAccounts(access)),
          ...signedOutChatGPTAccounts(),
          ...signedOutGrokAccounts(),
        ],
        usageOf: claudeUsageReading,
      });
    },
    read: () => readDeviceConnections({ device: deviceId, devicesDir }),
    settleMs,
    what: "the connections this computer lists",
    write: (connections) =>
      writeDeviceConnectionsFile({ connections, device: deviceId, devicesDir }),
  });
  publisher.subscribe("models.listed", () => {
    update("models");
  });
  publisher.subscribe("models.changed", () => {
    forgetSignedOutUsage(access);
    update("connections");
  });
  publisher.subscribe("defaultModel.changed", () => {
    update("default model");
  });
  publisher.subscribe("claudeUsage.changed", () => {
    update("usage");
  });
  void whenWorkspaceHasOtherDevice({ device: deviceId, devicesDir }).then(
    async (found) => {
      // Main gives no Claude account a connection until it has read Claude Code.
      await access.claudeAccount?.statusKnown().catch(() => undefined);
      if (found) {
        startClaudeUsageReads(access);
      }
    },
  );
}

/**
 * The connections to list: each one that lists a model, in the order added,
 * then the accounts signed out without the person asking.
 */
function listedConnectionsOf({
  accounts,
  configs,
  defaultId,
  lists,
  signedOut,
  usageOf,
}: {
  /** Who each account is, by its connection's id. */
  accounts: Readonly<Partial<Record<string, string>>>;
  configs: readonly Pick<
    AIGatewayProviderConfig.Type,
    "displayName" | "id" | "type"
  >[];
  /** The connection new chats start on. */
  defaultId: string | undefined;
  /** The ones that list a model this computer can run. */
  lists: ReadonlySet<string>;
  signedOut: readonly SignedOutAccount[];
  usageOf: (id: string) => ClaudeUsageReading | undefined;
}): ListedConnection[] {
  const whose = (id: string) => {
    const account = accounts[id];
    return account === undefined ? {} : { account };
  };
  const listed = configs.flatMap(({ displayName, id, type }) => {
    const usage = usageOf(id);
    return lists.has(id)
      ? [
          {
            ...whose(id),
            ...(id === defaultId ? { default: true } : {}),
            id,
            name: displayName || getProviderMetadata(type).name,
            provider: type,
            ...(usage ? { usage: inWholePercents(usage) } : {}),
          },
        ]
      : [];
  });
  return [
    ...listed,
    ...signedOut
      .filter(({ id }) => !lists.has(id))
      .map(({ id, label, type }) => ({
        ...whose(id),
        id,
        name: label ?? ACCOUNT_NAMES[type],
        provider: type,
        signedOut: true,
      })),
  ];
}

/** A reading as people see it, so a reply that moved a limit by less than a percent writes no file. */
function inWholePercents(usage: ClaudeUsageReading): ClaudeUsageReading {
  return {
    ...usage,
    windows: usage.windows.map((window) => ({
      ...window,
      used: Math.floor(window.used),
    })),
  };
}

/** The Claude accounts signed out without the person asking, as main last read them. */
async function signedOutClaudeAccounts(
  access: ModelAccess,
): Promise<SignedOutAccount[]> {
  const status = await access.claudeAccount?.status({}).catch(() => undefined);
  const accounts = status?.accounts ?? [];
  return accounts.flatMap(({ id, kind, label }) =>
    kind === "signed-out"
      ? [
          {
            id,
            ...(accounts.length > 1 && { label }),
            type: CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
          },
        ]
      : [],
  );
}
