/**
 * How long a refusal's headers ask to wait before another try: the
 * `retry-after-ms` some providers send, or `Retry-After`, in seconds or as a
 * date. Undefined when they name no wait, or one that can't be read.
 */
export function readRetryAfterMs(
  headers: Headers,
  now = Date.now(),
): number | undefined {
  const milliseconds = headers.get("retry-after-ms")?.trim();
  if (milliseconds && isAmount(milliseconds)) {
    return Number(milliseconds);
  }
  const value = headers.get("retry-after")?.trim();
  if (!value) {
    return undefined;
  }
  const until = isAmount(value)
    ? now + Number(value) * 1000
    : Date.parse(value);
  return Number.isNaN(until) ? undefined : Math.max(0, until - now);
}

const isAmount = (value: string) => /^\d+(\.\d+)?$/.test(value);
