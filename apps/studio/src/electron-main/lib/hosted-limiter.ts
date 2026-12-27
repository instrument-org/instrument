import {
  createHostedLimiter,
  DEFAULT_HOSTED_LIMITS,
  type HostedLimiter,
  type HostedLimits,
  type HostedRelease,
} from "@instrument-org/ai-gateway/electron";
import { type WorkspaceConfig } from "@instrument-org/workspace/workspace-host-protocol";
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
 * lease, which its release names; a lease released while its acquire still
 * waits takes it out of the queue. Given `closed`, the signal of the link
 * the workspace reaches it over, every lease still held when it fires is
 * released, and every request still waiting gives up its place, since a
 * host process that went away releases nothing.
 */
export function hostedLeases(
  limiter: HostedLimiter,
  { closed }: { closed?: AbortSignal } = {},
): NonNullable<WorkspaceConfig["hostedLimiter"]> {
  const releases = new Map<string, HostedRelease>();
  /** Each acquire still waiting, by its lease, aborted by that lease's release. */
  const waiting = new Map<string, AbortController>();
  closed?.addEventListener(
    "abort",
    () => {
      for (const release of releases.values()) {
        release();
      }
      releases.clear();
    },
    { once: true },
  );
  return {
    acquire: async ({ lease = randomUUID(), ...request }, options) => {
      const released = new AbortController();
      waiting.set(lease, released);
      const signal = AbortSignal.any(
        [released.signal, closed, options?.signal].filter(
          (one) => one !== undefined,
        ),
      );
      let release: HostedRelease;
      try {
        release = await limiter.acquire({ ...request, signal });
      } finally {
        waiting.delete(lease);
      }
      // Granted in the same turn as it was given up, so nobody holds the lease
      // to release it.
      if (signal.aborted) {
        release();
        signal.throwIfAborted();
      }
      releases.set(lease, release);
      return { lease };
    },
    release: ({ lease, refusal }) => {
      waiting
        .get(lease)
        ?.abort(new Error("The lease was released while it waited"));
      const release = releases.get(lease);
      releases.delete(lease);
      release?.({ refusal });
    },
  };
}
