import { z } from "zod";

export const FeatureNameSchema = z.enum([
  "chat_files",
  "chat_times",
  "context_ring",
  "frame_profiler",
  "guides",
  "other_computers",
]);
export type FeatureName = z.output<typeof FeatureNameSchema>;

export const FeaturesSchema = z.record(FeatureNameSchema, z.boolean());

export type Features = z.output<typeof FeaturesSchema>;

/**
 * Flags this build no longer has that an earlier build still reads: kept in
 * a workspace's preferences as they were stored, so a person who goes back
 * to that build finds them as they left them.
 */
export const RETIRED_FEATURE_NAMES = [
  "scheduled_chats",
  "workspace_process",
] as const;
export type RetiredFeatureName = (typeof RETIRED_FEATURE_NAMES)[number];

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
  chat_files: {
    description:
      "Show the files, links, websites and apps of each chat in a card beside it.",
    labs: {
      description:
        "Show the files, links, websites and apps of each chat in a card beside it.",
      title: "Chat files",
    },
    title: "Chat Files",
  },
  chat_times: {
    description:
      "Show how long each chat has been working, waiting, stopped or done under its icon in the sidebar.",
    labs: {
      description:
        "Show how long each chat in the sidebar has been working or waiting for you.",
      title: "Chat times",
    },
    title: "Chat Times",
  },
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
};

/** The flags on Settings › Labs, in the order it lists them. */
export const LABS_FEATURES: FeatureName[] = FeatureNameSchema.options.filter(
  (name) => FEATURE_METADATA[name].labs !== undefined,
);
