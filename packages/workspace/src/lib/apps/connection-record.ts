import { z } from "zod";

import { SignInCookieSiteSchema } from "../../schemas/session/message-data-part";
import { AppConnectionStatusSchema } from "./connection-status";

/**
 * How a sign-in that started ended without connecting: the service refused
 * the account (a vendor policy, an admin's consent, a client it will not
 * take), or nobody came back before it lapsed, which leaves the app needing
 * its sign-in rather than failed. `canceled` is only in a record an earlier
 * build wrote: a sign-in the user stops now leaves no trace. A user who turned
 * the sign-in down is `declined`, not this.
 */
const SignInEndSchema = z.enum(["canceled", "expired", "refused"]);

export type SignInEnd = z.output<typeof SignInEndSchema>;

/** Where a sign-in's page was opened: the window's own browser, or the user's. */
const SignInOpensInSchema = z.enum(["app", "external"]);

export type SignInOpensIn = z.output<typeof SignInOpensInSchema>;

/**
 * What was last seen of the app's site in this computer's browser: signed in
 * or signed out, when, and whether the person said so (Connect on its page,
 * Done on its sign-in bar) or a chat opened the site and saw it. Nothing in
 * the app sees a session, so this is the last word anyone gave, not a check.
 */
const SiteSeenSchema = z.object({
  at: z.number(),
  by: z.enum(["chat", "person"]),
  state: z.enum(["signed-in", "signed-out"]),
});

export type SiteSeen = z.output<typeof SiteSeenSchema>;

export const AppConnectionSchema = z.object({
  /**
   * Whom this computer's sign-in or key belongs to: named by the service, a
   * chat or the user, and dropped by the next sign-in or key, which may be
   * another account's (`accountHere`).
   */
  account: z.string().optional(),
  /**
   * The manifest the user allowed to run on this machine, for a local app.
   * Approval is of a package and its arguments, so a manifest edited after it
   * was given is not what was agreed to, and the app asks again.
   */
  approvedManifestHash: z.string().optional(),
  connectedAt: z.number().optional(),
  /**
   * Further addresses of the service the user turned down sending the app's
   * key to, so the agent does not ask for them again on its own.
   */
  declinedHosts: z.array(z.string()).optional(),
  /** For a failed sign-in, how it ended, when that was more than an error. */
  ended: SignInEndSchema.optional(),
  /** Why the last test failed, for the card and the page. */
  error: z.string().optional(),
  /**
   * For a web app, that the person signed in on its site where its card
   * asked for a key (`siteInsteadOfKey`).
   */
  insteadOfKey: z.literal(true).optional(),
  /** Whether the last test failed because the service refused the stored key. */
  keyRefused: z.boolean().optional(),
  /**
   * Where the app's own sign-in last went through. Absent for one that went
   * through before this was recorded.
   */
  signedInFrom: SignInOpensInSchema.optional(),
  /**
   * For the last sign-in made in the window's browser, the other sites whose
   * pages it loaded that set or changed cookies there while it was under
   * way, each with how many: the sites alone, never a cookie.
   */
  signInCookieSites: z.array(SignInCookieSiteSchema).optional(),
  /**
   * The manifest that passed. A manifest edited since is not the one that was
   * tested, and a call refuses until it is tested again: this is what keeps
   * enablement out of the agent's hands while the manifest stays in them.
   */
  manifestHash: z.string().optional(),
  /**
   * For a web app, that the agent saw its site load signed in on this
   * computer and recorded it, where the user never pressed Done on a card.
   */
  seenSignedIn: z.literal(true).optional(),
  site: SiteSeenSchema.optional(),
  status: AppConnectionStatusSchema,
  /**
   * The steps with no check that the person said they took, each by its
   * text, so a step the directory rewords is asked again.
   */
  stepsTaken: z.array(z.string()).optional(),
  toolCount: z.number().optional(),
  updatedAt: z.number(),
});

export type AppConnection = z.output<typeof AppConnectionSchema>;

/** This computer's record of every connection, keyed by slug, outside every mount. */
export interface AppConnectionStore {
  /**
   * Keeps what `change` makes of an app's record as it stands, read and
   * written as one step, and answers it; undefined leaves the record as it
   * is. Every change goes through it, so none is made on a record another
   * change has replaced since.
   */
  change: <T extends AppConnection | undefined>(
    slug: string,
    change: (current: AppConnection | undefined) => T,
  ) => Promise<T>;
  get: (slug: string) => Promise<AppConnection | undefined>;
  list: () => Promise<Record<string, AppConnection>>;
  remove: (slug: string) => Promise<void>;
}
