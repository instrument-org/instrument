import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import { diskModelCache } from "@/electron-main/stores/machine/model-cache";
import { getDisabledProviderConfigIds } from "@/electron-main/stores/workspace/provider-configs";
import {
  getDefaultModelURI,
  setDefaultModelURI,
} from "@/electron-main/stores/workspace/preferences";
import {
  type AIGatewayModel,
  AIGatewayModelURI,
  chatGPTAccountDefaultModel,
  fetchModelResultsForProviders,
} from "@instrument-org/ai-gateway";
import { OUR_MODELS, OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import { DEFAULT_MODEL_SETTING } from "@/shared/actions";
import { isSignInAccountType } from "@/shared/notices";
import { modelWords, newestActionIn } from "@instrument-org/workspace/electron";

import { recordPersonAction } from "./actions";
import { captureFor } from "./capture-server-exception";
import { getAIProviderConfigs } from "./get-ai-provider-configs";
import {
  canRunInstrumentModels,
  lastReadHeldBackModels,
} from "./hosted-features";

/**
 * Makes a model the default, as the app chooses one on its own (a sign-in,
 * a sign-out, a key added): the action log keeps it as the app's change, and
 * only a choice that changed the default.
 */
function setDefaultModelAsApp(modelURI: AIGatewayModelURI.Type) {
  if (getDefaultModelURI() === modelURI) {
    return;
  }
  setDefaultModelURI(modelURI);
  recordPersonAction({
    by: "app",
    kind: "setting",
    name: DEFAULT_MODEL_SETTING,
    value: modelWords(modelURI),
  });
}

/**
 * Whether the app made this model the default, as the action log's newest
 * change of the default says. A log with no such line (the person keeps no
 * history, or cleared it), or one that can't be read, doesn't say, and the
 * default is then taken as the person's. A save of the model already the default is not a change, so one
 * the person only went along with is still the app's.
 */
async function isDefaultSetByApp(
  modelURI: AIGatewayModelURI.Type,
): Promise<boolean> {
  const change = await newestActionIn(
    workspaceMachineDir(),
    (action) =>
      action.kind === "setting" && action.name === DEFAULT_MODEL_SETTING,
  ).catch(() => undefined);
  return (
    change?.kind === "setting" &&
    change.by === "app" &&
    change.value === modelWords(modelURI)
  );
}

function isInstrumentModel(modelURI: AIGatewayModelURI.Type): boolean {
  const parsed = AIGatewayModelURI.parse(modelURI);
  return parsed.ok && parsed.value.params.provider === OUR_PROVIDER_CONFIG.type;
}

/**
 * Whether the default counts as chosen, so nothing the app does on its own
 * replaces it. One of Instrument's models the app set doesn't while the
 * account can't run it: a connection that works takes its place. One the
 * person picked always does, as does any while the platform can't say.
 */
export async function isDefaultModelChosen(): Promise<boolean> {
  const modelURI = getDefaultModelURI();
  if (modelURI === undefined) {
    return false;
  }
  return !(
    isInstrumentModel(modelURI) &&
    (await canRunInstrumentModels()) === false &&
    (await isDefaultSetByApp(modelURI))
  );
}

/**
 * Signing in with ChatGPT is asked for to use the plan, so it makes the plan's
 * everyday model the default; `chatGPTAccountDefaultModel` says which. Only for
 * the first account: adding another leaves the default where it was. Answers
 * with the model's name, so the sign-in can say what changed.
 */
export async function setChatGPTAccountDefaultModel({
  accountId,
}: {
  accountId: string;
}): Promise<string | undefined> {
  const chatGPTConfigs = getAIProviderConfigs().filter(
    (candidate) => candidate.type === "chatgpt-account",
  );
  const [config] = chatGPTConfigs;
  if (chatGPTConfigs.length !== 1 || config?.id !== accountId) {
    return undefined;
  }
  const [result] = await fetchModelResultsForProviders([config], {
    captureException: captureFor("ai-gateway"),
    modelCache: diskModelCache,
  });
  const chosen = result?.ok
    ? chatGPTAccountDefaultModel(result.value)
    : undefined;
  if (!chosen) {
    return undefined;
  }
  setDefaultModelAsApp(chosen.uri);
  return chosen.name.trim();
}

/**
 * Connecting a Claude account is asked for to use the subscription, so it
 * makes the account's default-tagged model (the newest Sonnet) the default.
 * Answers with the model's name, so the connection can say what changed.
 */
export async function setClaudeAccountDefaultModel({
  accountId,
}: { accountId?: string } = {}): Promise<string | undefined> {
  const claudeConfigs = getAIProviderConfigs().filter(
    (candidate) => candidate.type === "claude-account",
  );
  const config =
    claudeConfigs.find((candidate) => candidate.id === accountId) ??
    claudeConfigs[0];
  if (!config) {
    return undefined;
  }
  const [result] = await fetchModelResultsForProviders([config], {
    captureException: captureFor("ai-gateway"),
    modelCache: diskModelCache,
  });
  const models = result?.ok ? result.value : [];
  const chosen =
    models.find((model) => model.tags.includes("default")) ?? models[0];
  if (!chosen) {
    return undefined;
  }
  setDefaultModelAsApp(chosen.uri);
  return chosen.name.trim();
}

/**
 * Signing in with Grok is asked for to use the subscription, so it makes the
 * account's default-tagged model the default. Only for the first account:
 * adding another leaves the default where it was.
 */
export async function setGrokAccountDefaultModel({
  accountId,
}: {
  accountId: string;
}): Promise<string | undefined> {
  const grokConfigs = getAIProviderConfigs().filter(
    (candidate) => candidate.type === "grok-account",
  );
  const [config] = grokConfigs;
  if (grokConfigs.length !== 1 || config?.id !== accountId) {
    return undefined;
  }
  const [result] = await fetchModelResultsForProviders([config], {
    captureException: captureFor("ai-gateway"),
    modelCache: diskModelCache,
  });
  const chosen = result?.ok
    ? result.value.find((model) => model.tags.includes("default"))
    : undefined;
  if (!chosen) {
    return undefined;
  }
  setDefaultModelAsApp(chosen.uri);
  return chosen.name.trim();
}

/**
 * Picks a default model from what the connections list. `replacing` says
 * which chosen default (`isDefaultModelChosen`) it may replace: any, only one
 * of ours, or none. One of Instrument's models is picked only for an account
 * known to run them, so with nothing else connected it may pick none.
 */
export async function setDefaultModel({
  replacing,
}: {
  replacing: "anything" | "nothing" | "ours";
}): Promise<void> {
  const existingDefault = getDefaultModelURI();
  if (replacing === "nothing" && (await isDefaultModelChosen())) {
    return;
  }

  if (existingDefault && replacing === "ours") {
    const parsed = AIGatewayModelURI.parse(existingDefault);
    if (!parsed.ok || parsed.value.author !== OUR_MODELS.author) {
      return;
    }
  }

  const canRunOurs = (await canRunInstrumentModels()) === true;
  const models = await listModels();
  const selectedModel = pickDefaultModel(
    canRunOurs
      ? models
      : models.filter((model) => !isInstrumentModel(model.uri)),
    { replacingOurs: replacing === "ours" },
  );

  // The person may have chosen one while the models were listing.
  if (replacing === "nothing" && getDefaultModelURI() !== existingDefault) {
    return;
  }

  if (selectedModel) {
    setDefaultModelAsApp(selectedModel.uri);
  }
}

/**
 * The default new chats use: the one chosen, unless nothing here can reach
 * it, when it is the model `setDefaultModel` would pick from what is on.
 * Nothing reaches it when its connection is turned off, or, for a saved key,
 * when no connection that is on is it or of its kind (the key removed), since a model never
 * crosses provider kinds (`routeModel`). The choice itself is kept, so turning
 * the connection back on, or adding a key of its kind, brings it back.
 */
export async function effectiveDefaultModelURI(): Promise<
  AIGatewayModelURI.Type | undefined
> {
  const chosen = getDefaultModelURI();
  const parsed = chosen && AIGatewayModelURI.parse(chosen);
  if (!parsed || !parsed.ok) {
    return chosen;
  }
  const { provider, providerConfigId } = parsed.value.params;
  // An account or our own provider leaves for its own sign-in to bring back,
  // which its notice asks for; only a key is gone for good when removed.
  const isKey =
    provider !== OUR_PROVIDER_CONFIG.type && !isSignInAccountType(provider);
  const reachable =
    !getDisabledProviderConfigIds().has(providerConfigId) &&
    (!isKey ||
      getAIProviderConfigs().some(
        (config) => config.id === providerConfigId || config.type === provider,
      ));
  if (reachable) {
    return chosen;
  }
  const models = await listModels();
  const runnable = lastReadHeldBackModels()
    ? models.filter((model) => !isInstrumentModel(model.uri))
    : models;
  return (pickDefaultModel(runnable) ?? pickDefaultModel(models))?.uri;
}

/** Every model the connections that are on list, skipping any that failed. */
async function listModels(): Promise<AIGatewayModel.Type[]> {
  const providers = getAIProviderConfigs();
  if (providers.length === 0) {
    return [];
  }
  const modelsForProviders = await fetchModelResultsForProviders(providers, {
    captureException: captureFor("ai-gateway"),
    modelCache: diskModelCache,
  });
  return modelsForProviders.flatMap((result) =>
    result.ok ? result.value : [],
  );
}

function pickDefaultModel(
  models: AIGatewayModel.Type[],
  { replacingOurs = false } = {},
): AIGatewayModel.Type | undefined {
  const defaultModels = models.filter((model) =>
    model.tags.includes("default"),
  );

  const recommendedModel = models.find((model) =>
    model.tags.includes("recommended"),
  );

  // When replacing one of our models, select our default model
  // Otherwise:
  // 1. Our auto model
  // 2. Our authored model (ours/*)
  // 3. Our provider model (any/model?provider=ours)
  // 4. First default model
  // 5. First recommended model
  // 6. First available model
  return replacingOurs
    ? defaultModels.find((m) => m.author !== OUR_MODELS.author)
    : (defaultModels.find((m) => m.providerId === OUR_MODELS.text.id) ??
        defaultModels.find((m) => m.author === OUR_MODELS.author) ??
        defaultModels.find(
          (m) => m.params.provider === OUR_MODELS.providerType,
        ) ??
        defaultModels[0] ??
        recommendedModel ??
        models[0]);
}
