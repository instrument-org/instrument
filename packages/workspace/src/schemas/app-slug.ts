import { z } from "zod";

// An app's `id` is its identity everywhere (the `app` command, the connection
// record, the credential store, the UI), so keep it to a safe, predictable
// set.
export const AppSlugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(
    // The end names one of an app's further ways (`lib/apps/app-ways.ts`).
    /^[a-z0-9][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)?$/,
    "Slug must be lowercase letters, digits, and hyphens",
  )
  .brand("AppSlug");

export type AppSlug = z.output<typeof AppSlugSchema>;
