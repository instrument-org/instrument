import {
  PLAN_NOT_ELIGIBLE_CODES,
  limitedFamily,
  UNTIMED_LIMIT_MS,
  usageLimitReached,
  usageLimitResetsAt,
  type SessionMessage,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { z } from "zod";

import { calendarDaysBetween, describeDate } from "./billing";
import {
  CONNECT_NAMES,
  connectNote,
  outOfUsageTitle,
  resetsWhen,
} from "./connect-copy";
import { PLAN_PERIODS } from "./plan-usage";
import { accountLine } from "./sign-in-accounts";

/** A plan the person brings from ChatGPT, Claude or Grok, signed in to its account. */
export type PlanAccountProvider =
  | "chatgpt-account"
  | "claude-account"
  | "grok-account";

const CONNECT_PROVIDER = {
  "chatgpt-account": "chatgpt",
  "claude-account": "claude",
  "grok-account": "grok",
} as const satisfies Record<PlanAccountProvider, string>;

/**
 * Why a turn on the person's ChatGPT, Claude or Grok plan stopped, when it is
 * the plan rather than the request: its usage ran out (with when it comes
 * back, where the provider says), the Claude account needs usage credits it
 * does not have (with when the plan resets, when it is spent too), or the
 * account cannot be used here: no paid plan, a plan that lapsed, a workspace
 * that does not allow other apps, or a Grok account without a paid
 * plan.
 */
export type PlanAccountStop =
  | {
      kind: "credits-required";
      provider: PlanAccountProvider;
      resetsAt?: Date;
      stoppedAt: Date;
    }
  | { kind: "not-eligible"; provider: PlanAccountProvider }
  | {
      kind: "usage-limit";
      /** Which of a Claude plan's limits, as Claude Code names it, where it said. */
      limit?: string;
      provider: PlanAccountProvider;
      resetsAt?: Date;
      stoppedAt: Date;
    };

/** The AI gateway's code for a Claude turn refused for want of usage credits. */
const CREDITS_REQUIRED_CODE = "claude_account_credits_required";

/** Where a Claude account's usage is seen and usage credits are bought. */
export const CLAUDE_USAGE_URL = "https://claude.ai/settings/usage";

/**
 * How long a usage limit with no reset time is shown as a stop, before the
 * note says only that it stopped the chat: the shortest window a plan
 * provider is known to use.
 */
const UNTIMED_STOP_FRESH_MS = 5 * 60 * 60 * 1000;

const bodySchema = z.object({
  error: z.object({
    code: z.string().nullish(),
    type: z.string().nullish(),
  }),
});

function readBody(responseBody: string | undefined) {
  if (!responseBody) {
    return undefined;
  }
  try {
    return bodySchema.safeParse(JSON.parse(responseBody)).data?.error;
  } catch {
    return undefined;
  }
}

function isPlanAccountProvider(
  provider: string | undefined,
): provider is PlanAccountProvider {
  return provider !== undefined && provider in CONNECT_PROVIDER;
}

/** Why this turn's plan stopped it, or undefined when the plan did not. */
export function planAccountStop(
  message: SessionMessage.Assistant,
): PlanAccountStop | undefined {
  const error = message.metadata.error;
  const provider = message.metadata.aiGatewayModel?.params.provider;
  if (!error || !isPlanAccountProvider(provider)) {
    return undefined;
  }
  const body =
    error.kind === "api-call" ? readBody(error.responseBody) : undefined;
  const code = body?.code ?? body?.type;
  if (code && PLAN_NOT_ELIGIBLE_CODES.has(code)) {
    return { kind: "not-eligible", provider };
  }
  const stoppedAt = new Date(message.metadata.createdAt);
  const resetsAt =
    error.kind === "api-call"
      ? usageLimitResetsAt(error.responseBody, stoppedAt)
      : undefined;
  if (code === CREDITS_REQUIRED_CODE) {
    return {
      kind: "credits-required",
      provider,
      ...(resetsAt && { resetsAt }),
      stoppedAt,
    };
  }
  const classification =
    "classification" in error ? error.classification : undefined;
  // xAI refuses a Grok account with no plan behind it as a 429 the
  // classifier reads as `auth`; a 401 or 403 is a session that ended.
  if (
    provider === "grok-account" &&
    classification === "auth" &&
    error.kind === "api-call" &&
    error.statusCode === 429
  ) {
    return { kind: "not-eligible", provider };
  }
  if (classification !== "usage-limit") {
    return undefined;
  }
  const limit =
    error.kind === "api-call"
      ? usageLimitReached(error.responseBody)
      : undefined;
  return {
    kind: "usage-limit",
    ...(limit !== undefined && { limit }),
    provider,
    ...(resetsAt && { resetsAt }),
    stoppedAt,
  };
}

/**
 * The stop the chat ended on, read off its last reply as the billing notice
 * reads its own: nothing while a turn runs or once something has been said
 * since.
 */
export function lastPlanAccountStop({
  isAgentRunning,
  messages,
}: {
  isAgentRunning: boolean;
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[];
}):
  | undefined
  | {
      /** The connection the stopped turn ran on: which of the person's accounts. */
      providerConfigId: string | undefined;
      messageId: string;
      stop: PlanAccountStop;
    } {
  if (isAgentRunning) {
    return undefined;
  }
  const last = messages.findLast(
    (message) => message.role === "assistant" || message.role === "user",
  );
  if (last?.role !== "assistant") {
    return undefined;
  }
  const stop = planAccountStop(last);
  return (
    stop && {
      messageId: last.id,
      providerConfigId: last.metadata.aiGatewayModel?.params.providerConfigId,
      stop,
    }
  );
}

function planAccountName(provider: PlanAccountProvider) {
  return CONNECT_NAMES[CONNECT_PROVIDER[provider]];
}

/**
 * Has the usage the stop was about come back by now: a spent plan's, with or
 * without the credits that could have carried on past it.
 */
export function hasUsageReturned(stop: PlanAccountStop, now: Date) {
  return (
    stop.kind !== "not-eligible" &&
    stop.resetsAt !== undefined &&
    stop.resetsAt.getTime() <= now.getTime()
  );
}

/**
 * How a usage limit with no reset time has aged: shown as a stop at first,
 * then `stale`, said only as having stopped the chat, and `expired`, not
 * said at all. Undefined for any other stop.
 */
export function untimedStopAge(
  stop: PlanAccountStop,
  now: Date,
): "expired" | "fresh" | "stale" | undefined {
  if (stop.kind !== "usage-limit" || stop.resetsAt) {
    return undefined;
  }
  const age = now.getTime() - stop.stoppedAt.getTime();
  return age >= UNTIMED_LIMIT_MS
    ? "expired"
    : age >= UNTIMED_STOP_FRESH_MS
      ? "stale"
      : "fresh";
}

/** When an untimed stop next ages (`untimedStopAge`), for its note to redraw then. */
export function untimedStopAgesAt(stop: PlanAccountStop, now: Date) {
  const age = untimedStopAge(stop, now);
  if (stop.kind !== "usage-limit" || age === undefined || age === "expired") {
    return undefined;
  }
  return new Date(
    stop.stoppedAt.getTime() +
      (age === "fresh" ? UNTIMED_STOP_FRESH_MS : UNTIMED_LIMIT_MS),
  );
}

/** "earlier today", "yesterday", "on December 2". */
function describeStoppedAt(stoppedAt: Date, now: Date) {
  const days = calendarDaysBetween(stoppedAt, now);
  return days <= 0
    ? "earlier today"
    : days === 1
      ? "yesterday"
      : `on ${describeDate(stoppedAt, now)}`;
}

/**
 * The words of the note over the reply box: what stopped the chat, and when
 * the provider said the usage comes back, as a line of its own. `usageBack`
 * is a later answer on the same connection, in any chat, and `account` the
 * account's label where there are several, which leads the line.
 */
export function planAccountNoteText(
  stop: PlanAccountStop,
  now: Date,
  {
    account,
    usageBack = false,
  }: { account?: string; usageBack?: boolean } = {},
): { line?: string; title: string } {
  const name = planAccountName(stop.provider);
  // Said only of one model's limit, since other models may have room.
  const period =
    stop.kind === "usage-limit" && limitedFamily(stop.limit)
      ? PLAN_PERIODS[stop.limit ?? ""]
      : undefined;
  const named = account ? { line: accountLine(account) } : {};
  if (usageBack || hasUsageReturned(stop, now)) {
    return { ...named, title: `Your ${name} usage limit has reset.` };
  }
  if (stop.kind === "credits-required") {
    const resets = stop.resetsAt && resetsWhen(stop.resetsAt, now);
    return {
      ...named,
      ...(resets && {
        line: account
          ? accountLine(account, `Usage limit resets ${resets}`)
          : `Your usage limit resets ${resets}.`,
      }),
      title: `You’re out of ${name} usage credits.`,
    };
  }
  if (stop.kind === "usage-limit" && untimedStopAge(stop, now) === "stale") {
    return {
      ...named,
      title: `You reached your ${name} usage limit ${describeStoppedAt(stop.stoppedAt, now)}.`,
    };
  }
  if (stop.kind === "usage-limit") {
    const resets = stop.resetsAt && resetsWhen(stop.resetsAt, now);
    return {
      ...named,
      ...(resets && {
        line: account
          ? accountLine(account, `Resets ${resets}`)
          : `It resets ${resets}.`,
      }),
      title: `${outOfUsageTitle(CONNECT_PROVIDER[stop.provider])}${period ? ` for ${period}` : ""}.`,
    };
  }
  return {
    ...named,
    title:
      connectNote({ kind: "no-plan" }, CONNECT_PROVIDER[stop.provider], {
        now,
      }) ?? "",
  };
}

/**
 * The line the stopped turn ends on in the transcript. It names no time, so
 * it stays true however long after the stop it is read.
 */
export function planAccountStopLine(stop: PlanAccountStop) {
  const name = planAccountName(stop.provider);
  if (stop.kind === "credits-required") {
    return `Stopped: out of ${name} usage credits.`;
  }
  if (stop.kind === "not-eligible") {
    return `Stopped: this ${name} account needs a paid plan.`;
  }
  return `Stopped: ${name} usage limit reached.`;
}
