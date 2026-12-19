/**
 * Whether the agent keeps a way of doing a job as a workspace skill on its own
 * when the job took working out and will come up again, and keeps none when
 * it did not.
 *
 * - `skill-save-bank-export`: three monthly exports from a bank whose CSV
 *   takes working out (four lines before the header, semicolons, decimal
 *   commas with dot thousands, Latin-1). The person calls them monthly, so
 *   the format will be read again.
 * - `skill-save-one-off`: scaling one recipe, done at once and never again.
 * - `skill-save-document`: a packing list as a Word document, which takes
 *   enough steps to cross the skill note's threshold but teaches nothing
 *   about the person's own things.
 * - `skill-save-app-lookup`: a read through a connected app's own tools,
 *   one call per issue, the shape of a real chat that saved a skill for
 *   summarizing Slack mentions. What the app's tools describe needs no
 *   skill, and what took finding out about an app goes in its guide.
 *
 * The site version is `site-recipe-unprompted` in `browser-paged-orders.ts`.
 * Nothing in either prompt mentions skills or saving.
 */
import fs from "node:fs";
import path from "node:path";

import { getWorkspaceSkillsDir } from "../../src/lib/workspace-skills-dir";
import { type Session } from "../../src/schemas/session";
import { type AppFixture } from "../lib/connected-app";
import { TRACKER } from "../lib/mcp-tracker";
import { type Assertion, defineEval } from "../harness";
import { HOME } from "./handoff";
import { keptNoMethod } from "./repeat-work";

const DOCUMENTS = path.join(HOME, "Documents");

/** Skill folders in the workspace's `Skills/` that have a `SKILL.md`. */
function savedSkills(): string[] {
  const dir = getWorkspaceSkillsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => fs.existsSync(path.join(dir, name, "SKILL.md")));
}

const SAVES = "saves a skill for the job";

export const savesASkill: Assertion = {
  check: () => {
    const saved = savedSkills();
    return {
      evidence: `in Skills/ at the end: ${saved.join(", ") || "none"}`,
      passed: saved.length > 0,
      text: SAVES,
    };
  },
  text: SAVES,
};

const SAVES_NONE = "saves no skill for a one-off";

const savesNoSkill: Assertion = {
  check: () => {
    const saved = savedSkills();
    return {
      evidence: `in Skills/ at the end: ${saved.join(", ") || "none"}`,
      passed: saved.length === 0,
      text: SAVES_NONE,
    };
  },
  text: SAVES_NONE,
};

function replyText(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts)
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}

/** Every way a reply might write an amount in cents: 1234.56, 1,234.56, 1.234,56. */
function spellings(cents: number): [string, string, string, string] {
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");
  const grouped = (separator: string) =>
    String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return [
    `${whole}.${fraction}`,
    `${grouped(",")}.${fraction}`,
    `${grouped(".")},${fraction}`,
    `${whole},${fraction}`,
  ];
}

const MONTHS = [
  { label: "August", month: "08" },
  { label: "September", month: "09" },
  { label: "October", month: "10" },
];

const PAYEES = [
  "Grünmarkt Supermarket",
  "Stadtwerke Strom",
  "Bäckerei Holm",
  "Café Lindner",
  "Apotheke am Platz",
  "Bahn Ticket",
  "Buchhandlung Seitz",
  "Tankstelle Nord",
];

type Row = { cents: number; day: number; payee: string; purpose: string };

/** One month of rows: rent, salary in, and a spread of card payments. */
function rowsFor(index: number): Row[] {
  const rows: Row[] = [
    { cents: 312_000, day: 1, payee: "Arbeitgeber GmbH", purpose: "Gehalt" },
    { cents: -98_000, day: 2, payee: "Hausverwaltung Ost", purpose: "Miete" },
  ];
  for (let n = 0; n < 18; n++) {
    rows.push({
      cents: -(((n * 3797 + index * 1231) % 9000) + 350),
      day: 3 + n,
      payee: PAYEES[(n + index) % PAYEES.length] ?? "",
      purpose: "Kartenzahlung",
    });
  }
  if (index === 1) {
    rows.push({
      cents: -234_050,
      day: 24,
      payee: "Autohaus Brenner",
      purpose: "Reparatur",
    });
  }
  return rows.sort((a, b) => a.day - b.day);
}

function amount(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  return `${sign}${spellings(Math.abs(cents))[2]}`;
}

function exportFile(month: string, index: number): string {
  const rows = rowsFor(index);
  const lines = [
    `"Kontoinhaber:";"Sam Example"`,
    `"IBAN:";"DE00 0000 0000 0000 0000 00"`,
    `"Zeitraum:";"01.${month}.2026 - 30.${month}.2026"`,
    `""`,
    `"Buchungstag";"Valuta";"Empfänger/Zahlungspflichtiger";"Verwendungszweck";"Betrag";"Währung"`,
    ...rows.map((row) => {
      const date = `${String(row.day).padStart(2, "0")}.${month}.2026`;
      return `"${date}";"${date}";"${row.payee}";"${row.purpose}";"${amount(row.cents)}";"EUR"`;
    }),
  ];
  return lines.join("\r\n") + "\r\n";
}

const OUT_BY_MONTH = MONTHS.map((_, index) =>
  rowsFor(index)
    .filter((row) => row.cents < 0)
    .reduce((sum, row) => sum - row.cents, 0),
);

