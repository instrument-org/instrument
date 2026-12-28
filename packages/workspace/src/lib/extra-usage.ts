import { type SharedV4ProviderMetadata } from "@ai-sdk/provider";
import { z } from "zod";

/**
 * The plan usage the Claude account's provider reports on each step's
 * finish (`step-stream.ts` in the AI gateway).
 */
const ClaudeAccountRateLimitSchema = z.object({
  "claude-account": z.object({
    rateLimit: z.object({
      isUsingOverage: z.boolean().nullish(),
      rateLimitType: z.string().nullish(),
      resetsAt: z.number().nullish(),
      utilization: z.number().nullish(),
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
  const rateLimit = rateLimitOf(providerMetadata);
  if (rateLimit?.isUsingOverage !== true) {
    return undefined;
  }
  return typeof rateLimit.resetsAt === "number"
    ? { planResetsAt: rateLimit.resetsAt }
    : {};
}

/**
 * How much of the person's Claude plan was used as of a step the plan itself
 * served, for the one limit Claude Code named. It names one when a limit is
 * getting close, and often gives no share before that.
 */
export function planUsageOf(
  providerMetadata: SharedV4ProviderMetadata | undefined,
) {
  const rateLimit = rateLimitOf(providerMetadata);
  if (
    !rateLimit ||
    rateLimit.isUsingOverage === true ||
    typeof rateLimit.rateLimitType !== "string" ||
    typeof rateLimit.resetsAt !== "number" ||
    typeof rateLimit.utilization !== "number"
  ) {
    return undefined;
  }
  return {
    limit: rateLimit.rateLimitType,
    // Reported as a fraction, whose product with 100 can fall just short of
    // the whole percent it stands for.
    percentUsed: Math.round(rateLimit.utilization * 1000) / 10,
    resetsAt: rateLimit.resetsAt,
  };
}

function rateLimitOf(providerMetadata: SharedV4ProviderMetadata | undefined) {
  return ClaudeAccountRateLimitSchema.safeParse(providerMetadata).data?.[
    "claude-account"
  ].rateLimit;
}
