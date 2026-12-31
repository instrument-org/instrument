import { type AIProviderType } from "@instrument-org/shared";
import { createHash } from "node:crypto";

/**
 * Who an account is at its provider, as a hash that comes out the same on
 * every computer signed in to it. It goes in a chat's records, so `identity`
 * has to hold something a person who knows the account's address could not
 * guess, or the hash would confirm the address.
 */
export function accountFingerprint(
  provider: AIProviderType,
  ...identity: string[]
): string {
  return createHash("sha256")
    .update(JSON.stringify([provider, ...identity]))
    .digest("hex")
    .slice(0, 16);
}
