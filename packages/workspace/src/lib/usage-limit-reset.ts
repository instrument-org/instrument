/** The `error` a refusal's response body carries, or undefined when it has none. */
export function refusalError(responseBody: unknown): object | undefined {
  if (typeof responseBody !== "string" || !responseBody) {
    return undefined;
  }
  let body: unknown;
  try {
    body = JSON.parse(responseBody);
  } catch {
    return undefined;
  }
  return typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "object" &&
    body.error !== null
    ? body.error
    : undefined;
}

/**
 * When a usage refusal says the limit resets, read from its response body:
 * Claude's `resets_at` (seconds since the epoch, or an ISO time),
 * ChatGPT's `resets_in_seconds`, counted from when the refusal came, or
 * Instrument's own `resetsAt` (an ISO time).
 * Undefined when the body names neither, which ChatGPT's Subscription
 * Sharing refusal never does.
 */
export function usageLimitResetsAt(
  responseBody: unknown,
  refusedAt: Date,
): Date | undefined {
  const inner = refusalError(responseBody);
  if (!inner) {
    return undefined;
  }
  const at =
    "resets_at" in inner && typeof inner.resets_at === "number"
      ? new Date(inner.resets_at * 1000)
      : "resets_at" in inner && typeof inner.resets_at === "string"
        ? new Date(inner.resets_at)
        : "resets_in_seconds" in inner &&
            typeof inner.resets_in_seconds === "number"
          ? new Date(refusedAt.getTime() + inner.resets_in_seconds * 1000)
          : "resetsAt" in inner && typeof inner.resetsAt === "string"
            ? new Date(inner.resetsAt)
            : undefined;
  return at && !Number.isNaN(at.getTime()) ? at : undefined;
}
