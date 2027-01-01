import { type PlanProvider } from "@/client/hooks/use-connected-plans";
import { type ConnectProvider } from "@instrument-org/shared";
import { type AIProviderConfigId } from "@instrument-org/shared";

/** What setup connected: a sign-in, or a key by its config. */
export type LastConnection =
  | { kind: "key"; providerConfigId: AIProviderConfigId }
  | {
      /** The account signed in to, where the plan has others. */
      accountId?: string;
      kind: "sign-in";
      provider: ConnectProvider;
    };

/**
 * The last connection this window.s setup made, so the model step lists
 * that connection's models. Kept in memory only: a relaunch mid-setup
 * forgets it, and the model step then lists every connection's.
 */
let connected: LastConnection | undefined;

export function noteConnection(connection: LastConnection): void {
  connected = connection;
}

export function lastConnection(): LastConnection | undefined {
  return connected;
}

/** The subscription a connection signed in to, when it is one (not a key, not the app's own). */
export function planOf(
  connection: LastConnection | undefined,
): PlanProvider | undefined {
  return connection?.kind === "sign-in" && connection.provider !== "instrument"
    ? connection.provider
    : undefined;
}
