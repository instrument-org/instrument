import { rpcClient } from "@/client/rpc/client";
import { type AIProviderConfigId } from "@instrument-org/shared";
import { useState } from "react";

/**
 * Whether an OpenRouter config's key has nothing left to spend. One whose
 * credits can't be read counts as having some, so the check never stops
 * anyone.
 */
export async function hasNoCredits(providerId: AIProviderConfigId) {
  const result = await rpcClient.workspace.providerConfig.credits
    .call({ id: providerId })
    .catch(() => {
      // Nothing to say: the key was accepted, and credits that can't be read
      // are no reason to stop.
      return undefined;
    });
  return result !== undefined && result.credits.remaining <= 0;
}

/** Looks again for credits the person says they added, and goes on once there are some. */
export function useCreditsCheck(
  providerId: AIProviderConfigId,
  onCredited: () => void,
) {
  const [state, setState] = useState<"checking" | "idle" | "still-none">(
    "idle",
  );
  return {
    checkAgain: async () => {
      setState("checking");
      if (await hasNoCredits(providerId)) {
        setState("still-none");
      } else {
        onCredited();
      }
    },
    isChecking: state === "checking",
    isStillNone: state === "still-none",
  };
}
