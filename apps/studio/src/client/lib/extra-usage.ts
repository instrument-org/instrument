import {
  type SessionMessage,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";

import { resetsWhen } from "./connect-copy";
import { accountLine } from "./sign-in-accounts";

/**
 * The run of replies the Claude account the chat's model runs on has been
 * serving from extra usage, up to its last reply in the chat: `about` names
 * the run, by when the plan resets where Claude Code said (the same in every
 * chat, so one dismissal covers the run everywhere) or else by the run's first
 * reply. Undefined when the account's last reply was within its own limit, or
 * the reset it named has passed.
 */
export function extraUsageRun({
  messages,
  now,
  providerConfigId,
}: {
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[];
  now: Date;
  /** The connection the chat's model names, where it names one. */
  providerConfigId: null | string;
}): undefined | { about: string; planResetsAt?: Date } {
  let first: string | undefined;
  let planResetsAt: number | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant") {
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
    const { extraUsage } = message.metadata;
    if (!extraUsage) {
      break;
    }
    first = message.id;
    planResetsAt ??= extraUsage.planResetsAt;
  }
  if (first === undefined) {
    return undefined;
  }
  if (planResetsAt === undefined) {
    return { about: first };
  }
  const resetsAt = new Date(planResetsAt * 1000);
  return resetsAt.getTime() > now.getTime()
    ? { about: `plan:${String(planResetsAt)}`, planResetsAt: resetsAt }
    : undefined;
}

/** The note's words while the chat runs on extra usage; `account` is the account's label where there are several. */
export function extraUsageNoteText(
  run: { planResetsAt?: Date },
  now: Date,
  account?: string,
): { line?: string; title: string } {
  const resets = run.planResetsAt && resetsWhen(run.planResetsAt, now);
  return {
    ...(account
      ? {
          line: accountLine(account, resets && `Usage limit resets ${resets}`),
        }
      : resets && { line: `Your usage limit resets ${resets}.` }),
    title: "You’re using Claude extra usage.",
  };
}
