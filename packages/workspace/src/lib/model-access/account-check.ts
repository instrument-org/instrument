import {
  type AIGatewayModel,
  chatGPTAccountDefaultModel,
  fetchModelResultsForProviders,
} from "@instrument-org/ai-gateway/electron";
import {
  type CheckedProvider,
  type ConnectOutcome,
} from "@instrument-org/shared";

import { type AccountCheck, checkAccountWithRequest } from "../check-account";
import {
  chatGPTAccountPlan,
  chatGPTAccountsStatus,
  refreshExpiredTokens,
} from "./chatgpt-account";
import { readClaudeUsage } from "./claude-usage";
import { isDefaultModelChosen, setAccountDefaultModel } from "./default-model";
import { checkGrokSubscriptions, grokAccountsStatus } from "./grok-account";
import { type ModelAccess } from "./model-access";
import { report } from "../reporter";

/**
 * How long a check may take before it answers `timed-out`. Claude's starts
 * Claude Code more than once (status, usage, the request), which alone takes
 * several seconds.
 */
const ACCOUNT_CHECK_DEADLINE_MS = 30_000;

/**
 * Whether the account signed in to `provider` can run a turn now, in the
 * words every surface draws from. ChatGPT and Claude spend one short request
 * on the plan (Claude reads its usage windows first, so a spent one answers
 * without it); Grok asks xAI which subscription the account has. `accountId`
 * picks one of several ChatGPT or Grok accounts, the first signed in when left
 * out.
 *
 * Never rejects: `signal` ending it answers `canceled`, the deadline
 * `timed-out`, and anything else unnamed `failed`. The request itself is
 * ended either way, not only its answer dropped.
 */
