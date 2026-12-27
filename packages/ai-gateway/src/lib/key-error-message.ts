import { type AIProviderType } from "@instrument-org/shared";

import { listFailureReason } from "./list-failure-reason";
import { getProviderMetadata } from "./providers/metadata";

/**
 * What a person adding a key reads when checking it failed: the provider
 * turned the key down, or it could not be checked.
 */
export function keyErrorMessage(type: AIProviderType, error: Error): string {
  const reason = listFailureReason(type, error);
  const isRefused = reason === "refused";
  if (type === "openai-compatible") {
    return isRefused
      ? "This server didn’t accept the key."
      : reason === "unreachable"
        ? "Couldn’t reach this server. Check the address and that it’s running."
        : "Couldn’t list the models on this server. Check the address.";
  }
  const { name } = getProviderMetadata(type);
  return isRefused
    ? `${name} didn’t accept this key.`
    : `Couldn’t check this key with ${name}.`;
}
