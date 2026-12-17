import { isConnectFailureMessage } from "@instrument-org/shared";
import { APICallError, RetryError } from "ai";
import { z } from "zod";

export const gatewayResponseBodySchema = z
  .string()
  .transform((jsonString, ctx) => {
    try {
      return JSON.parse(jsonString) as unknown;
    } catch (error: unknown) {
      ctx.addIssue({
        code: "custom",
        message: error instanceof Error ? error.message : "Invalid JSON",
      });
      return z.NEVER;
    }
  })
  .pipe(
    z.object({
      // Only the two fields anything here reads. `code` is deliberately absent:
      // providers disagree about whether it is a string or the HTTP status as a
      // number, and demanding either made every body carrying the other one
      // fail to parse, taking `message` and `retryable` down with it.
      error: z
        .object({
          message: z.string().optional(),
          retryable: z.boolean().optional(),
        })
        .optional(),
    }),
  );

/**
 * Whether the gateway said the request can't succeed by asking again. The AI
 * SDK retries every 429 whatever its body says, and when the retries run out
 * it throws them wrapped, so the last attempt's answer is read from inside.
 */
export function isNonRetryableGatewayError(error: unknown): boolean {
  if (RetryError.isInstance(error)) {
    return isNonRetryableGatewayError(error.lastError);
  }
  if (!APICallError.isInstance(error) || !error.responseBody) {
    return false;
  }
  const result = gatewayResponseBodySchema.safeParse(error.responseBody);
  return result.success && result.data.error?.retryable === false;
}

/**
 * Whether the gateway answered that the provider could not be reached at all,
 * which it relays as a 500 carrying undici's message: the network is down, or
 * a model server on this computer is not running.
 */
export function isGatewayConnectFailure(error: unknown): boolean {
  if (RetryError.isInstance(error)) {
    return isGatewayConnectFailure(error.lastError);
  }
  return (
    APICallError.isInstance(error) && isConnectFailureMessage(error.message)
  );
}
