import { z } from "zod";

/**
 * Where a plan's sign-in page opens: a tab of the window that asked, the
 * person's own browser, or no page at all, its link copied for them to open
 * in whichever browser or profile they sign in with.
 */
export const PlanSignInOpensInSchema = z
  .enum(["app", "external", "link"])
  .default("external");

export type PlanSignInOpensIn = z.output<typeof PlanSignInOpensInSchema>;
