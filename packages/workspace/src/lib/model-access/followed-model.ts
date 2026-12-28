import {
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  findReplacement,
} from "@instrument-org/ai-gateway/electron";
import {
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  holdsBackModels,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";

import { localRecordsLayout } from "../local-records/local-layout";
import { mayDeviceBeInUse } from "../records/device-file";
import { type FollowedModel, modelPicks } from "../settings/model-picks";
import { type ModelKind } from "../settings/settings-store";
import { workspacePlaces } from "../workspace-places";
import { chatGPTAccountPlan, chatGPTAccountsStatus } from "./chatgpt-account";
import { grokAccountsStatus } from "./grok-account";
import { fetchModels, imageModels, videoModels } from "./model-list";
import { type ModelAccess } from "./model-access";

/** The model of a kind this computer uses: its own, whoever chose it, or with none, the one it follows (`followedModel`). */
export async function ownOrFollowedModel(access: ModelAccess, kind: ModelKind) {
  const inUse = modelPicks().inUse(kind);
  return inUse && inUse.from !== "followed"
    ? inUse
    : followedModel(access, kind);
}

/**
 * The model a computer with none of its own starts on: the newest one picked
 * by a person, or by a sign-in they made, on another of the workspace's
 * computers used within a month, that can run here. It is asked for only
 * where nothing is set here or what the app set gives way.
 *
 * It is kept here once followed (`ModelPicks.follow`), never in the store,
 * and stays until a later pick can run here or this computer has a model of
 * its own. So a plan that ended or can't be asked about, a list that failed,
 * or a second account of the kind leaves new chats on it, as on a model
 * chosen here.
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
  access: ModelAccess,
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
  const last = picks.followed(kind);
  const { workspaceMachineDir } = workspacePlaces();
  const { devicesDir } = localRecordsLayout(workspaceMachineDir);
  for (const { at, device, pick } of picks.pickedElsewhere(kind)) {
    if (last && at.getTime() <= last.at) {
      break;
    }
    if (await mayDeviceBeInUse({ device, devicesDir })) {
      const model = await modelHere(access, kind, pick.model);
      if (model) {
        const followed = { at: at.getTime(), choice: pick.choice, model };
        await picks.follow(kind, followed);
        return followed;
      }
    }
  }
  return last;
}

/** A model another computer's URI names, as a connection of this one lists it. */
async function modelHere(
  access: ModelAccess,
  kind: ModelKind,
  uri: string,
): Promise<AIGatewayModelURI.Type | undefined> {
  const parsed = AIGatewayModelURI.parse(uri);
  const connection = parsed.ok
    ? connectionHereFor(access, parsed.value.params)
    : undefined;
  if (!parsed.ok || !connection || !(await isPlanReady(access, connection))) {
    return undefined;
  }
  const { author, canonicalId } = parsed.value;
  return kind === "chat-model"
    ? chatModelIn(await chatModelsOf(access, connection), canonicalId)?.uri
    : (await mediaModelsOf(access, kind, connection)).find((each) => {
        const listed = AIGatewayModelURI.parse(each);
        return (
          listed.ok &&
          listed.value.author === author &&
          listed.value.canonicalId === canonicalId
        );
      });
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
function connectionHereFor(
  access: ModelAccess,
  { provider, providerConfigId }: AIGatewayModelURI.Params,
): AIGatewayProviderConfig.Type | undefined {
  if (provider === CLAUDE_ACCOUNT_PROVIDER_CONFIG.type) {
    return undefined;
  }
  if (access.modelRoutes?.unavailable().has(providerConfigId)) {
    return undefined;
  }
  const ofKind = access
    .getAIProviderConfigs()
    .filter(({ type }) => type === provider);
  return (
    ofKind.find(({ id }) => id === providerConfigId) ??
    (idsOfKind(access, provider).size === 1 && provider !== "openai-compatible"
      ? ofKind[0]
      : undefined)
  );
}

/** Every connection of a kind this computer has, by id: on, turned off, or an account that is signed out or can't use its plan. */
function idsOfKind(
  access: Pick<ModelAccess, "allAIProviderConfigs" | "getAIProviderConfigs">,
  kind: AIGatewayProviderConfig.Type["type"],
): Set<string> {
  const connections = (
    access.allAIProviderConfigs?.() ?? access.getAIProviderConfigs()
  ).filter(({ type }) => type === kind);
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
async function isPlanReady(
  access: Pick<ModelAccess, "accountState">,
  { id, type }: AIGatewayProviderConfig.Type,
): Promise<boolean> {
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
      const { accountState } = access;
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
  access: ModelAccess,
  connection: AIGatewayProviderConfig.Type,
): Promise<AIGatewayModel.Type[]> {
  return (
    access.modelCache.read(connection.cacheIdentifier) ??
    (
      await fetchModels({
        getAIProviderConfigs: () => [connection],
        modelCache: access.modelCache,
        refreshExpiredCredentials: access.refreshExpiredCredentials,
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
  access: ModelAccess,
  kind: Exclude<ModelKind, "chat-model">,
  connection: AIGatewayProviderConfig.Type,
): Promise<AIGatewayModelURI.Type[]> {
  const onlyIt = {
    getAIProviderConfigs: () => [connection],
    imageModelCache: access.imageModelCache,
    refreshExpiredCredentials: access.refreshExpiredCredentials,
    videoModelCache: access.videoModelCache,
  };
  const listed =
    kind === "image-model" ? imageModels(onlyIt) : videoModels(onlyIt);
  const { models } = (await listed.known()) ?? (await listed.list());
  return models.map(({ uri }) => uri);
}
