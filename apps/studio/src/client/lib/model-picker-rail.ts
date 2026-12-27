import { type Connection, connectionsOf } from "@/client/lib/model-picker-rows";
import { type ListFailure } from "@/client/lib/list-failure-words";
import { type ModelNotice, signedOutNotice } from "@/client/lib/model-status";
import { type RPCOutput } from "@/client/rpc/client";
import { SIGN_IN_ACCOUNT_NAMES, type SignedOutAccount } from "@/shared/notices";
import { OUR_MODELS } from "@instrument-org/shared";

/** A connection as the rail shows it, with what stands in for its models while it lists none. */
export type RailEntry = Connection & {
  /** Why its list failed. */
  failed?: ListFailure;
  /** Its provider is being asked, again where its list last failed. */
  isLoading?: boolean;
  /** It is a server on the person's computer or network. */
  isLocal?: boolean;
  /** An account or connection to bring back, and what is said of it. */
  missing?: ModelNotice;
};

type Listed = Partial<
  Pick<
    RPCOutput["workspace"]["models"]["list"],
    "connections" | "errors" | "models"
  >
>;

/**
 * The rail's connections, Instrument first: every one this computer has,
 * whether or not it lists any models, then the accounts signed out without
 * the person asking, then the chosen model's own while it is not connected.
 * Another computer's models come with no `connections`, and are listed under
 * the ones they name.
 */
export function railEntries({
  connections = [],
  errors = [],
  models = [],
  notice,
  signedOut = [],
}: Listed & {
  /** What the composer says of the chosen model, whose connection may be gone. */
  notice?: ModelNotice | null;
  signedOut?: readonly SignedOutAccount[];
}): RailEntry[] {
  const listing = connectionsOf(models);
  const entries: RailEntry[] = connections.map((connection) => ({
    failed: errors.find((error) => error.config.id === connection.id),
    id: connection.id,
    isLoading: connection.isLoading,
    isLocal: connection.isLocal,
    isOurs: connection.type === OUR_MODELS.providerType,
    name: connection.name,
    provider: connection.type,
  }));
  const has = (id: string) => entries.some((entry) => entry.id === id);
  entries.push(
    ...listing.filter(({ id }) => !has(id)),
    ...errors
      .filter(({ config }) => !has(config.id))
      .map((failed) => ({
        failed,
        id: failed.config.id,
        isOurs: failed.config.type === OUR_MODELS.providerType,
        name: failed.config.displayName ?? failed.config.type,
        provider: failed.config.type,
      })),
  );

  const lists = new Set(listing.map(({ id }) => id));
  const missing: RailEntry[] = signedOut.map((account) => ({
    id: account.id,
    isOurs: false,
    missing: signedOutNotice(account),
    name: account.label ?? SIGN_IN_ACCOUNT_NAMES[account.type],
    provider: account.type,
  }));
  if (notice?.connection) {
    const { connection } = notice;
    const at = missing.findIndex(({ id }) => id === connection.id);
    const name = missing[at]?.name ?? connection.name;
    missing.splice(at === -1 ? missing.length : at, at === -1 ? 0 : 1, {
      ...connection,
      isOurs: connection.provider === OUR_MODELS.providerType,
      missing: notice,
      name,
    });
  }
  for (const entry of missing) {
    const at = entries.findIndex(({ id }) => id === entry.id);
    if (at === -1) {
      entries.push(entry);
    } else if (!lists.has(entry.id)) {
      entries[at] = entry;
    }
  }
  return entries.toSorted((a, b) => Number(b.isOurs) - Number(a.isOurs));
}
