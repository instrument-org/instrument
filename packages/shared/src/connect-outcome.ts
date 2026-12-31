/**
 * An invite the Instrument sign-in claimed for the account, as the platform
 * API names it: who sent it, what it gave, and when it ends (epoch ms).
 * `name` is the person's own, from the account that signed in.
 */
export interface ClaimedInvite {
  endsAt: number;
  from?: string;
  name?: string;
  shownAs?: { months: number; plan: string };
}

/** The providers setup and the Add a provider sheet offer by signing in. */
export type ConnectProvider = "chatgpt" | "claude" | "grok" | "instrument";

/** The providers whose plan the app checks itself; Instrument's comes from billing. */
export type CheckedProvider = Exclude<ConnectProvider, "instrument">;

/**
 * A sign-in the browser finished as an account it was not for, so no account
 * here changed.
 */
export type WrongAccount =
  /** Adding an account came back as one signed in here, at address `account`. */
  | { account: string; kind: "already-added" }
  /** Signing in to `asked` again came back as `signedIn`. */
  | { asked: string; kind: "different-account"; signedIn: string };

/**
 * How connecting a provider ended, sign-in and account check together, in
 * the one vocabulary every surface draws from: setup, the Add a provider
 * sheet, Settings and the notes above the reply box. Network trouble is not
 * an answer of its own; the window's network pill says it.
 */
export type ConnectOutcome =
  | WrongAccount
  /**
   * Given up in the app, or replaced by a newer attempt. `signedIn`: the
   * Instrument sign-in itself went through, and no plan came of the website.
   */
  | { kind: "canceled"; signedIn?: boolean }
  /** The person said no on the service's own page. */
  | { kind: "declined" }
  /** Anything the flow can't name, with the cause for developer mode. */
  | { kind: "failed"; message: string }
  /**
   * Signed in, and the plan can't be used here: a free plan, one that ended,
   * or a work account that turns off other apps (ChatGPT reports these the
   * same way), or a Grok account without a paid plan.
   */
  | { kind: "no-plan"; plan?: string }
  /** Signed in, and the plan hit its limit; usage comes back at `resetsAt`. */
  | { kind: "out-of-usage"; resetsAt?: string }
  /**
   * Ready to run on. `account`: which account it is and what it is called,
   * when the person has several of the subscription; its `name` is the
   * person's own for it, where they gave one. `invite`: the
   * Instrument sign-in claimed one, which setup greets the person with.
   */
  | {
      account?: { id: string; label: string; name?: string };
      invite?: ClaimedInvite;
      kind: "ready";
      plan?: string;
    }
  /** The service's sign-in is gone or was never finished. */
  | { kind: "signed-out" }
  /** Instrument wouldn't create an account for that address. */
  | { kind: "sign-up-refused" }
  /** The account check didn't answer before its deadline. */
  | { kind: "timed-out" };
