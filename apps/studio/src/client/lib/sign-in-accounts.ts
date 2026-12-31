import { type SignInAccountType } from "@/shared/notices";
import { readModelURI } from "@instrument-org/ai-gateway/client";

/** A ChatGPT, Claude or Grok account this computer has, signed in or not, by its connection's id. */
export interface SignInAccount {
  /** Its own address, whatever the person calls it. */
  address?: string;
  id: string;
  label: string;
  /** What the person calls it, where they named it. */
  name?: string;
  type: SignInAccountType;
}

/** An account's label where this computer has another of the same subscription to tell it from. */
export function accountLabel(
  accounts: readonly SignInAccount[],
  id: string | undefined,
): string | undefined {
  const account = accounts.find((each) => each.id === id);
  return account &&
    accounts.some((each) => each.type === account.type && each.id !== id)
    ? account.label
    : undefined;
}

/** The label of the account a model runs on, as `accountLabel` gives it. */
export function accountLabelOf(
  accounts: readonly SignInAccount[],
  uri: string | undefined,
): string | undefined {
  return accountLabel(accounts, uri && readModelURI(uri)?.providerConfigId);
}

/** A line that names one of several accounts, and what else it says: "sam@example.com · Resets at 3:40 PM". */
export function accountLine(account: string, detail?: string) {
  return detail ? `${account} · ${detail}` : account;
}
