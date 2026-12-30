import {
  type PlanRefusal,
  PlanRefusalBodySchema,
} from "@instrument-org/shared";
import { z } from "zod";

import { type PlatformRefusal } from "../types";

/** The statuses our platform refuses a hosted request with. */
export const REFUSAL_STATUSES = new Set([402, 429, 503]);

const PlatformRefusalBodySchema = z.object({
  error: z.looseObject({ code: z.string(), message: z.string().optional() }),
});

/**
 * A refusal's code and fields, read off a copy of the response so the caller
 * still streams the original. Anything without an `error.code` (an upstream
 * provider's own 429 passed through, say) is not one of ours.
 */
export async function readPlatformRefusal(
  response: Response,
  path: string,
): Promise<PlatformRefusal | undefined> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return;
  }
  const parsed = PlatformRefusalBodySchema.safeParse(body);
  if (!parsed.success) {
    return;
  }
  const { code, message, ...details } = parsed.data.error;
  const retryAfter = Number(response.headers.get("retry-after"));
  return {
    at: Date.now(),
    code,
    details,
    message,
    path,
    ...(Number.isFinite(retryAfter) &&
      retryAfter > 0 && { retryAfterSeconds: retryAfter }),
    status: response.status,
  };
}

/**
 * The `error.code` of a failed response's body text from our platform, such
 * as `concurrency-limit`; undefined for any other body, a provider's own 429
 * passed through included.
 */
export function platformRefusalCode(
  body: string | undefined,
): string | undefined {
  if (!body) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  return PlatformRefusalBodySchema.safeParse(parsed).data?.error.code;
}

const AccountLimitBodySchema = z.object({
  error: z.object({
    code: z.literal("rate-limit-exceeded"),
    limitedBy: z.literal("account"),
  }),
});

/**
 * Whether a failed response's body text from our platform says the account
 * sent too many requests in the last minute, which every request of the
 * account shares. False when the company behind one model throttled that
 * model (`limitedBy: "model"`), and from a server that does not say which.
 */
export function isAccountRateLimit(body: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  return AccountLimitBodySchema.safeParse(parsed).success;
}

/**
 * The plan refusal a response body says, from its text. Undefined for any
 * other body: a concurrency limit, a server error, or a provider's own 402
 * or 429 passed through.
 */
export function planRefusalIn(
  body: string | undefined,
): PlanRefusal | undefined {
  if (!body) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  const result = PlanRefusalBodySchema.safeParse(parsed);
  return result.success ? result.data.error : undefined;
}
