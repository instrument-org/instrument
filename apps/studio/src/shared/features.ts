import { z } from "zod";

export const FeatureNameSchema = z.enum([
  "context_ring",
  "frame_profiler",
  "guides",
  "other_computers",
  "phone_notices",
  "run_cards",
  "workspace_process",
  "scheduled_chats",
]);
export type FeatureName = z.output<typeof FeatureNameSchema>;

export const FeaturesSchema = z.record(FeatureNameSchema, z.boolean());

export type Features = z.output<typeof FeaturesSchema>;

/**
 * Each flag's name and line on Developer. A flag with `labs` is also on
 * Settings › Labs, where anyone can turn it on, under those words; one
 * without is reached only in developer mode.
 */
export const FEATURE_METADATA: Record<
  FeatureName,
  {
    description: string;
    labs?: { description: string; title: string };
    title: string;
  }
> = {
  context_ring: {
    description:
      "Show a context window usage ring in the prompt input for the active session.",
    labs: {
      description:
        "A ring in the message box shows how much context a chat has used.",
      title: "Context ring",
    },
    title: "Context Ring",
  },
  frame_profiler: {
    description:
      "Sample the window's JavaScript so each slow frames line in the log names the components and hooks behind it. Uses a little more CPU while on.",
    title: "Frame Profiler",
  },
  guides: {
    description:
      "Let local pages that declare themselves a guide write each step's request into a chat's box.",
    labs: {
      description: "Guide pages can type each step into the message box.",
      title: "Guides",
    },
    title: "Guides",
  },
  other_computers: {
    description: "Let chats start tasks on your other computers.",
    title: "Other Computers",
  },
  run_cards: {
    description:
      "Let chats put up a card that runs a command they prepared when you press Run.",
    title: "Run Cards",
  },
  phone_notices: {
    description:
      "Send a notification to your iPhone when a chat finishes or needs you and you’re away from this computer. Sent only from a Mac.",
    title: "iPhone Notifications",
  },
  workspace_process: {
    description:
      "Start a background process for the workspace at launch. It does no work yet. Takes effect after a restart.",
    title: "Workspace Process",
  },
  scheduled_chats: {
    description:
      "Let a chat's agent put the chat on a schedule, and run scheduled chats on this computer.",
    title: "Scheduled Chats",
  },
};

/** The flags on Settings › Labs, in the order it lists them. */
export const LABS_FEATURES: FeatureName[] = FeatureNameSchema.options.filter(
  (name) => FEATURE_METADATA[name].labs !== undefined,
);
