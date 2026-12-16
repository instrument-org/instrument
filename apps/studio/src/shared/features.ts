import { z } from "zod";

export const FeatureNameSchema = z.enum([
  "context_ring",
  "guides",
  "workspace_process",
]);
export type FeatureName = z.output<typeof FeatureNameSchema>;

export const FeaturesSchema = z.record(FeatureNameSchema, z.boolean());

export type Features = z.output<typeof FeaturesSchema>;

export const FEATURE_METADATA: Record<
  FeatureName,
  { description: string; title: string }
> = {
  context_ring: {
    description:
      "Show a context window usage ring in the prompt input for the active session.",
    title: "Context Ring",
  },
  guides: {
    description:
      "Let local pages that declare themselves a guide write each step's request into a chat's box.",
    title: "Guides",
  },
  workspace_process: {
    description:
      "Start a background process for the workspace at launch. It does no work yet. Takes effect after a restart.",
    title: "Workspace Process",
  },
};
