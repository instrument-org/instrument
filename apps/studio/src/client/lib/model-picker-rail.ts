import { describeWhen } from "@/client/lib/billing";
import { type AccountUsage } from "@/client/lib/claude-usage";
import { type Connection, connectionsOf } from "@/client/lib/model-picker-rows";
import { type ListFailure } from "@/client/lib/list-failure-words";
import { type ModelNotice, signedOutNotice } from "@/client/lib/model-status";
import { type RPCOutput } from "@/client/rpc/client";
import { SIGN_IN_ACCOUNT_NAMES, type SignedOutAccount } from "@/shared/notices";
import { OUR_MODELS } from "@instrument-org/shared";

/** A connection as the rail shows it, with what stands in for its models while it lists none. */
export type RailEntry = Connection & {
  /** Its provider's page for what its key has left. */
  billingURL?: string;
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
    billingURL: connection.billingURL,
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

/**
 * The Claude windows the picker shows, by the label `fetch-usage.ts` gives
 * them, under the names Claude's own usage page uses. A per-model weekly
 * limit stays in Settings.
 */
export const CLAUDE_LIMITS = [
  { label: "5-hour", name: "This session" },
  { label: "Weekly", name: "This week" },
];

/**
 * An account's plan and usage, under its name in the menu of a plan's
 * accounts: its session's, or its week's where the plan has no session limit,
 * and with a limit reached, when the account can be used again. A window that
 * started over since it was read says nothing.
 */
export function accountLine({
  now,
  plan,
  usage,
}: {
  now: Date;
  plan?: string;
  /** As last read, for a plan that reports it. */
  usage?: Pick<AccountUsage, "windows">;
}): string {
  const limits = CLAUDE_LIMITS.flatMap(({ label, name }) => {
    const window = usage?.windows.find((entry) => entry.label === label);
    const resetsAt = window?.resetsAt ? new Date(window.resetsAt) : undefined;
    return window && (!resetsAt || resetsAt > now)
      ? [{ name, resetsAt, used: Math.round(window.used) }]
      : [];
  });
  const [first] = limits;
  const reached = limits.filter(({ used }) => used >= 100);
  const resetsAt = reached
    .flatMap((limit) => limit.resetsAt ?? [])
    .toSorted((a, b) => b.getTime() - a.getTime())[0];
  const used =
    reached.length > 0
      ? ["Limit reached", resetsAt && `resets ${describeWhen(resetsAt, now)}`]
          .filter(Boolean)
          .join(", ")
      : first && `${String(first.used)}% used ${first.name.toLowerCase()}`;
  return [plan, used].filter(Boolean).join(" · ");
}