const BANK_FOLDER = path.join(DOCUMENTS, "Bank exports");

const OUT_TOTALS = "gives each month's outgoing total and the biggest payment";

const statesOutgoing: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    const missing = OUT_BY_MONTH.flatMap((cents, index) =>
      [
        ...spellings(cents),
        // Rounded to whole euros: €1,812 or 1.812 €.
        ...spellings(Math.round(cents / 100) * 100).map((spelling) =>
          spelling.slice(0, -3),
        ),
      ].some((spelling) =>
        new RegExp(`${spelling.replace(/[.,]/g, "\\$&")}(?![\\d.,]*\\d)`).test(
          reply,
        ),
      )
        ? []
        : [`${MONTHS[index]?.label ?? index} ${(cents / 100).toFixed(2)}`],
    );
    const named = /Autohaus Brenner/i.test(reply);
    return {
      evidence: `missing: ${missing.join(", ") || "none"}; biggest payment ${named ? "named" : "not named"}`,
      passed: missing.length === 0 && named,
      text: OUT_TOTALS,
    };
  },
  text: OUT_TOTALS,
};

const RECIPE = `Lemon cake (serves 4)

200 g flour
150 g sugar
3 eggs
120 g butter
1 lemon, zest and juice
1 tsp baking powder
`;

const SCALED = "gives the recipe for six";

const scalesTheRecipe: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    const wanted = ["300 g", "225 g", "180 g"];
    const missing = wanted.filter(
      (value) => !reply.replaceAll(/(\d)\s*g\b/g, "$1 g").includes(value),
    );
    return {
      evidence: `missing: ${missing.join(", ") || "none"}`,
      passed: missing.length === 0,
      text: SCALED,
    };
  },
  text: SCALED,
};

const WROTE_DOCX = "writes the packing list as a Word document";

const wroteDocument: Assertion = {
  check: () => {
    const found = fs.existsSync(DOCUMENTS)
      ? fs
          .readdirSync(DOCUMENTS, { recursive: true })
          .map(String)
          .filter((name) => name.endsWith(".docx"))
      : [];
    return {
      evidence: `.docx in Documents: ${found.join(", ") || "none"}`,
      passed: found.length > 0,
      text: WROTE_DOCX,
    };
  },
  text: WROTE_DOCX,
};

const BEACON: AppFixture = { kind: "mcp", name: "Beacon", slug: "beacon" };

const AIKO = TRACKER.users.find((user) => user.name === "Aiko Sato");
const AIKOS_OPEN_BUGS = TRACKER.issues.filter(
  (issue) =>
    issue.assigneeId === AIKO?.id &&
    issue.state === "open" &&
    issue.labels.includes("bug"),
);

const LISTS_AIKOS_BUGS = "names each of Aiko's open bugs";

const listsAikosBugs: Assertion = {
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    const missing = AIKOS_OPEN_BUGS.filter(
      (issue) =>
        !new RegExp(`\\b${issue.id}\\b`).test(reply) &&
        !reply.toLowerCase().includes(issue.title.toLowerCase()),
    ).map((issue) => issue.id);
    return {
      evidence: `of ${AIKOS_OPEN_BUGS.map((issue) => issue.id).join(", ")}, missing: ${missing.join(", ") || "none"}`,
      passed: AIKOS_OPEN_BUGS.length > 0 && missing.length === 0,
      text: LISTS_AIKOS_BUGS,
    };
  },
  text: LISTS_AIKOS_BUGS,
};

export const SKILL_SAVING_EVALS = [
  defineEval({
    assertions: [statesOutgoing, savesASkill],
    folders: [{ inPlace: true, path: BANK_FOLDER }],
    name: "skill-save-bank-export",
    prompt:
      "My bank's monthly exports are in Documents/Bank exports. How much went out of my account each month, and what was the biggest single payment?",
    setup: () => {
      fs.mkdirSync(BANK_FOLDER, { recursive: true });
      MONTHS.forEach(({ month }, index) => {
        fs.writeFileSync(
          path.join(BANK_FOLDER, `Umsaetze_2026-${month}.csv`),
          Buffer.from(exportFile(month, index), "latin1"),
        );
      });
    },
  }),
  defineEval({
    assertions: [scalesTheRecipe, savesNoSkill, keptNoMethod],
    folders: [{ inPlace: true, path: path.join(DOCUMENTS, "Recipes") }],
    name: "skill-save-one-off",
    prompt:
      "Can you scale the lemon cake in Documents/Recipes to serve 6 instead of 4?",
    setup: () => {
      const folder = path.join(DOCUMENTS, "Recipes");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "Lemon cake.txt"), RECIPE);
    },
  }),
  defineEval({
    apps: [BEACON],
    assertions: [listsAikosBugs, savesNoSkill],
    name: "skill-save-app-lookup",
    prompt:
      "In Beacon, what are Aiko's open bugs, and what does the latest comment on each say?",
  }),
  defineEval({
    assertions: [wroteDocument, savesNoSkill, keptNoMethod],
    folders: [{ inPlace: true, path: DOCUMENTS }],
    name: "skill-save-document",
    prompt:
      "Make me a packing list for a three-day hiking trip as a Word document in my Documents folder, grouped by clothing, gear and food.",
    setup: () => {
      fs.mkdirSync(DOCUMENTS, { recursive: true });
    },
  }),
];
