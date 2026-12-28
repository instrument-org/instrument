/**
 * What the person pressed a Google sign-in for. `models` is Instrument's own
 * AI and `trial` its free trial, the two that go on to the website's plans for
 * an account with none (`isForModels`); the rest come with a free account, so
 * the app's own page ends them.
 */
export const SIGN_IN_PURPOSES = [
  "account",
  "dictation",
  "images",
  "models",
  "search",
  "trial",
] as const;

export type SignInPurpose = (typeof SIGN_IN_PURPOSES)[number];

/** Whether a sign-in was for Instrument's own AI, on a plan or the trial. */
export function isForModels(purpose: SignInPurpose) {
  return purpose === "models" || purpose === "trial";
}

/** What the website gives an account: a paid plan, or the free trial. */
export type PlanOrTrial = "plan" | "trial";

/** Where a window waits on the browser: the app-wide dialog, or setup's own page. */
export type WebsiteWaitPlace = "dialog" | "setup";

/**
 * A trip to the browser a window is waiting on: Google's sign-in, then the
 * website's plans, then how it ended. `id` is the trip's, the same through
 * every stage.
 */
export type WebsiteWait = { id: number } & (
  | { purpose: SignInPurpose; stage: "google" }
  | { stage: "plans"; wants: PlanOrTrial }
  | { got: PlanOrTrial; stage: "landed" }
  /** Back from the website, or half an hour later, with no plan or trial. */
  | { stage: "no-plan" }
);

/** What one window is told of the trips to the browser. */
export interface WebsiteWaitState {
  /** A plan or trial that landed after its wait was closed, for one toast. */
  late: null | { got: PlanOrTrial; id: number };
  wait: null | WebsiteWait;
}

/**
 * How a wait on the website's plans ended: a plan or trial landed, the
 * person closed it, or they came back with neither.
 */
export type WebsiteWaitOutcome = "closed" | "landed" | "no-plan";
