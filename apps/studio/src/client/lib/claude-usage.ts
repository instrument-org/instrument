import { rpcClient } from "@/client/rpc/client";
import { type WorkspaceDevice } from "@/client/components/settings/computers-section";

/** A limit this full is amber. */
export const RUNNING_LOW_PERCENT = 80;

/** A Claude account's usage, as the computer it is signed in on last read it. */
export type AccountUsage = NonNullable<
  NonNullable<WorkspaceDevice["connections"]>[number]["usage"]
>;

/** The one reading this computer keeps of an account's usage, taken again as it is asked for once it no longer stands. */
export const claudeUsageOptions = (accountId: string) =>
  rpcClient.workspace.models.live.claudeUsage.experimental_liveOptions({
    input: { accountId },
  });

/** The reading to show of what `claudeUsageOptions` gives: none where the newest read failed. */
export function readingOf(
  usage: { failed?: boolean; reading?: AccountUsage } | undefined,
): AccountUsage | undefined {
  return usage?.failed ? undefined : usage?.reading;
}
