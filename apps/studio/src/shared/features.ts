import { z } from "zod";

export const FeatureNameSchema = z.enum(["context_ring", "scheduled_chats"]);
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
  scheduled_chats: {
    description:
      "Let a chat's agent put the chat on a schedule, and run scheduled chats on this computer.",
    title: "Scheduled Chats",
  },
};
