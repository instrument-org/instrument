import { z } from "zod";

/**
 * The key, in the `layout` kept file, of Getting started's tab groups
 * waiting for a window to list them: main keeps the ask here until a
 * window says it did (`window.gettingStartedListed`), so one made with no
 * window open, or just before a quit, is listed by the next window to open.
 */
export const GETTING_STARTED_GROUPS_KEY = "getting-started-groups.v1";

/** What a window is asked to list: one tab group per draft, in the project's well, top to bottom. */
export const GettingStartedGroupsSchema = z.object({
  groups: z.array(z.object({ draft: z.string(), name: z.string() })),
  /** Which ask this is, so the answer to an older one never clears a newer. */
  id: z.string(),
  project: z.string(),
  /**
   * Drafts Getting started made before, whose groups the window closes
   * first: what Make again replaces.
   */
  replacing: z.array(z.string()),
  /** Whether the window comes up on the first group: after setup, not for someone already using the app. */
  show: z.boolean(),
});

export type GettingStartedGroups = z.output<typeof GettingStartedGroupsSchema>;
