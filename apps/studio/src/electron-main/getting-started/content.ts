/**
 * Every word of the Getting started project: its name and mark, the
 * `AGENTS.md` it is made with, and its tab groups, each with the request
 * waiting in its draft. Rewrite freely; the logic reads only these.
 *
 * Groups are made in this order, top to bottom in the project's well. A
 * group with `when: "toSetUp"` is made only while this computer's To set up
 * list has something on it. Of the groups with `services`, only the first
 * whose services meet a pick or a connected app is made (directory slugs,
 * as in `packages/directory/services/`); none, and none of them is. A group
 * with a `demo` puts that demo's files in the project's folder
 * (`demos.ts`), and `AGENTS.md` points its chats at the demo's steps.
 */

import { PROJECT_COLOR_HEXES } from "@instrument-org/shared/project-marks";

import { GETTING_STARTED_DEMOS, type GettingStartedDemo } from "./demos";

export interface GettingStartedGroup {
  /** The demo its chat works through, placed in the project's folder. */
  demo?: GettingStartedDemo;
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
      words:
        "Set up my apps, then show me one thing you can do with each that I’d never think to ask.",
    },
    {
      demo: "instrument-tour",
      name: "A tour of Instrument",
      words: "Show me around Instrument.",
    },
    {
      name: "What needs a reply today",
      services: ["gmail", "slack"],
      words:
        "Who am I keeping waiting? Find the messages I owe a reply and draft a one-line answer to each, oldest first.",
    },
    {
      name: "Plan my week",
      services: ["google-calendar", "apple-calendar", "fantastical"],
      words:
        "Find the most crowded day on my calendar this week and tell me what I could move to make it lighter.",
    },
    {
      name: "What’s assigned to me",
      services: ["linear"],
      words:
        "What’s assigned to me in Linear, and which one should I do first?",
    },
    {
      name: "Find my to-dos in my notes",
      services: ["apple-notes", "notion"],
      words:
        "Dig up the to-dos I wrote in my notes and never finished, stalest first.",
    },
    {
      demo: "browser-gym",
      name: "Watch me use a browser",
      words: "Take the Browser Gym for a spin while I watch.",
    },
    {
      demo: "several-at-once",
      name: "Three dogs, side by side",
      words:
        "I’m not getting a dog. But if I were, which three breeds would be happiest in a small apartment? Look into all three at once and lay them out side by side.",
    },
    {
      demo: "shoebox",
      name: "The shoebox",
      words:
        "My Shoebox folder is a month of receipts I swore I’d deal with. Sort it out and show me where the money went. Be gentle.",
    },
    {
      name: "Make a page",
      words:
        "Make me a page for a perfect weekend somewhere I’ve never been, with photos, a map and a plan for each day.",
    },
    {
      name: "Tidy my Downloads",
      words:
        "Tidy my Downloads folder, and tell me about the oldest thing in there I forgot about.",
    },
    {
      demo: "set-me-up",
      name: "Set me up",
      words:
        "Interview me and set Instrument up for my actual life. Keep it quick, I have things to do.",
    },
  ],
  /** A Phosphor icon from the projects' set (`project-marks.ts`). */
  icon: "compass",
  /**
   * Written as the project's `AGENTS.md`, from the groups made: each one's
   * name, and for a demo the path of its steps under `$INSTRUMENT_PROJECT`,
   * which the chat's shell sets to the project's folder on every computer.
   */
  instructions: (groups: readonly GettingStartedGroup[]) =>
    `This project is for trying Instrument. \`$INSTRUMENT_PROJECT\` is this project's folder.

Pages made here use images, color and a real layout, never a plain text page.

Some tab groups here are demos with their own steps. When a chat asks for one, or works on its files, your first call is \`cat\` on its steps in bash, before you say anything; then follow them:
${groups.flatMap(({ demo, name }) => (demo === undefined ? [] : [`- “${name}”: \`"$INSTRUMENT_PROJECT/${GETTING_STARTED_DEMOS[demo].steps}"\``])).join("\n")}

When a chat here finishes, suggest one of the other tab groups in this project by name: ${groups.map(({ name }) => `"${name}"`).join(", ")}.
`,
  name: "Getting started",
} as const satisfies {
  color: string;
  groups: readonly GettingStartedGroup[];
  icon: string;
  instructions: (groups: readonly GettingStartedGroup[]) => string;
  name: string;
};
