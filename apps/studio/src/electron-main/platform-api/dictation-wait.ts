import { platformRefusalCode } from "@instrument-org/ai-gateway/electron";
import { readRetryAfterMs } from "@instrument-org/shared/retry-after";

/** The refusals that end by waiting: too many requests at once, or in a minute. */
const WAITED_OUT = new Set(["concurrency-limit", "rate-limit-exceeded"]);

/** The shortest wait before asking again, whatever the platform names. */
const SHORTEST_WAIT_MS = 1000;

/**
 * How long to wait before asking for dictation again after a refusal, and
 * undefined where waiting is no use: the platform names no wait, it refused
 * for something a wait does not end (a spent plan), or the wait runs past
 * `deadline`, when nobody would still be waiting on the words.
 */
export function dictationWaitMs(
  { body, headers, status }: { body: string; headers: Headers; status: number },
  deadline: number,
): number | undefined {
  if (status !== 429 || !WAITED_OUT.has(platformRefusalCode(body) ?? "")) {
    return undefined;
  }
  const askedMs = readRetryAfterMs(headers);
  if (askedMs === undefined) {
    return undefined;
  }
  const waitMs = Math.max(askedMs, SHORTEST_WAIT_MS);
  return Date.now() + waitMs < deadline ? waitMs : undefined;
}

/** Waits, resolving early once `signal` aborts. */
export function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
