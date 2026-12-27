import {
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  findReplacement,
  type ModelChoice,
} from "@instrument-org/ai-gateway/electron";
import {
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  holdsBackModels,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";

import { localRecordsLayout } from "../local-records/local-layout";
import { mayDeviceBeInUse } from "../records/device-file";
import { modelPicks } from "../settings/model-picks";
import { type ModelKind } from "../settings/settings-store";
import { getWorkspaceConfig } from "../workspace-config";
import { chatGPTAccountPlan, chatGPTAccountsStatus } from "./chatgpt-account";
import { grokAccountsStatus } from "./grok-account";
import { fetchModels, imageModels, videoModels } from "./model-list";

/** A model another computer picked, as this one runs it. */
export interface FollowedModel {
  /** Its effort and Fast, for a chat model. */
  choice: ModelChoice | undefined;
  /** The connection of this computer it runs on. */
  connectionId: string;
  model: AIGatewayModelURI.Type;
  name: string;
}

/** A model one connection lists. */
interface ListedModel {
  name: string;
  uri: AIGatewayModelURI.Type;
}

/**
 * The model a computer with none of its own starts on: the newest one picked
 * by a person, or by a sign-in they made, on another of the workspace's
 * computers used within a month, that can run here. It is never stored for
 * being used, so it is asked for only where nothing is set here or what the
 * app set gives way, and it follows each pick made there until this computer
 * has its own.
 *
 * Running it spends what the connection here has, so one that can't be told
 * to run here is passed over for the next newest: `connectionHereFor` says
 * on which connection, and that one's list has to have the model.
 *
 * It answers from what is read here so far. With `waits`, it first waits for
 * the other computers' picks for a limited time, as the app has to before it
 * sets a model of its own.
 */
export async function followedModel(
  kind: ModelKind,
  { waits = false }: { waits?: boolean } = {},
): Promise<FollowedModel | undefined> {
  const picks = modelPicks();
  if (!picks.isRead(kind)) {
    return undefined;
  }
  if (waits) {
    await picks.readElsewhere();
  }
  const { workspaceMachineDir } = getWorkspaceConfig();
  const { devicesDir } = localRecordsLayout(workspaceMachineDir);
  for (const { device, pick } of picks.pickedElsewhere(kind)) {
    if (await mayDeviceBeInUse({ device, devicesDir })) {
      const here = await modelHere(kind, pick.model);
      if (here) {
        return { ...here, choice: pick.choice };
      }
    }
  }
  return undefined;
}

/** A model another computer's URI names, as a connection of this one lists it. */
async function modelHere(
  kind: ModelKind,
  uri: string,
): Promise<Omit<FollowedModel, "choice"> | undefined> {
  const parsed = AIGatewayModelURI.parse(uri);
  const connection = parsed.ok
    ? connectionHereFor(parsed.value.params)
    : undefined;
  if (!parsed.ok || !connection || !(await isPlanReady(connection))) {
    return undefined;
  }
  const { author, canonicalId } = parsed.value;
  const model =
    kind === "chat-model"
      ? chatModelIn(await chatModelsOf(connection), canonicalId)
      : (await mediaModelsOf(kind, connection)).find((each) => {
          const listed = AIGatewayModelURI.parse(each.uri);
          return (
            listed.ok &&
            listed.value.author === author &&
            listed.value.canonicalId === canonicalId
          );
        });
  return (
    model && {
      connectionId: connection.id,
      model: model.uri,
      name: model.name.trim(),
    }
  );
}

/**
 * The connection of this computer that is the one a pick made on another
 * names: the same one, or the only one here of its kind, as an id is a
 * computer's own. With several of the kind there is no telling which was
 * meant, one signed out or turned off here counted among them, and the same
 * one signed out or turned off is not another's to replace, as in
 * `routeModel`. Never a Claude account, since the first one has the same id
 * on every computer whoever is signed in to it, and only by its id a server
 * that speaks OpenAI's API, since the kind says nothing of which it is.
 */
function connectionHereFor({
  provider,
  providerConfigId,
}: AIGatewayModelURI.Params): AIGatewayProviderConfig.Type | undefined {
  if (provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type) {
    return undefined;
  }
  const { getAIProviderConfigs, modelRoutes } = getWorkspaceConfig();
  if (modelRoutes?.unavailable().has(providerConfigId)) {
    return undefined;
  }
  const ofKind = getAIProviderConfigs().filter(({ type }) => type === provider);
  return (
    ofKind.find(({ id }) => id === providerConfigId) ??
    (idsOfKind(provider).size === 1 && provider !== "openai-compatible"
      ? ofKind[0]
      : undefined)
  );
}

/** Every connection of a kind this computer has, by id: on, turned off, or an account that is signed out or can't use its plan. */
function idsOfKind(kind: AIGatewayProviderConfig.Type["type"]): Set<string> {
  const { allAIProviderConfigs, getAIProviderConfigs } = getWorkspaceConfig();
  const connections = (allAIProviderConfigs ?? getAIProviderConfigs)().filter(
    ({ type }) => type === kind,
  );
  const accounts =
    kind === "chatgpt-account"
      ? chatGPTAccountsStatus().accounts
      : kind === "grok-account"
        ? grokAccountsStatus().accounts
        : [];
  return new Set([...connections, ...accounts].map(({ id }) => id));
}

/**
 * Whether an account is known to have a plan that runs its models: what the
 * platform says of Instrument's, xAI of Grok's, and the account's own token
 * of ChatGPT's. Any other connection is a key or a server, with no plan to
 * ask about.
 */
async function isPlanReady({
  id,
  type,
}: AIGatewayProviderConfig.Type): Promise<boolean> {
  switch (type) {
    case "chatgpt-account": {
      const plan = chatGPTAccountPlan(id);
      return plan !== undefined && plan !== "free";
    }
    case "grok-account": {
      const account = grokAccountsStatus().accounts.find(
        (each) => each.id === id,
      );
      return account?.state === "signed-in" && account.plan !== undefined;
    }
    case OUR_PROVIDER_CONFIG.type: {
      const { accountState } = getWorkspaceConfig();
      const state =
        accountState?.lastRead()?.state ?? (await accountState?.read());
      return state !== undefined && !holdsBackModels({ state });
    }
    default: {
      return true;
    }
  }
}

/** A connection's chat models as last listed, or listed now where they never were. */
async function chatModelsOf(
  connection: AIGatewayProviderConfig.Type,
): Promise<AIGatewayModel.Type[]> {
  const config = getWorkspaceConfig();
  return (
    config.modelCache.read(connection.cacheIdentifier) ??
    (
      await fetchModels({
        ...config,
        getAIProviderConfigs: () => [connection],
      })
    ).models
  );
}

/** The model a list has under an id, or the newer release a list without it has, as `routeModel` answers for a chat's. */
function chatModelIn(
  models: AIGatewayModel.Type[],
  canonicalId: string,
): AIGatewayModel.Type | undefined {
  const listed = models.find((each) => each.canonicalId === canonicalId);
  return listed
    ? listed.restricted
      ? undefined
      : listed
    : findReplacement(canonicalId, models);
}

/** A connection's image or video models, as `chatModelsOf` reads its chat models. */
async function mediaModelsOf(
  kind: Exclude<ModelKind, "chat-model">,
  connection: AIGatewayProviderConfig.Type,
): Promise<ListedModel[]> {
  const config = {
    ...getWorkspaceConfig(),
    getAIProviderConfigs: () => [connection],
  };
  const listed =
    kind === "image-model" ? imageModels(config) : videoModels(config);
  return ((await listed.known()) ?? (await listed.list())).models;
}
