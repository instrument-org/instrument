import {
  createHostedLimiter,
  DEFAULT_HOSTED_LIMITS,
  type HostedLimiter,
  type HostedLimits,
  type HostedRelease,
} from "@instrument-org/ai-gateway";
import { type WorkspaceConfig } from "@instrument-org/workspace/electron";
import { randomUUID } from "node:crypto";

/**
 * The one limiter every hosted request from this app goes through (the model
 * proxy's, search's and dictation's), so together they stay under what the
 * platform admits for the account at once and a minute.
 */
export const hostedLimiter = createHostedLimiter();

/**
 * Takes the limits the billing status names, or the defaults from a platform
 * that names none.
 */
export function recordHostedLimits(limits: HostedLimits | undefined) {
  hostedLimiter.setLimits(limits ?? DEFAULT_HOSTED_LIMITS);
}

/**
 * `limiter` as the workspace reaches it: each slot it acquires is named by a
 * lease, which its release names.
 */
export function hostedLeases(
  limiter: HostedLimiter,
): NonNullable<WorkspaceConfig["hostedLimiter"]> {
  const releases = new Map<string, HostedRelease>();
  return {
    acquire: async (request, options) => {
      const release = await limiter.acquire({
        ...request,
        signal: options?.signal,
      });
      const lease = randomUUID();
      releases.set(lease, release);
      return { lease };
    },
    release: ({ lease, refusal }) => {
      const release = releases.get(lease);
      releases.delete(lease);
      release?.({ refusal });
    },
  };
}
