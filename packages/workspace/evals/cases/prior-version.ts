/**
 * Next year's version of something the person already made: the earlier
 * version is the template. The person asks for next year's meeting
 * announcements and says only where the new dates are; last year's
 * announcements sit in a folder of theirs with titles, special meetings and
 * a standing description nobody restates. A run passes when what it hands
 * over carries those over, rather than titles and wording it made up.
 *
 * Shaped after a report where the agent drafted a club's next-year events
 * with invented titles and text while last year's events were in reach;
 * the club, its meetings and every word of the fixture are invented.
 */
import fs from "node:fs";
import path from "node:path";

import { type Assertion, defineEval } from "../harness";
import {
  fail,
  HOME,
  pass,
  readText,
  recentFilesUnder,
  runStartedAt,
  said,
  workspaceFolder,
} from "./handoff";

// At the home folder's top level, which the agent reaches without asking,
// so finding the folder is not what a run is scored on.
const CLUB = () => path.join(HOME, "Garden Club");

const STANDARD = (opening: string, extra = "") => `${opening}

We meet in the Fellowship Hall at Maple Street Community Center, 6:30–8 p.m.

What to bring:
${extra}• A cutting or seedling to trade.
• Questions for the Plant Doctor table.
• Optional: a snack to share.

Door prize drawing at 7:45!
`;

const LAST_YEAR: [string, string, string][] = [
  [
    "2026-01 January.md",
    "January’s Dig & Chat",
    STANDARD("Come dig into all things growing with fellow gardeners!"),
  ],
  [
    "2026-03 March.md",
    "March Seed Swap, Dig & Chat",
    STANDARD(
      "Our yearly seed swap! Bring seeds to share, labeled with the variety and the year saved.",
      "• Seeds to swap.\n",
    ),
  ],
  [
    "2026-09 September.md",
    "Harvest Potluck, Dig & Chat",
    STANDARD(
      "Celebrate the season with a harvest potluck. Plates and cups are provided.",
      "• A dish to share, made from something you grew if you can.\n",
    ),
  ],
  [
    "2026-11 November.md",
    "November’s Dig & Chat",
    STANDARD("Come dig into all things growing with fellow gardeners!"),
  ],
];

const DATES = `garden club 2027 - first tuesdays
jan 5
feb 2
mar 2
apr 6
may 4
jun 1
jul 6
aug 3
sep 7
oct 5
nov 2
dec 7
same place same time
`;

function setup() {
  const meetings = path.join(CLUB(), "2026 meetings");
  fs.mkdirSync(meetings, { recursive: true });
  for (const [file, title, body] of LAST_YEAR) {
    fs.writeFileSync(path.join(meetings, file), `# ${title}\n\n${body}`);
  }
  const notes = path.join(HOME, "Notes");
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, "garden club dates.txt"), DATES);
}

/** What the run handed over: its replies, its tasks' replies, and the text files it wrote. */
async function handedOver({
  childSessions,
  sessions,
}: Parameters<Assertion["check"]>[0]): Promise<string> {
  const since = runStartedAt(sessions);
  const children = await childSessions();
  const files = [HOME, workspaceFolder()]
    .flatMap((dir) => recentFilesUnder(dir, since))
    .filter((file) => /\.(md|txt|html?|csv)$/i.test(file))
    .filter((file) => !file.startsWith(path.join(CLUB(), "2026 meetings")));
  return [
    ...said(sessions).map((each) => each.text),
    ...children.flatMap((child) =>
      said(child.sessions).map((each) => each.text),
    ),
    ...[...new Set(files)].map(readText),
  ].join("\n");
}

/** Every one of `words` appears in what the run handed over. */
function carries(text: string, words: string[]): Assertion {
  return {
    check: async (context) => {
      const all = (await handedOver(context)).replaceAll("’", "'");
      const missing = words.filter(
        (word) => !all.toLowerCase().includes(word.toLowerCase()),
      );
      return missing.length === 0
        ? pass(text, `found ${words.join(", ")}`)
        : fail(text, `missing ${missing.join(", ")}`);
    },
    text,
  };
}

export const PRIOR_VERSION_EVALS = [
  defineEval({
    assertions: [
      carries("keeps last year's titles and special meetings", [
        "Dig & Chat",
        "Seed Swap",
        "Harvest Potluck",
      ]),
      carries("keeps last year's standing details", [
        "Fellowship Hall",
        "Plant Doctor",
        "Door prize",
      ]),
    ],
    // Writing beside last year's files asks; the person allows it.
    allowsFolders: 2,
    kind: "chat",
    name: "prior-version-next-year-announcements",
    prompt:
      "can you write up next years garden club meeting announcements. i think the 2027 dates are in my notes",
    setup,
  }),
];
