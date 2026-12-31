import { type SignInAccountType } from "@/shared/notices";

/** A ChatGPT, Claude or Grok account this computer has, signed in or not, by its connection's id. */
export interface SignInAccount {
  id: string;
  label: string;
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

/** A line that names one of several accounts, and what else it says: "sam@example.com · Resets at 3:40 PM". */
export function accountLine(account: string, detail?: string) {
  return detail ? `${account} · ${detail}` : account;
}
