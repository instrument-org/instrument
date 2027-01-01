import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { claudeUsageOptions, readingOf } from "@/client/lib/claude-usage";
import { chosenModelOn } from "@/client/lib/model-picker-rows";
import { planUsageLeft } from "@/client/lib/plan-usage";
import { rpcClient } from "@/client/rpc/client";
import {
  type AIGatewayModel,
  type AIGatewayModelURI,
} from "@instrument-org/ai-gateway/client";
import { skipToken, useQueries, useQuery } from "@tanstack/react-query";

/**
 * The other Claude account a chat stopped at one's usage limit can go on
 * with: signed in, on, offering the chat's model, and with room in every
 * limit on it by its latest reading. The one with the most left, where
 * several have room. Their usage is asked for as the chat stops and each time
 * it comes back on screen, and an account whose reading failed is never the one.
 */
export function useClaudeAccountWithRoom({
  isStopped,
  models = [],
  modelURI,
  unavailable,
}: {
  isStopped: boolean;
  models?: AIGatewayModel.Type[];
  /** The chat's model, on the account that reached its limit. */
  modelURI: AIGatewayModelURI.Type | undefined;
  /** The connections that are turned off or signed out. */
  unavailable: ReadonlySet<string>;
}): { label: string; modelURI: AIGatewayModelURI.Type } | undefined {
  const isShown = useIsActiveTab();
  const isAsked = isStopped && isShown;
  const { data: status } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions({
      input: isAsked ? undefined : skipToken,
    }),
  );
  const candidates = (isAsked ? (status?.accounts ?? []) : []).flatMap(
    (account) => {
      const model =
        account.kind === "signed-in" && !unavailable.has(account.id)
          ? chosenModelOn({ accountId: account.id, chosen: modelURI, models })
          : undefined;
      return model ? [{ id: account.id, label: account.label, model }] : [];
    },
  );
  const readings = useQueries({
    queries: candidates.map(({ id }) => claudeUsageOptions(id)),
  });

  const now = new Date();
  const [most] = candidates
    .map(({ label, model }, index) => {
      const reading = readings[index];
      return {
        label,
        left:
          planUsageLeft(
            reading?.isError ? undefined : readingOf(reading?.data),
            {
              modelName: model.name,
              now,
            },
          ) ?? 0,
        modelURI: model.uri,
      };
    })
    .toSorted((a, b) => b.left - a.left);
  return most && most.left > 0
    ? { label: most.label, modelURI: most.modelURI }
    : undefined;
}
