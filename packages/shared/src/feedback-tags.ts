import { z } from "zod";

/**
 * What a person says their feedback is about, one pick in the Send feedback
 * dialog. The reports service lists the same tags.
 */
export const FeedbackTagSchema = z.enum([
  "good",
  "okay",
  "bad",
  "bug",
  "slow",
  "idea",
  "polish",
  "other",
]);

export type FeedbackTag = z.output<typeof FeedbackTagSchema>;