export async function checkAccount(
  access: ModelAccess,
  {
    accountId,
    deadlineMs = ACCOUNT_CHECK_DEADLINE_MS,
    provider,
    signal,
  }: {
    accountId?: string;
    deadlineMs?: number;
    provider: CheckedProvider;
    signal?: AbortSignal;
  },
): Promise<ConnectOutcome> {
  const deadline = AbortSignal.timeout(deadlineMs);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    return await untilAborted(
      CHECKS[provider]({ access, accountId, signal: combined }),
      combined,
    );
  } catch (error) {
    if (signal?.aborted) {
      return { kind: "canceled" };
    }
    if (deadline.aborted) {
      return { kind: "timed-out" };
    }
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Checks the account, then makes its model the default when nothing is
 * chosen yet (`isDefaultModelChosen`) and the account is worth running on:
 * ready (as each provider's own rule says), or an answer that may still turn
 * out fine (out of usage, timed out, failed). A default already chosen is the person's to change,
 * through the model step that follows a connection. An account with no
 * usable plan, or one signed out, never becomes the default. A ready answer
 * names the account when it is one of several.
 */
export async function connectAccount(
  access: ModelAccess,
  input: {
    accountId?: string;
    provider: CheckedProvider;
    signal?: AbortSignal;
  },
): Promise<{ modelName?: string; outcome: ConnectOutcome }> {
  const outcome = await withAccount(
    access,
    input,
    await checkAccount(access, input),
  );
  const worthDefault =
    (outcome.kind === "ready" ||
      outcome.kind === "out-of-usage" ||
      outcome.kind === "timed-out" ||
      outcome.kind === "failed") &&
    !(await isDefaultModelChosen(access, "connecting"));
  if (!worthDefault) {
    return { outcome };
  }
  const modelName = await chooseDefaultModel(access, input).catch(
    () => undefined,
  );
  return { modelName, outcome };
}

async function withAccount(
  access: ModelAccess,
  { accountId, provider }: { accountId?: string; provider: CheckedProvider },
  outcome: ConnectOutcome,
): Promise<ConnectOutcome> {
  if (outcome.kind !== "ready" || accountId === undefined) {
    return outcome;
  }
  const accounts =
    provider === "chatgpt"
      ? chatGPTAccountsStatus().accounts
      : provider === "grok"
        ? grokAccountsStatus().accounts
        : ((await access.claudeAccount?.status({}).catch(() => undefined))
            ?.accounts ?? []);
  const account = accounts.find(({ id }) => id === accountId);
  return account && accounts.length > 1
    ? {
        ...outcome,
        account: {
          id: account.id,
          label: account.label,
          ...(account.name && { name: account.name }),
        },
      }
    : outcome;
}

function chooseDefaultModel(
  access: ModelAccess,
  { accountId, provider }: { accountId?: string; provider: CheckedProvider },
) {
  switch (provider) {
    case "chatgpt": {
      const id = accountId ?? firstChatGPTAccount()?.id;
      return id
        ? setAccountDefaultModel(access, { accountId: id, provider })
        : Promise.resolve(undefined);
    }
    case "claude": {
      return setAccountDefaultModel(access, { accountId, provider });
    }
    case "grok": {
      const id = accountId ?? firstGrokAccount()?.id;
      return id
        ? setAccountDefaultModel(access, { accountId: id, provider })
        : Promise.resolve(undefined);
    }
  }
}

type Check = (input: {
  access: ModelAccess;
  accountId?: string;
  signal: AbortSignal;
}) => Promise<ConnectOutcome>;

const CHECKS: Record<CheckedProvider, Check> = {
  chatgpt: checkChatGPT,
  claude: checkClaude,
  grok: checkGrok,
};

/**
 * A session that ended, or a sign-in that left plan access out (the person
 * unchecked it on OpenAI's page, so `declined`), answers without a request;
 * otherwise one short request on the plan's everyday model settles it, since
 * only a request says whether the plan is eligible and has usage left.
 */
async function checkChatGPT({
  access,
  accountId,
  signal,
}: Parameters<Check>[0]) {
  const id = accountId ?? firstChatGPTAccount()?.id;
  if (!id) {
    return { kind: "signed-out" } as const;
  }
  await untilAborted(refreshExpiredTokens(id), signal);
  const account = chatGPTAccountsStatus().accounts.find(
    (candidate) => candidate.id === id,
  );
  if (!account || account.state === "signed-out") {
    return { kind: "signed-out" } as const;
  }
  if (account.state === "plan-disabled") {
    return { kind: "declined" } as const;
  }
  return withPlan(
    await checkWithModel(access, id, signal, chatGPTAccountDefaultModel),
    chatGPTAccountPlan(id),
  );
}

/**
 * Claude Code says without a request whether it is signed in to a plan, and
 * one short request settles whether it can be used now. Usage windows never
 * decide it: they come as whole percents, so 100 can still have room, and
 * extra usage lets a plan go past a full one. A refusal that names no reset
 * takes the time the last full window resets.
 */
async function checkClaude({
  access,
  accountId,
  signal,
}: Parameters<Check>[0]) {
  const claudeAccount = access.claudeAccount;
  if (!claudeAccount) {
    return { kind: "signed-out" } as const;
  }
  const status = await untilAborted(
    claudeAccount.status({ force: true }),
    signal,
  );
  const account =
    accountId === undefined
      ? (status.accounts.find((candidate) => candidate.kind === "signed-in") ??
        status.accounts[0])
      : status.accounts.find((candidate) => candidate.id === accountId);
  if ((!account || account.kind === "signed-out") && !claudeAccount.isRead()) {
    return {
      kind: "failed",
      message: "Claude Code didn’t say whether the account is signed in",
    } as const;
  }
  if (
    status.kind === "not-installed" ||
    !account ||
    account.kind === "signed-out"
  ) {
    return { kind: "signed-out" } as const;
  }
  if (account.kind === "not-a-plan") {
    return { kind: "no-plan" } as const;
  }
  const config = access
    .getAIProviderConfigs()
    .find((candidate) => candidate.id === account.id);
  if (!config) {
    return { kind: "signed-out" } as const;
  }
  const outcome = withPlan(
    await checkWithModel(
      access,
      config.id,
      signal,
      (models) =>
        models.find((model) => model.tags.includes("default")) ?? models[0],
    ),
    account.plan,
  );
  if (outcome.kind !== "out-of-usage" || outcome.resetsAt !== undefined) {
    return outcome;
  }
  const usage = await untilAborted(
    readClaudeUsage(access, account.id),
    signal,
  ).catch(() => {
    signal.throwIfAborted();
    return null;
  });
  const resetsAt = usage?.windows
    .filter((window) => window.used >= 100)
    .map((window) => window.resetsAt)
    .filter((at) => at !== undefined)
    .toSorted()
    .at(-1);
  return { ...outcome, ...(resetsAt && { resetsAt }) };
}

/**
 * xAI names the account's subscription when asked, so Grok answers without
 * spending a request: no paid Grok plan is `no-plan`. A failed ask
 * leaves the last answer, read here.
 */
async function checkGrok({ accountId, signal }: Parameters<Check>[0]) {
  const id = accountId ?? firstGrokAccount()?.id;
  if (!id) {
    return { kind: "signed-out" } as const;
  }
  await untilAborted(checkGrokSubscriptions({ accountId: id }), signal);
  const account = grokAccountsStatus().accounts.find(
    (candidate) => candidate.id === id,
  );
  return grokOutcome(account);
}

/** What a Grok account's state says, in the shared words. */
function grokOutcome(
  account:
    | ReturnType<typeof grokAccountsStatus>["accounts"][number]
    | undefined,
): ConnectOutcome {
  switch (account?.state) {
    case "no-subscription": {
      return { kind: "no-plan" };
    }
    case "signed-in": {
      return { kind: "ready", ...(account.plan && { plan: account.plan }) };
    }
    case undefined:
    case "signed-out": {
      return { kind: "signed-out" };
    }
  }
}

async function checkWithModel(
  access: ModelAccess,
  configId: string,
  signal: AbortSignal,
  choose: (models: AIGatewayModel.Type[]) => AIGatewayModel.Type | undefined,
): Promise<ConnectOutcome> {
  const config = access
    .getAIProviderConfigs()
    .find((candidate) => candidate.id === configId);
  if (!config) {
    return { kind: "signed-out" };
  }
  const [models] = await untilAborted(
    fetchModelResultsForProviders([config], {
      captureException: report,
      modelCache: access.modelCache,
    }),
    signal,
  );
  if (!models?.ok) {
    return {
      kind: "failed",
      message: models?.error.message ?? "Couldn't read the account's models",
    };
  }
  const model = choose(models.value);
  if (!model) {
    // A plan that lists no models has none it may use here.
    return { kind: "no-plan" };
  }
  return fromAccountCheck(
    await checkAccountWithRequest({
      models: access,
      modelURI: model.uri,
      signal,
    }),
  );
}

/** The workspace's answer about a plan account, in the shared words. */
function fromAccountCheck(check: AccountCheck): ConnectOutcome {
  switch (check.state) {
    case "not-eligible": {
      return { kind: "no-plan", ...(check.plan && { plan: check.plan }) };
    }
    case "out-of-usage": {
      return {
        kind: "out-of-usage",
        ...(check.resetsAt && { resetsAt: check.resetsAt }),
      };
    }
    case "ready": {
      return { kind: "ready", ...(check.plan && { plan: check.plan }) };
    }
    case "signed-out": {
      return { kind: "signed-out" };
    }
    case "unknown": {
      return { kind: "failed", message: check.message };
    }
  }
}

function withPlan(outcome: ConnectOutcome, plan: string | undefined) {
  return plan && (outcome.kind === "ready" || outcome.kind === "no-plan")
    ? { ...outcome, plan }
    : outcome;
}

function firstChatGPTAccount() {
  return chatGPTAccountsStatus().accounts.find(
    (account) => account.state !== "signed-out",
  );
}

function firstGrokAccount() {
  return grokAccountsStatus().accounts.find(
    (account) => account.state !== "signed-out",
  );
}

/**
 * `promise`, or the signal's reason once it ends first: for the steps that
 * take no signal of their own (Claude Code's status and usage, the model
 * list), whose answer is then dropped.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error("The account check was ended", { cause: signal.reason });
}
