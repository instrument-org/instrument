/**
 * Every word of the Getting started project: its name and mark, the
 * `AGENTS.md` it is made with, and its tab groups, each with the request
 * waiting in its draft. Rewrite freely; the logic reads only these.
 *
 * Groups are made in this order, top to bottom in the project's well. A
 * group with `when: "toSetUp"` is made only while this computer's To set up
 * list has something on it. Of the groups with `services`, only the first
 * whose services meet a pick or a connected app is made (directory slugs,
 * as in `packages/directory/services/`); none, and none of them is. At most
 * four groups are made.
 */

import { PROJECT_COLOR_HEXES } from "@instrument-org/shared/project-marks";

export interface GettingStartedGroup {
  /** The tab group's name in the sidebar. */
  name: string;
  /** Made only when one of these services was picked or is connected; the first such group wins. */
  services?: readonly string[];
  /** Made only while the To set up list has something on it. */
  when?: "toSetUp";
  /** The request waiting in the group's draft, unsent. */
  words: string;
}

export const GETTING_STARTED = {
  /** A color from the projects palette (`project-marks.ts`). */
  color: PROJECT_COLOR_HEXES["deep-teal"],
  groups: [
    {
      name: "Set up my apps",
      when: "toSetUp",
      words: "Set up my apps and show me what you can do.",
    },
    {
      name: "Make a page",
      words:
        "Make me a page that shows what you could do for me with the apps I use.",
    },
    {
      name: "What needs a reply today",
      services: ["gmail", "slack"],
      words: "What needs a reply from me today?",
    },
    {
      name: "Plan my week",
      services: ["google-calendar", "apple-calendar", "fantastical"],
      words: "Plan my week from my calendar.",
    },
    {
      name: "What’s assigned to me",
      services: ["linear"],
      words: "What’s assigned to me in Linear?",
    },
    {
      name: "Find my to-dos in my notes",
      services: ["apple-notes", "notion"],
      words: "Find the to-dos in my notes and list them for me.",
    },
    {
      name: "Tidy my Downloads",
      words: "Tidy my Downloads folder.",
    },
  ],
  /** A Phosphor icon from the projects' set (`project-marks.ts`). */
  icon: "compass",
  /**
   * Written as the project's `AGENTS.md`, from the names of the groups
   * made; the agent reads it in every chat filed here.
   */
  instructions: (groups: readonly string[]) =>
    `This project is for trying Instrument.

When a chat here finishes, suggest one of the other tab groups in this project by name: ${groups.map((name) => `"${name}"`).join(", ")}.
`,
  name: "Getting started",
} as const satisfies {
  color: string;
  groups: readonly GettingStartedGroup[];
  icon: string;
  instructions: (groups: readonly string[]) => string;
  name: string;
};
