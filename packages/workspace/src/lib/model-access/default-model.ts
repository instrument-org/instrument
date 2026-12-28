import {
  type AIGatewayModel,
  AIGatewayModelURI,
  chatGPTAccountDefaultModel,
  fetchModelResultsForProviders,
} from "@instrument-org/ai-gateway/electron";
import { type ModelChoice } from "@instrument-org/ai-gateway/schemas";
import {
  DEFAULT_MODEL_SETTING,
  holdsBackModels,
  OUR_MODELS,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";

import { recordAction } from "../actions/log";
import { modelWords } from "../actions/model-words";
import { type FollowedModel, modelPicks } from "../settings/model-picks";
import { followedModel, ownOrFollowedModel } from "./followed-model";
import { fetchModels } from "./model-list";
import { savedConnectionsRead } from "./provider-connections";
import { type ModelAccess } from "./model-access";
import { report } from "../reporter";

/** The kinds of connection an account signs in to, whose sign-in brings them back. */
const SIGN_IN_ACCOUNT_TYPES = new Set([
  "chatgpt-account",
  "claude-account",
  "grok-account",
]);

/** What the account behind Instrument's models is known by. */
type AccountReads = Pick<ModelAccess, "accountState">;

/** The kind of model the default is, among those this computer uses. */
const KIND = "chat-model";

/** The model kept as the default: one chosen here, by whoever, or the one followed (`ModelPicks`). */
function stored() {
  return modelPicks().inUse(KIND);
}

/** What was chosen for the default as it is stored, or for the one followed with none stored (`followedModel`). */
export async function defaultModelChoice(
  access: ModelAccess,
): Promise<ModelChoice | undefined> {
  return (await ownOrFollowedModel(access, KIND))?.choice;
}

/**
 * Makes a model the default, as the app chooses one on its own (a sign-in,
 * a sign-out, a key added), in place of `instead`: the action log keeps it
 * as the app's change, and only a choice that changed the default. Settles
 * once it is saved, answering whether the model is the default, and fails
 * where it can't be; one the person's own pick came before is not made.
 *
 * A default somebody chose is left as it is under the app's, which stands in
 * for it, as it does for one of Instrument's the account can no longer run.
 * After a trial it is until a plan starts (`endDefaultModelStandIn`). One a
 * `signIn` chose is kept as the person's own.
 */
async function setDefaultModelAsApp(
  access: AccountReads,
  modelURI: AIGatewayModelURI.Type,
  {
    instead,
    signIn = false,
  }: { instead: AIGatewayModelURI.Type | undefined; signIn?: boolean },
): Promise<boolean> {
  if (instead === modelURI) {
    return true;
  }
  const untilPlan =
    !isInstrumentModel(modelURI) && givesWayUntilPlan(access, instead);
  const changed =
    signIn && !untilPlan
      ? await modelPicks().pick(
          KIND,
          { by: "sign-in", model: modelURI },
          { instead: { model: instead } },
        )
      : await modelPicks().change(KIND, (kept) =>
          stored()?.model !== instead
            ? undefined
            : instead !== undefined && (untilPlan || kept.own)
              ? {
                  ...kept,
                  standIn: {
                    insteadOf: instead,
                    use: modelURI,
                    ...(untilPlan && { until: "plan" }),
                  },
                }
              : {
                  ...kept,
                  app: { model: modelURI },
                  followed: undefined,
                  standIn: undefined,
                },
        );
  if (changed) {
    recordAsApp(modelURI);
  }
  return changed;
}

/** Whether a model put in place of `modelURI` lasts only until a plan starts: one of Instrument's, after a trial. */
function givesWayUntilPlan(
  access: AccountReads,
  modelURI: AIGatewayModelURI.Type | undefined,
) {
  return (
    modelURI !== undefined &&
    isInstrumentModel(modelURI) &&
    access.accountState?.lastRead()?.state === "trial-ended"
  );
}

/**
 * Leaves the default to what another computer picked, where that can run
 * here (`followedModel`), and answers it: one the app set in `instead` is
 * taken away. Each time the app is about to fill the default asks this first.
 * Answers nothing where the default is still the app's to fill, as where the
 * one followed gives way `when` it asks (`givesWay`), and for one that would
 * be put back as a plan starts, which has to stay under what takes its place.
 * Fails where taking `instead` away is not saved.
 */
async function leaveToFollowed(
  access: ModelAccess,
  instead: AIGatewayModelURI.Type | undefined,
  when: DefaultChoiceTime,
): Promise<FollowedModel | undefined> {
  if (givesWayUntilPlan(access, instead)) {
    return undefined;
  }
  const followed = await followedModel(access, KIND, { waits: true });
  if (!followed || (await givesWay(access, followed.model, when))) {
    return undefined;
  }
  const isTakenAway = await modelPicks().change(KIND, (kept) => {
    const now = stored();
    return now?.from === "app" && now.model === instead
      ? { ...kept, app: undefined, followed }
      : undefined;
  });
  if (isTakenAway) {
    recordAsApp(followed.model);
  }
  const from = stored()?.from;
  return from === undefined || from === "followed" ? followed : undefined;
}

function recordAsApp(modelURI: AIGatewayModelURI.Type) {
  recordAction({
    by: "app",
    kind: "setting",
    name: DEFAULT_MODEL_SETTING,
    value: modelWords(modelURI),
  });
}

/**
 * Takes away the model used only until a plan starts, once the account has
 * one that runs Instrument's, so the default it stood in for is used again.
 * One the person chose in the meantime took its place already, and stays.
 * Fails where that is not saved.
 */
export async function endDefaultModelStandIn(account: {
  state: string;
  tier: string;
}): Promise<void> {
  if (account.tier !== "paid" || holdsBackModels(account)) {
    return;
  }
  const ended = await modelPicks().change(KIND, ({ standIn, ...under }) =>
    standIn?.until !== "plan"
      ? undefined
      : under.own || under.app || under.followed
        ? under
        : { app: { model: standIn.insteadOf } },
  );
  const now = stored();
  if (ended && now) {
    recordAsApp(now.model);
  }
}

function isInstrumentModel(modelURI: AIGatewayModelURI.Type): boolean {
  const parsed = AIGatewayModelURI.parse(modelURI);
  return parsed.ok && parsed.value.params.provider === OUR_PROVIDER_CONFIG.type;
}

/**
 * The account states in which one of Instrument's models the app set, or
 * followed from another computer, gives way to another connection's. An
 * account that never had a plan or trial does at any time. One whose trial
 * ended, or that signed out, does only as the person connects something else,
 * since a launch that moved them would do it out of sight. A failed payment
 * and access taken away are put right with the account, so the default waits
 * for that, as it does in a state this build doesn't know.
 */
const NEVER_HAD_A_PLAN = ["plan-required", "trials-unavailable"];
const GIVES_WAY = {
  connecting: [...NEVER_HAD_A_PLAN, "signed-out", "trial-ended"],
  launch: NEVER_HAD_A_PLAN,
};

/** When the app may replace a default on its own (`GIVES_WAY`). */
type DefaultChoiceTime = keyof typeof GIVES_WAY;

/** Whether a model nobody chose here gives way (`GIVES_WAY`): never while the platform can't say the account's state. */
async function givesWay(
  access: AccountReads,
  modelURI: AIGatewayModelURI.Type,
  when: DefaultChoiceTime,
): Promise<boolean> {
  if (!isInstrumentModel(modelURI)) {
    return false;
  }
  const accountState = await access.accountState?.read();
  return accountState !== undefined && GIVES_WAY[when].includes(accountState);
}

/**
 * Whether the default counts as chosen, so nothing the app does on its own
 * replaces it. One of Instrument's models the app set doesn't while the
 * account is in a state that gives way (`GIVES_WAY`). One somebody chose, or
 * nobody can say who did, always does, as does any while the platform can't
 * say the account's state, or while what is kept can't be read. One followed
 * from another computer counts as one the app set does, but while
 * `connecting`, when what connects may run a later pick (`leaveToFollowed`).
 */
export async function isDefaultModelChosen(
  access: AccountReads,
  when: DefaultChoiceTime,
): Promise<boolean> {
  if (!modelPicks().isRead(KIND)) {
    return true;
  }
  const chosen = stored();
  if (
    chosen === undefined ||
    (chosen.from === "followed" && when === "connecting")
  ) {
    return false;
  }
  return (
    chosen.from === "own" ||
    chosen.from === "standIn" ||
    !(await givesWay(access, chosen.model, when))
  );
}

/** The accounts whose sign-in is asked for to use the plan, so it makes the plan's model the default. */
type DefaultingAccount = "chatgpt" | "claude" | "grok";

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
 * account, the first of its kind when left out, and `isFound` says that the
 * app came upon it signed in, with nothing asked for, so the model is the
 * app's choice alone. A model another computer picked comes before it where
 * that can run here (`leaveToFollowed`). Answers with the name of the
 * account's model new chats start on, so the sign-in can say what changed, or
 * with nothing where they start on another's; a save that failed is reported.
 */
export async function setAccountDefaultModel(
  access: ModelAccess,
  {
    accountId,
    isFound = false,
    provider,
  }: {
    accountId?: string;
    isFound?: boolean;
    provider: DefaultingAccount;
  },
): Promise<string | undefined> {
  const instead = stored()?.model;
  const { choose, onlyFirst, type } = ACCOUNT_DEFAULTS[provider];
  const ofType = access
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
  try {
    const followed = await leaveToFollowed(
      access,
      instead,
      isFound ? "launch" : "connecting",
    );
    const [result] = await fetchModelResultsForProviders([account], {
      captureException: report,
      modelCache: access.modelCache,
    });
    const models = result?.ok ? result.value : [];
    if (followed) {
      return models.find(({ uri }) => uri === followed.model)?.name.trim();
    }
    const chosen = choose(models);
    if (!chosen) {
      return undefined;
    }
    return (await setDefaultModelAsApp(access, chosen.uri, {
      instead,
      signIn: !isFound,
    }))
      ? chosen.name.trim()
      : undefined;
  } catch (error) {
    report(error);
    return undefined;
  }
}

/** Which default `setDefaultModel` may replace: any, only one of ours, only one that isn't chosen, or none that is stored. */
type DefaultReplacing = "anything" | "nothing" | "ours" | "unset";

/**
 * Picks a default model from what the connections list. `replacing` says
 * which default it may replace: any, only one of ours, none that is chosen
 * (`isDefaultModelChosen`), or none that is stored at all. Where nothing is
 * chosen, a model another computer picked that can run here comes first
 * (`leaveToFollowed`). One of Instrument's models is picked only for an
 * account known to run them, so with nothing else connected it may pick none,
 * and new chats start on Auto all the same (`effectiveDefaultModelURI`).
 * `accountState` is that account's state where the caller knows it, and the
 * platform is asked for it otherwise. `atLaunch` leaves more app-set defaults where they are, and
 * `leavesUnset` a workspace with none stored. Answers false where it found
 * none and another try may, as what is stored, a connection's models, or
 * whether there is a connection (Claude Code's accounts, a key file) couldn't
 * be read, and fails where the one it picks is not saved.
 */
export async function setDefaultModel(
  access: ModelAccess,
  {
    accountState,
    atLaunch = false,
    leavesUnset = false,
    replacing,
  }: {
    accountState?: string;
    atLaunch?: boolean;
    leavesUnset?: boolean;
    replacing: DefaultReplacing;
  },
): Promise<boolean> {
  if (!modelPicks().isRead(KIND)) {
    return false;
  }
  const existingDefault = stored()?.model;
  const when = atLaunch ? "launch" : "connecting";
  if (
    (existingDefault === undefined && leavesUnset) ||
    (existingDefault !== undefined && replacing === "unset") ||
    (replacing === "nothing" && (await isDefaultModelChosen(access, when)))
  ) {
    return true;
  }

  if (existingDefault && replacing === "ours") {
    const parsed = AIGatewayModelURI.parse(existingDefault);
    if (!parsed.ok || parsed.value.author !== OUR_MODELS.author) {
      return true;
    }
  }

  if (
    (existingDefault === undefined || replacing === "nothing") &&
    (await leaveToFollowed(access, existingDefault, when))
  ) {
    return true;
  }

  const stateNow = accountState ?? (await access.accountState?.read());
  const canRunOurs =
    stateNow !== undefined &&
    stateNow !== "signed-out" &&
    !holdsBackModels({ state: stateNow });
  // Asked before the list, which leaves out what is read while it is made.
  const areConnectionsKnown =
    (access.claudeAccount?.isRead() ?? true) && savedConnectionsRead();
  const { hasFailed, models } = await fetchModels(access);
  const selectedModel = pickDefaultModel(
    canRunOurs
      ? models
      : models.filter((model) => !isInstrumentModel(model.uri)),
    { replacingOurs: replacing === "ours" },
  );

  if (!selectedModel) {
    return areConnectionsKnown && !hasFailed;
  }
  await setDefaultModelAsApp(access, selectedModel.uri, {
    instead: existingDefault,
  });
  return true;
}

/**
 * Saves the model the person picked, or sent a new chat with, as the default,
 * with what they chose for it, and answers whether that changed the model.
 * Auto standing in for a default not stored is no pick of theirs, so it
 * stays unstored: stored, it would keep the next AI they connect from
 * becoming the default. One followed from another computer becomes this one's
 * own pick. `standsInFor` is the Instrument model it takes the place of only
 * until a plan starts.
 */
export async function saveDefaultModelAsPerson(
  access: ModelAccess,
  modelURI: AIGatewayModelURI.Type,
  {
    choice,
    standsInFor,
  }: { choice?: ModelChoice; standsInFor?: AIGatewayModelURI.Type } = {},
): Promise<boolean> {
  if (standsInFor) {
    return modelPicks().standIn(KIND, {
      choice,
      insteadOf: standsInFor,
      use: modelURI,
    });
  }
  const pick = { by: "person" as const, choice, model: modelURI };
  if (
    isInstrumentModel(modelURI) &&
    (await ownOrFollowedModel(access, KIND)) === undefined
  ) {
    // A model picked while this one is worked out is the later pick.
    return (
      modelURI !== (await effectiveDefaultModelURI(access)) &&
      modelPicks().pick(KIND, pick, { instead: { model: undefined } })
    );
  }
  return modelPicks().pick(KIND, pick);
}

/**
 * The model new chats start on: the stored default as they reach it, or with
 * none stored, the one another computer picked where it can run here, or else
 * Auto while Instrument's models are all there is, whether or not the account
 * can run it, since the chat is where an account with no plan meets the
 * trial. A connection whose list failed may have models, so Auto doesn't
 * stand in beside one.
 */
export async function effectiveDefaultModelURI(
  access: ModelAccess,
): Promise<AIGatewayModelURI.Type | undefined> {
  const chosen = await storedDefaultModelURI(access);
  if (chosen !== undefined || stored() !== undefined) {
    return chosen;
  }
  const { hasFailed, models } = await fetchModels(access);
  return !hasFailed && models.every((model) => isInstrumentModel(model.uri))
    ? pickDefaultModel(models)?.uri
    : undefined;
}

/**
 * The stored default as new chats reach it, or with none stored, the one
 * followed from another computer, if any (`followedModel`). It is that one,
 * unless nothing here can reach it, when it is the model `setDefaultModel`
 * would pick from what is on. Nothing reaches it when its
 * connection is turned off, or, for a saved key, when no connection that is on
 * is it or of its kind (the key removed), since a model never crosses provider
 * kinds (`routeModel`). The choice itself is kept, so turning the connection
 * back on, or adding a key of its kind, brings it back.
 */
export async function storedDefaultModelURI(
  access: ModelAccess,
): Promise<AIGatewayModelURI.Type | undefined> {
  const chosen = (await ownOrFollowedModel(access, KIND))?.model;
  if (chosen === undefined) {
    return undefined;
  }
  const parsed = AIGatewayModelURI.parse(chosen);
  if (!parsed.ok) {
    return chosen;
  }
  const { provider, providerConfigId } = parsed.value.params;
  // An account or our own provider leaves for its own sign-in to bring back,
  // which its notice asks for; only a key is gone for good when removed.
  const isKey =
    provider !== OUR_PROVIDER_CONFIG.type &&
    !SIGN_IN_ACCOUNT_TYPES.has(provider);
  const reachable =
    !(access.disabledProviderConfigIds?.().has(providerConfigId) ?? false) &&
    (!isKey ||
      access
        .getAIProviderConfigs()
        .some(
          (each) => each.id === providerConfigId || each.type === provider,
        ));
  if (reachable) {
    return chosen;
  }
  const { models } = await fetchModels(access);
  const lastRead = access.accountState?.lastRead();
  const runnable =
    lastRead !== undefined && holdsBackModels(lastRead)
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
