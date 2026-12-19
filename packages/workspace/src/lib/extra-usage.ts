import { type SharedV4ProviderMetadata } from "@ai-sdk/provider";
import { z } from "zod";

/**
 * The plan usage the Claude account's provider reports on each step's
 * finish (`step-stream.ts` in the AI gateway), as far as extra usage goes.
 */
const ClaudeAccountRateLimitSchema = z.object({
  "claude-account": z.object({
    rateLimit: z.object({
      isUsingOverage: z.boolean().nullish(),
      resetsAt: z.number().nullish(),
    }),
  }),
});

/**
 * What a step's provider metadata says about extra usage: present when the
 * person's Claude plan served it from extra usage, paid past the plan's own
 * limit, with when the plan resets (seconds since the epoch) where Claude
 * Code said.
 */
export function extraUsageOf(
  providerMetadata: SharedV4ProviderMetadata | undefined,
) {
  const rateLimit =
    ClaudeAccountRateLimitSchema.safeParse(providerMetadata).data?.[
      "claude-account"
    ].rateLimit;
  if (rateLimit?.isUsingOverage !== true) {
    return undefined;
  }
  return typeof rateLimit.resetsAt === "number"
    ? { planResetsAt: rateLimit.resetsAt }
    : {};
}
