import { z } from "zod";

export const FeatureNameSchema = z.enum([
  "computer_use",
  "context_ring",
  "guides",
]);
export type FeatureName = z.output<typeof FeatureNameSchema>;

export const FeaturesSchema = z.record(FeatureNameSchema, z.boolean());

export type Features = z.output<typeof FeaturesSchema>;

export const FEATURE_METADATA: Record<
  FeatureName,
  { description: string; title: string }
> = {
  computer_use: {
    description:
      "Let the agent work in your other apps, each with your yes. Set it up under Computer Use in Settings.",
    title: "Computer Use",
  },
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
};
