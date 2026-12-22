import {
  type AIProviderType,
  isExpectedNetworkError,
} from "@instrument-org/shared";

import { TypedError } from "./errors";
import { getProviderMetadata } from "./providers/metadata";

/**
 * What a person adding a key reads when checking it failed: the provider
 * turned the key down, or it could not be checked.
 */
export function keyErrorMessage(type: AIProviderType, error: Error): string {
  const status = error instanceof TypedError.Fetch ? error.status : undefined;
  const isRefused =
    status === 401 ||
    status === 403 ||
    // Google answers a key it doesn't know as a bad request.
    (status === 400 && type === "google");
  if (type === "openai-compatible") {
    return isRefused
      ? "This server didn’t accept the key."
      : isExpectedNetworkError(error)
        ? "Couldn’t reach this server. Check the address and that it’s running."
        : "Couldn’t list the models on this server. Check the address.";
  }
  const { name } = getProviderMetadata(type);
  return isRefused
    ? `${name} didn’t accept this key.`
    : `Couldn’t check this key with ${name}.`;
}
