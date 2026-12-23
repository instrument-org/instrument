import { rpcClient } from "@/client/rpc/client";
import { type ConnectProvider } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

export type PlanProvider = Exclude<ConnectProvider, "instrument">;

/**
 * Which plans are signed in and usable now, from each account's own status,
 * or undefined until all three have answered.
 */
export function useConnectedPlans(): Record<PlanProvider, boolean> | undefined {
  const { data: chatgpt } = useQuery(
    rpcClient.workspace.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const { data: claude } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const { data: grok } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
  );
  if (!chatgpt || !claude || !grok) {
    return undefined;
  }
  return {
    chatgpt: chatgpt.accounts.some((account) => account.state === "signed-in"),
    claude: claude.kind === "signed-in",
    grok: grok.accounts.some((account) => account.state === "signed-in"),
  };
}

/**
 * Where one plan stands: connected; signed in only to accounts with no paid
 * plan, which only xAI says; or neither. Undefined until the statuses answer.
 */
export function usePlanStanding(
  provider: PlanProvider,
): "connected" | "neither" | "no-plan" | undefined {
  const plans = useConnectedPlans();
  const { data: grok } = useQuery(
    rpcClient.workspace.grokAccount.live.status.experimental_liveOptions(),
  );
  if (plans === undefined) {
    return undefined;
  }
  if (plans[provider]) {
    return "connected";
  }
  return provider === "grok" &&
    grok?.accounts.some((account) => account.state === "no-subscription")
    ? "no-plan"
    : "neither";
}
