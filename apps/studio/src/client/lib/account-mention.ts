import { type AppMention } from "@/client/lib/app-mention";

/** One account of a service, as its page's ask box offers it: the app's slug and the words its row is titled with. */
export interface ServiceAccount {
  label: string;
  slug: string;
}

/** What a service's chip lets a chat use: every account, or the one app named by its slug. */
export type AccountPick = { kind: "all" } | { kind: "one"; slug: string };

/** The words a chip for every account ends with: "Both accounts" for two, "All accounts" for more. */
export function allAccountsWords(count: number): string {
  return count === 2 ? "Both accounts" : "All accounts";
}

/**
 * The mention a service's chip writes: one account's app by its slug, or
 * every account, which names the first account's app and says so in its
 * words, `[Gmail · Both accounts](instrument://app/gmail)`, as the model
 * reads it.
 */
export function accountMention({
  accounts,
  name,
  pick,
}: {
  accounts: readonly ServiceAccount[];
  name: string;
  pick: AccountPick;
}): AppMention {
  if (pick.kind === "one") {
    const label = accounts.find((account) => account.slug === pick.slug)?.label;
    return {
      name: label === undefined ? name : `${name} · ${label}`,
      slug: pick.slug,
    };
  }
  return {
    name: `${name} · ${allAccountsWords(accounts.length)}`,
    slug: accounts[0]?.slug ?? "",
  };
}

/**
 * What a mention in the box picks of a service's accounts: every one, when
 * its words say so, else the account its slug names; nothing for an app
 * that is none of the service's.
 */
export function accountPickOf(
  mention: AppMention,
  { accounts, name }: { accounts: readonly ServiceAccount[]; name: string },
): AccountPick | undefined {
  if (!accounts.some((account) => account.slug === mention.slug)) {
    return undefined;
  }
  const words = mention.name.startsWith(`${name} · `)
    ? mention.name.slice(name.length + 3)
    : undefined;
  return words === allAccountsWords(2) || words === allAccountsWords(3)
    ? { kind: "all" }
    : { kind: "one", slug: mention.slug };
}
