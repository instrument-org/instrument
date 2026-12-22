/**
 * Every word of the Getting started project: its name and mark, the
 * `AGENTS.md` it is made with, and its tab groups, each with the request
 * waiting in its draft. Rewrite freely; the logic reads only these.
 *
 * Groups are made in this order, top to bottom in the project's well. A
 * group with `when: "toSetUp"` is made only while this computer's To set up
 * list has something on it, and one with `when: "scheduledChats"` only while
 * the Scheduled Chats feature is on. A group with a `demo` puts that demo's files in the project's folder
 * (`demos.ts`), and `AGENTS.md` points its chats at the demo's steps.
 */

import { PROJECT_COLOR_HEXES } from "@instrument-org/shared/project-marks";

import { GETTING_STARTED_DEMOS, type GettingStartedDemo } from "./demos";

export interface GettingStartedGroup {
  /** The demo its chat works through, placed in the project's folder. */
  demo?: GettingStartedDemo;
  /** The tab group's name in the sidebar. */
  name: string;
  /** Made only while the To set up list has something on it, or while scheduled chats are on. */
  when?: "scheduledChats" | "toSetUp";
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
      // copy: neil
      words:
        "Set up my apps, then show me one thing you can do with each that I’d never think to ask.",
    },
    {
      demo: "practice-page",
      name: "Watch a browser demo",
      words:
        "Show me what you can do in a browser, using the practice page that came with Instrument.",
    },
    {
      name: "Plan a weekend away",
      words:
        "Plan me a weekend away somewhere within a few hours of here, with photos, a map and what to do each day.",
    },
    {
      name: "Tidy my Downloads",
      words:
        "Tidy my Downloads folder, and tell me about the oldest thing in there I forgot about.",
    },
    {
      name: "Watch a web page",
      when: "scheduledChats",
      words:
        "Every morning at 9 AM, check [a web page] and tell me only when [something I care about] changes on it.",
    },
  ],
  /** A Phosphor icon from the projects' set (`project-marks.ts`). */
  icon: "leaf",
  /**
   * Written as the project's `AGENTS.md`, from the groups made: for each
   * demo, its group's name and the path of its steps under `$INSTRUMENT_PROJECT`,
   * which the chat's shell sets to the project's folder on every computer.
   */
  instructions: (groups: readonly GettingStartedGroup[]) =>
    `This project is for trying Instrument. \`$INSTRUMENT_PROJECT\` is this project's folder.

A request sent with a [bracketed] placeholder still in it: ask what goes there before you start or schedule anything.

Some tab groups here are demos with their own steps. When a chat asks for one, or works on its files, your first call is \`cat\` on its steps in bash, before you say anything; then follow them:
${groups.flatMap(({ demo, name }) => (demo === undefined ? [] : [`- “${name}”: \`"$INSTRUMENT_PROJECT/${GETTING_STARTED_DEMOS[demo].steps}"\``])).join("\n")}
`,
  name: "Getting started",
} as const satisfies {
  color: string;
  groups: readonly GettingStartedGroup[];
  icon: string;
  instructions: (groups: readonly GettingStartedGroup[]) => string;
  name: string;
};
