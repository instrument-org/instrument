import {
  type SessionMessage,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";

import { USAGE_WARNING_PERCENT } from "./billing";
import { resetsWhen } from "./connect-copy";
import { accountLine } from "./sign-in-accounts";

/** Claude Code's limits, as the words after "your Claude plan for" or "your Claude usage limit for". */
export const PLAN_PERIODS: Record<string, string | undefined> = {
  five_hour: "this session",
  seven_day: "this week",
  seven_day_opus: "Opus this week",
  seven_day_sonnet: "Sonnet this week",
};

type PlanUsageWarning = {
  /** The account and the limit, so each is dismissed apart from the others. */
  key: string;
  percent: number;
  period: string;
  resetsAt: Date;
};

/**
 * The Claude plan limit a chat is close to, by its last reply on the account
 * its model runs on. A person can connect two Claude accounts, each with its
 * own limits. None once the reset has passed.
 */
export function planUsageWarning({
  messages,
  now,
  providerConfigId,
}: {
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[];
  now: Date;
  /** The connection the chat's model names, where it names one. */
  providerConfigId: null | string;
}): PlanUsageWarning | undefined {
  for (const message of messages.toReversed()) {
    if (message.role !== "assistant") {
      continue;
    }
    const params = message.metadata.aiGatewayModel?.params;
    if (
      params?.provider !== "claude-account" ||
      (providerConfigId !== null &&
        params.providerConfigId !== providerConfigId)
    ) {
      continue;
    }
    const { planUsage } = message.metadata;
    const period = planUsage && PLAN_PERIODS[planUsage.limit];
    if (
      !period ||
      planUsage.percentUsed < USAGE_WARNING_PERCENT ||
      planUsage.percentUsed >= 100 ||
      planUsage.resetsAt * 1000 <= now.getTime()
    ) {
      return undefined;
    }
    return {
      key: `${params.providerConfigId}/${planUsage.limit}`,
      percent: Math.floor(planUsage.percentUsed),
      period,
      resetsAt: new Date(planUsage.resetsAt * 1000),
    };
  }
  return undefined;
}

/** The warning's words; `account` is the account's label where there are several. */
export function planUsageWarningText(
  warning: PlanUsageWarning,
  now: Date,
  account?: string,
): { line?: string; title: string } {
  const used = `You’ve used ${warning.percent}% of your Claude plan for ${warning.period}.`;
  const resets = resetsWhen(warning.resetsAt, now);
  return account
    ? { line: accountLine(account, `Resets ${resets}`), title: used }
    : { title: `${used} It resets ${resets}.` };
}
