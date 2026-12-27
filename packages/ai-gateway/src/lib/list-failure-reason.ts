import {
  type AIProviderType,
  isExpectedNetworkError,
} from "@instrument-org/shared";
import { z } from "zod";

import { TypedError } from "./errors";

/**
 * Why a provider gave no list of models: it turned the sign-in or key down,
 * nothing answered, or anything else.
 */
export const ListFailureReasonSchema = z.enum([
  "refused",
  "unknown",
  "unreachable",
]);

export type ListFailureReason = z.output<typeof ListFailureReasonSchema>;

export function listFailureReason(
  type: AIProviderType,
  error: Error,
): ListFailureReason {
  const status = error instanceof TypedError.Fetch ? error.status : undefined;
  if (
    status === 401 ||
    status === 403 ||
    // Google answers a key it doesn't know as a bad request.
    (status === 400 && type === "google")
  ) {
    return "refused";
  }
  return isExpectedNetworkError(error) ? "unreachable" : "unknown";
}
