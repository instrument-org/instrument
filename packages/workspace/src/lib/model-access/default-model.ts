import {
  type AIGatewayModel,
  AIGatewayModelURI,
  chatGPTAccountDefaultModel,
  fetchModelResultsForProviders,
} from "@instrument-org/ai-gateway/electron";
import {
  DEFAULT_MODEL_SETTING,
  holdsBackModels,
  OUR_MODELS,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";

import { newestActionIn, recordAction } from "../actions/log";
import { modelWords } from "../actions/model-words";
import { getWorkspaceConfig } from "../workspace-config";
import { fetchModels } from "./model-list";

/** The kinds of connection an account signs in to, whose sign-in brings them back. */
const SIGN_IN_ACCOUNT_TYPES = new Set([
  "chatgpt-account",
  "claude-account",
  "grok-account",
]);

/** The default as Settings stores it. */
function stored() {
  return getWorkspaceConfig().storedDefaultModel?.read() ?? {};
}

/**
 * Makes a model the default, as the app chooses one on its own (a sign-in,
 * a sign-out, a key added): the action log keeps it as the app's change, and
 * only a choice that changed the default. A model that takes the place of one
 * of Instrument's once the trial has ended stands in for it until a plan
 * starts (`endDefaultModelStandIn`). Settles once it is saved, answering
 * whether the model is the default; a save that failed is reported.
 */
async function setDefaultModelAsApp(
  modelURI: AIGatewayModelURI.Type,
): Promise<boolean> {
  const config = getWorkspaceConfig();
  const existingDefault = stored().modelURI;
  if (existingDefault === modelURI) {
    return true;
  }
  if (!config.storedDefaultModel) {
    return false;
  }
  const standsIn =
    existingDefault !== undefined &&
    isInstrumentModel(existingDefault) &&
    !isInstrumentModel(modelURI) &&
    config.accountState?.lastRead() === "trial-ended";
  try {
    await config.storedDefaultModel.save(
      modelURI,
      standsIn ? { standsInFor: existingDefault } : {},
    );
  } catch (error) {
    config.captureException(error);
    return false;
  }
  recordAction({
    by: "app",
    kind: "setting",
    name: DEFAULT_MODEL_SETTING,
    value: modelWords(modelURI),
  });
  return true;
}

/**
 * Puts back the model new chats started on before the trial ended, once the
 * account has a plan that runs it. Only where the default stands in for it:
 * one the person chose in the meantime stays.
 */
export async function endDefaultModelStandIn(account: {
  state: string;
  tier: string;
}): Promise<void> {
  const original = stored().standsInFor;
  if (original && account.tier === "paid" && !holdsBackModels(account)) {
    await setDefaultModelAsApp(original);
  }
}

/**
 * Whether the app made this model the default, as the action log's newest
 * change of the default says. A log with no such line (the person keeps no
 * history, or cleared it), or one that can't be read, doesn't say, and the
 * default is then taken as the person's. A save of the model already the
 * default is not a change, so one the person only went along with is still the
 * app's.
 */
async function isDefaultSetByApp(
  modelURI: AIGatewayModelURI.Type,
): Promise<boolean> {
  const change = await newestActionIn(
    getWorkspaceConfig().workspaceMachineDir,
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
 * The account states in which one of Instrument's models the app set gives
 * way to another connection's. An account that never had a plan or trial does
 * at any time. One whose trial ended, or that signed out, does only as the
 * person connects something else, since a launch that moved them would do it
 * out of sight. A failed payment and access taken away are put right with the
 * account, so the default waits for that, as it does in a state this build
 * doesn't know.
 */
const NEVER_HAD_A_PLAN = ["plan-required", "trials-unavailable"];
const GIVES_WAY = {
  connecting: [...NEVER_HAD_A_PLAN, "signed-out", "trial-ended"],
  launch: NEVER_HAD_A_PLAN,
};

/** When the app may replace a default on its own (`GIVES_WAY`). */
export type DefaultChoiceTime = keyof typeof GIVES_WAY;

/**
 * Whether the default counts as chosen, so nothing the app does on its own
 * replaces it. One of Instrument's models the app set doesn't while the
 * account is in a state that gives way (`GIVES_WAY`). One the person picked
 * always does, as does any while the platform can't say.
 */
export async function isDefaultModelChosen(
  when: DefaultChoiceTime,
): Promise<boolean> {
  const { modelURI } = stored();
  if (modelURI === undefined) {
    return false;
  }
  if (!isInstrumentModel(modelURI)) {
    return true;
  }
  const accountState = await getWorkspaceConfig().accountState?.read();
  return !(
    accountState !== undefined &&
    GIVES_WAY[when].includes(accountState) &&
    (await isDefaultSetByApp(modelURI))
  );
}

/** The accounts whose sign-in is asked for to use the plan, so it makes the plan's model the default. */
export type DefaultingAccount = "chatgpt" | "claude" | "grok";

/**
 * Each account's model a sign-in makes the default, from what its
 * connection lists, and whether only the first account of its kind does:
 * adding another leaves the default where it was.
 */
const ACCOUNT_DEFAULTS: Record<
  DefaultingAccount,
  {
    choose: (models: AIGatewayModel.Type[]) => AIGatewayModel.Type | undefined;
    onlyFirst: boolean;
    type: string;
  }
> = {
  // The plan's everyday model, as `chatGPTAccountDefaultModel` says.
  chatgpt: {
    choose: chatGPTAccountDefaultModel,
    onlyFirst: true,
    type: "chatgpt-account",
  },
  // The account's default-tagged model (the newest Sonnet).
  claude: {
    choose: (models) =>
      models.find((model) => model.tags.includes("default")) ?? models[0],
    onlyFirst: false,
    type: "claude-account",
  },
  grok: {
    choose: (models) => models.find((model) => model.tags.includes("default")),
    onlyFirst: true,
    type: "grok-account",
  },
};

/**
 * Signing in to an account is asked for to use its plan, so it makes the
 * account's model the default (`ACCOUNT_DEFAULTS`). `accountId` picks the
 * account, the first of its kind when left out. Answers with the model's
 * name, so the sign-in can say what changed, or with nothing where it isn't
 * the default.
 */
export async function setAccountDefaultModel({
  accountId,
  provider,
}: {
  accountId?: string;
  provider: DefaultingAccount;
}): Promise<string | undefined> {
  const config = getWorkspaceConfig();
  const { choose, onlyFirst, type } = ACCOUNT_DEFAULTS[provider];
  const ofType = config
    .getAIProviderConfigs()
    .filter((candidate) => candidate.type === type);
  const account =
    ofType.find((candidate) => candidate.id === accountId) ?? ofType[0];
  if (
    !account ||
    (onlyFirst &&
      (ofType.length !== 1 || account.id !== (accountId ?? account.id)))
  ) {
    return undefined;
  }
  const [result] = await fetchModelResultsForProviders([account], {
    captureException: config.captureException,
    modelCache: config.modelCache,
  });
  const chosen = result?.ok ? choose(result.value) : undefined;
  if (!chosen) {
    return undefined;
  }
  return (await setDefaultModelAsApp(chosen.uri))
    ? chosen.name.trim()
    : undefined;
}

/** Which chosen default `setDefaultModel` may replace: any, only one of ours, or none. */
export type DefaultReplacing = "anything" | "nothing" | "ours";

/**
 * Picks a default model from what the connections list. `replacing` says
 * which chosen default (`isDefaultModelChosen`) it may replace: any, only one
 * of ours, or none. One of Instrument's models is picked only for an account
 * known to run them, so with nothing else connected it may pick none, and new
 * chats start on Auto all the same (`effectiveDefaultModelURI`). `atLaunch`
 * leaves more app-set defaults where they are.
 */
export async function setDefaultModel({
  atLaunch = false,
  replacing,
}: {
  atLaunch?: boolean;
  replacing: DefaultReplacing;
}): Promise<void> {
  const existingDefault = stored().modelURI;
  if (
    replacing === "nothing" &&
    (await isDefaultModelChosen(atLaunch ? "launch" : "connecting"))
  ) {
    return;
  }

  if (existingDefault && replacing === "ours") {
    const parsed = AIGatewayModelURI.parse(existingDefault);
    if (!parsed.ok || parsed.value.author !== OUR_MODELS.author) {
      return;
    }
  }

  const config = getWorkspaceConfig();
  const accountState = await config.accountState?.read();
  const canRunOurs =
    accountState !== undefined &&
    accountState !== "signed-out" &&
    !holdsBackModels({ state: accountState });
  const { models } = await fetchModels(config);
  const selectedModel = pickDefaultModel(
    canRunOurs
      ? models
      : models.filter((model) => !isInstrumentModel(model.uri)),
    { replacingOurs: replacing === "ours" },
  );

  // The person may have chosen one while the models were listing.
  if (replacing === "nothing" && stored().modelURI !== existingDefault) {
    return;
  }

  if (selectedModel) {
    await setDefaultModelAsApp(selectedModel.uri);
  }
}

/**
 * Saves the model the person picked, or sent a new chat with, as the default,
 * and answers whether that changed it. Auto standing in for a default not
 * stored is no pick of theirs, so it stays unstored: stored, it would keep
 * the next AI they connect from becoming the default. `standsInFor` is the
 * Instrument model it takes the place of only until a plan starts.
 */
export async function saveDefaultModelAsPerson(
  modelURI: AIGatewayModelURI.Type,
  { standsInFor }: { standsInFor?: AIGatewayModelURI.Type } = {},
): Promise<boolean> {
  const storedDefault = getWorkspaceConfig().storedDefaultModel;
  if (!storedDefault) {
    return false;
  }
  const current = stored().modelURI;
  if (current === modelURI) {
    // Saved a moment ago by the pick itself; what it stands in for comes after.
    if (standsInFor) {
      await storedDefault.save(modelURI, { standsInFor });
    }
    return false;
  }
  if (
    current === undefined &&
    isInstrumentModel(modelURI) &&
    modelURI === (await effectiveDefaultModelURI())
  ) {
    return false;
  }
  await storedDefault.save(modelURI, { standsInFor });
  return true;
}

/**
 * The model new chats start on: the stored default as they reach it, or with
 * none stored, Auto while Instrument's models are all there is, whether or
 * not the account can run it, since the chat is where an account with no plan
 * meets the trial. A connection whose list failed may have models, so Auto
 * doesn't stand in beside one.
 */
export async function effectiveDefaultModelURI(): Promise<
  AIGatewayModelURI.Type | undefined
> {
  if (stored().modelURI !== undefined) {
    return storedDefaultModelURI();
  }
  const { hasFailed, models } = await fetchModels(getWorkspaceConfig());
  return !hasFailed && models.every((model) => isInstrumentModel(model.uri))
    ? pickDefaultModel(models)?.uri
    : undefined;
}

/**
 * The stored default as new chats reach it, or nothing with none stored: the
 * one chosen, unless nothing here can reach it, when it is the model
 * `setDefaultModel` would pick from what is on. Nothing reaches it when its
 * connection is turned off, or, for a saved key, when no connection that is on
 * is it or of its kind (the key removed), since a model never crosses provider
 * kinds (`routeModel`). The choice itself is kept, so turning the connection
 * back on, or adding a key of its kind, brings it back.
 */
export async function storedDefaultModelURI(): Promise<
  AIGatewayModelURI.Type | undefined
> {
  const config = getWorkspaceConfig();
  const chosen = stored().modelURI;
  const parsed = chosen && AIGatewayModelURI.parse(chosen);
  if (!parsed || !parsed.ok) {
    return chosen;
  }
  const { provider, providerConfigId } = parsed.value.params;
  // An account or our own provider leaves for its own sign-in to bring back,
  // which its notice asks for; only a key is gone for good when removed.
  const isKey =
    provider !== OUR_PROVIDER_CONFIG.type &&
    !SIGN_IN_ACCOUNT_TYPES.has(provider);
  const reachable =
    !(config.disabledProviderConfigIds?.().has(providerConfigId) ?? false) &&
    (!isKey ||
      config
        .getAIProviderConfigs()
        .some(
          (each) => each.id === providerConfigId || each.type === provider,
        ));
  if (reachable) {
    return chosen;
  }
  const { models } = await fetchModels(config);
  const lastState = config.accountState?.lastRead();
  const runnable =
    lastState !== undefined && holdsBackModels({ state: lastState })
      ? models.filter((model) => !isInstrumentModel(model.uri))
      : models;
  return (pickDefaultModel(runnable) ?? pickDefaultModel(models))?.uri;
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
