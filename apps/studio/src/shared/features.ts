import { z } from "zod";

export const FeatureNameSchema = z.enum(["context_ring", "guides"]);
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
      "Let local pages that declare themselves a guide start chats beside themselves, once allowed.",
    title: "Guides",
  },
};
