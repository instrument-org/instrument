import { z } from "zod";

export const FeatureNameSchema = z.enum(["context_ring", "spare_page_guest"]);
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
  spare_page_guest: {
    description:
      "Keep one page started ahead in each window, for the next new tab to use.",
    title: "Spare Page for New Tabs",
  },
};
