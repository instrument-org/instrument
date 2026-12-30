import { type RPCOutput } from "@/client/rpc/client";
import { isSignInAccountType } from "@/shared/notices";
import { OUR_MODELS } from "@instrument-org/shared";

/** A connection whose list of models failed, as the models' lists report it. */
export type ListFailure =
  RPCOutput["workspace"]["models"]["list"]["errors"][number];

/** Whether a connection's list failed because its provider turned the saved key down. */
export const isKeyRefused = ({ config, reason }: ListFailure) =>
  reason === "refused" &&
  !isSignInAccountType(config.type) &&
  config.type !== OUR_MODELS.providerType;

/**
 * What a connection's failed list says, everywhere it is said, `name` being
 * what the connection is called and `isLocal` whether it is a server on the
 * person's own computer or network.
 */
export function listFailureWords(
  failure: ListFailure,
  { isLocal = false, name }: { isLocal?: boolean; name: string },
): { line?: string; text: string } {
  if (isKeyRefused(failure)) {
    return { text: `${name} didn’t accept this key` };
  }
  if (failure.reason === "unreachable") {
    return {
      text: `Couldn’t reach ${name}`,
      ...(isLocal && { line: "Make sure it’s running, then try again." }),
    };
  }
  return { text: `Couldn’t load models from ${name}` };
}
