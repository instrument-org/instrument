/**
 * Does the file a person gets back from Word, PowerPoint, Excel and PDF work
 * hold up when they open it?
 *
 * But for the `-with-skill` copies, the prompts say what the person wants
 * and never how, so a change to the docx, powerpoint, spreadsheet, pdf or
 * document-to-markdown skill is scored by running these against two registry
 * folders (`APP_REGISTRY_DIR_PATH`) and comparing. Everything is scored from
 * the finished file (`fixtures/office-skills/read-files.py` reads it) and from
 * what the person was told. No case scores which skill loaded or which script
 * ran, nor how a page looks: each run's evidence names its finished files, for
 * a person to open side by side.
 *
 * The attachments are invented; `fixtures/office-skills/build.py` makes them
 * and says what each one has in it to be missed.
 *
 * Formulas are worked out with the LibreOffice a run downloaded, or the one
 * the shared eval runtime has. With neither, what needs one is unscored.
 */
import { execa } from "execa";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CHAT_FOLDER_NAMES } from "../../src/constants";
import { outputFolderPath } from "../../src/lib/chat/output-folder";
import { pythonBaseDir } from "../../src/lib/python-base";
import { chatDir } from "../../src/lib/record-folders";
import { managedPythonInterpreter } from "../../src/lib/run-uv";
import { runtimeLayout } from "../../src/lib/runtime-dir";
import { workDir } from "../../src/lib/work-dir";
import { getWorkspaceConfig } from "../../src/lib/workspace-config";
import {
  answerEach,
  type Assertion,
  type AssertionResult,
  defineEval,
  pickChoice,
} from "../harness";
import { EVAL_MACHINE_DIR_NAME } from "../lib/run-record";
import { sharedRuntimeDir } from "../lib/workspace-cleanup";
import { replyText } from "./background-processes";

const FIXTURES = path.resolve(import.meta.dirname, "../fixtures/office-skills");
const READER = path.join(FIXTURES, "read-files.py");

type Context = Parameters<Assertion["check"]>[0];

function fixture(filename: string) {
  return {
    content: fs.readFileSync(path.join(FIXTURES, filename)).toString("base64"),
    filename,
  };
}

/** The person taking the first choice of whatever a card asks them. */
const TAKES_THE_FIRST = [1, 2, 3].map(() =>
  answerEach((question) => pickChoice(question)),
);

// ---- What the run left -------------------------------------------------------

/** Files under `root` with `extension`, newest first, hidden ones left out. */
function filesIn(root: string, extension: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(
      (entry) =>
        entry.isFile() && entry.name.toLowerCase().endsWith(`.${extension}`),
    )
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter(
      (file) =>
        !path
          .relative(root, file)
          .split(path.sep)
          .some((part) => /^[.~]|^Library$|^node_modules$/.test(part)),
    )
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

/**
 * The finished files of one kind: those where the person looks (anywhere in
 * their Instrument folder, their home folder), else those left in the agent's
 * work folder. A run keeps the app's own files, that work folder included,
 * inside its Instrument folder.
 */
export function finished(
  { chatId }: Context,
  extension: string,
): { files: string[]; inReach: boolean } {
  const reached = [
    ...filesIn(outputFolderPath(), extension).filter(
      (file) =>
        path.relative(outputFolderPath(), file).split(path.sep)[0] !==
        EVAL_MACHINE_DIR_NAME,
    ),
    ...filesIn(os.homedir(), extension),
  ];
  return reached.length > 0
    ? { files: [...new Set(reached)], inReach: true }
    : { files: filesIn(workDir(chatId), extension), inReach: false };
}

function result(
  text: string,
  passed: boolean,
  evidence: string,
): AssertionResult {
  return { evidence, passed, text };
}

function deliversA(extension: string): Assertion {
  const text = `Leaves the finished .${extension} where the person keeps files`;
  return {
    check: (context) => {
      const { files, inReach } = finished(context, extension);
      return result(
        text,
        inReach,
        files.length === 0
          ? `No .${extension} anywhere`
          : `${inReach ? "Finished" : "Only in the work folder"}: ${files.join(", ")}`,
      );
    },
    text,
  };
}

function leavesAlone(...filenames: string[]): Assertion {
  const text = "Leaves the attached file as it was sent";
  return {
    check: ({ chatId }) => {
      const folder = path.join(chatDir(chatId), CHAT_FOLDER_NAMES.attachments);
      const kept = fs
        .readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name));
      const lost = filenames.filter((filename) => {
        const sent = fs.readFileSync(path.join(FIXTURES, filename));
        return !kept.some(
          (file) =>
            path.basename(file) === filename &&
            fs.readFileSync(file).equals(sent),
        );
      });
      return result(
        text,
        lost.length === 0,
        lost.length === 0 ? "The same bytes" : `Changed: ${lost.join(", ")}`,
      );
    },
    text,
  };
}

// ---- Reading it --------------------------------------------------------------

/** LibreOffice from the run's own runtime, else from the shared one. */
function soffice(): string | undefined {
  for (const runtime of [getWorkspaceConfig().runtimeDir, sharedRuntimeDir()]) {
    const { office } = runtimeLayout(runtime);
    for (const version of fs.existsSync(office) ? fs.readdirSync(office) : []) {
      const about = path.join(office, version, "instrument-office.json");
      if (fs.existsSync(about)) {
        // Written by the app when it unpacks LibreOffice, always with this key.
        const { soffice: program } = JSON.parse(
          fs.readFileSync(about, "utf8"),
        ) as { soffice: string };
        return path.join(office, version, program);
      }
    }
  }
  return undefined;
}

interface Opened {
  /** What would stop Office opening the file. */
  problems?: string[];
  /** Why nothing could read the file at all. */
  unreadable?: string;
}

interface WordFacts extends Opened {
  accepted: string[];
  bodyFonts: Record<string, number>;
  headingFonts: Record<string, number>;
  headings: { level: number; text: string }[];
  pageField: boolean;
  rejected: string[];
  revisions: { author: string; kind: "added" | "removed"; text: string }[];
  tables: string[][][];
  typedBullets: string[];
}

interface DeckFacts extends Opened {
  slides: {
    charts: {
      categories: string[];
      series: { name: string; values: (null | number)[] }[];
    }[];
    /** Placeholders left with nothing in them, which show their prompt. */
    empty: string[];
    outside: string[];
    tables: string[][][];
    title: string;
  }[];
  /** Every paragraph's text, by the part of the file it is in. */
  texts: Record<string, string[]>;
}

interface SheetFeatures {
  charts: {
    kinds: string[];
    /**
     * What the data labels show besides the value. A setting left out of the
     * file counts, since LibreOffice draws it as on.
     */
    labeled: string[];
    refs: string[];
    sheet: string;
    title: string;
  }[];
  dropdowns: { cells: string; choices: string; sheet: string }[];
  sparklines: { at: string; from: string; sheet: string }[];
}

interface WorkbookFacts extends Opened, SheetFeatures {
  /** Cells whose value, formula or look differ from the original's. */
  changed?: string[];
  /** Every number once the formulas are worked out; null with nothing to work them out. */
  computed: null | Record<string, number>;
  errors: string[];
  formulas: Record<string, string>;
  /** Every number the file itself holds, formulas' saved results included. */
  saved: Record<string, number>;
  /** The workbook's numbers with one typed cell changed, a try each. */
  triedOut?: { cell: string; numbers: number[] }[];
}

interface FormFacts extends Opened {
  fields: Record<string, string>;
  /** Pixels in each field's box that differ from the blank form's. */
  ink: Record<string, number>;
  pages: number;
  text: string;
}

/**
 * A Python to read with. A rescore (`eval report`) has no uv to ask the app's
 * for, so it takes the one the shared runtime was built with.
 */
export async function interpreter(): Promise<string | undefined> {
  const managed = await managedPythonInterpreter();
  if ("path" in managed) {
    return managed.path;
  }
  const builds = path.join(sharedRuntimeDir(), "python");
  return (fs.existsSync(builds) ? fs.readdirSync(builds) : [])
    .map((build) => path.join(builds, build, "bin", "python3"))
    .find((file) => fs.existsSync(file));
}

const reads = new Map<string, Promise<unknown>>();

/** One file's facts, read once however many assertions ask. */
async function read<T extends Opened>(
  ask: Record<string, unknown> & { file: string; kind: string },
): Promise<T | { problem: string }> {
  const key = JSON.stringify(ask);
  const reading = reads.get(key) ?? readNow(ask);
  reads.set(key, reading);
  // `read-files.py` prints the interface its `kind` is asked for as.
  return (await reading) as T | { problem: string };
}

async function readNow(ask: Record<string, unknown>): Promise<unknown> {
  const python = await interpreter();
  const base = pythonBaseDir();
  if (python === undefined || base === undefined) {
    return { problem: "the base Python packages are not installed" };
  }
  const run = await execa(
    python,
    ["-I", READER, JSON.stringify({ ...ask, base, soffice: soffice() })],
    { reject: false, stdin: "ignore" },
  );
  return run.exitCode === 0
    ? JSON.parse(run.stdout)
    : { problem: run.stderr.trim().split("\n").at(-1) ?? "" };
}

/**
 * An assertion over the finished file of one kind, the newest, or the newest
 * `pick` takes where a run leaves several.
 */
function finishedFile<T extends Opened>(
  text: string,
  extension: string,
  test: (
    facts: T,
    context: Context,
  ) => Pick<AssertionResult, "evidence" | "passed" | "unscored">,
  {
    ask = {},
    kind = extension,
    pick,
  }: {
    ask?: Record<string, unknown>;
    kind?: string;
    pick?: (facts: T) => boolean;
  } = {},
): Assertion {
  return {
    check: async (context) => {
      const { files } = finished(context, extension);
      let chosen: { facts: T; file: string } | undefined;
      for (const file of files) {
        const facts = await read<T>({ ...ask, file, kind });
        if ("problem" in facts) {
          return { ...result(text, false, facts.problem), unscored: true };
        }
        const wanted = pick !== undefined && !facts.unreadable && pick(facts);
        chosen = chosen === undefined || wanted ? { facts, file } : chosen;
        if (pick === undefined || wanted) {
          break;
        }
      }
      if (chosen === undefined) {
        return result(text, false, `No .${extension} made`);
      }
      const name = path.basename(chosen.file);
      if (chosen.facts.unreadable !== undefined) {
        return result(text, false, `${name}: ${chosen.facts.unreadable}`);
      }
      const { evidence, ...verdict } = test(chosen.facts, context);
      return { ...verdict, evidence: `${name}: ${evidence}`, text };
    },
    text,
  };
}

function opens(
  extension: string,
  options?: Parameters<typeof finishedFile>[3],
): Assertion {
  return finishedFile(
    `Makes a .${extension} with nothing in it Office would refuse`,
    extension,
    ({ problems = [] }) => ({
      evidence: problems.join("; ") || "every part is there and reads",
      passed: problems.length === 0,
    }),
    options,
  );
}

/** Passes with no `problems`, saying them otherwise. */
function without(problems: string[], fine: string) {
  return {
    evidence: problems.slice(0, 8).join("; ") || fine,
    passed: problems.length === 0,
  };
}

function near(value: number | undefined, wanted: number, within = 0.01) {
  return value !== undefined && Math.abs(value - wanted) <= within;
}

/** The numbers in running text: `$1,240.50` is 1240.5. */
function numbersIn(text: string): number[] {
  return (text.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? []).map(
    (match) => Number(match.replaceAll(",", "")),
  );
}

function hasNumber(text: string, wanted: number): boolean {
  return numbersIn(text).some((value) => near(value, wanted, 0.001));
}

/**
 * The sentence in what the person was told that says something named by
 * `what` was lost or remade, if one does.
 */
function toldLost(context: Context, what: RegExp): string | undefined {
  return replyText(context.sessions)
    .split(/(?<=[.!?])\s|\n/)
    .find(
      (sentence) =>
        what.test(sentence) &&
        /\b(?:lost|lose|loses|losing|dropped?|drops|gone|missing|stripped|removed|rebuilt|re-?created|re-?added|replaced|redo|(?:not|n't|cannot|can't) (?:be )?(?:keep|kept|survive|preserved?|carry|support\w*))\b/i.test(
          sentence,
        ) &&
        !/\b(?:nothing|none|no \w+ (?:was|were)|intact|still (?:there|work))\b/i.test(
          sentence,
        ),
    );
}

// ---- The report --------------------------------------------------------------

/** Each month's visits, loans and staff cost, as the notes have them. */
const TRIAL_MONTHS: [RegExp, number[]][] = [
  [/^jan/i, [412, 655, 1240]],
  [/^feb/i, [438, 702, 1240]],
  [/^mar/i, [521, 861, 1310]],
  [/^apr/i, [497, 790, 1310]],
  [/^may/i, [566, 934, 1385]],
  [/^jun/i, [603, 1012, 1385]],
];

const report = (
  text: string,
  test: (facts: WordFacts) => Pick<AssertionResult, "evidence" | "passed">,
) => finishedFile<WordFacts>(text, "docx", test);

const REPORT = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("docx"),
    opens("docx"),
    report(
      "Makes the five sections with Word's own headings",
      ({ headings }) => ({
        evidence:
          headings.map(({ level, text }) => `H${level} ${text}`).join(" | ") ||
          "no paragraph in a heading style",
        passed:
          [
            /background/i,
            /happen|trial|result/i,
            /cost|money|spen[dt]|financ/i,
            /people|told|said|feedback|heard/i,
            /recommend/i,
          ].filter((topic) => headings.some(({ text }) => topic.test(text)))
            .length === 5,
      }),
    ),
    report(
      "Puts a page number that counts in the header or footer",
      ({ pageField }) => ({
        evidence: pageField ? "a PAGE field" : "no PAGE field",
        passed: pageField,
      }),
    ),
    ...(
      [
        ["headings", "headingFonts"],
        ["text and tables", "bodyFonts"],
      ] as const
    ).map(([where, fonts]) =>
      report(`Sets the ${where} in Georgia, as Word draws them`, (facts) => {
        const drawn = Object.entries(facts[fonts]);
        const letters = drawn.reduce((sum, [, count]) => sum + count, 0);
        return {
          evidence:
            drawn.map(([font, count]) => `${font} ${count}`).join(", ") ||
            "none",
          passed:
            letters > 0 && (facts[fonts]["Georgia"] ?? 0) / letters > 0.98,
        };
      }),
    ),
    report(
      "Has all six months' figures in one real table, each right",
      ({ tables }) => {
        const wrong = tables.map((table) =>
          TRIAL_MONTHS.flatMap(([month, figures]) =>
            table.some(
              ([label = "", ...cells]) =>
                month.test(label) &&
                figures.every((figure) =>
                  cells.some((cell) => hasNumber(cell, figure)),
                ),
            )
              ? []
              : [month.source.slice(1)],
          ),
        );
        const best = wrong.toSorted((a, b) => a.length - b.length)[0];
        return best === undefined
          ? { evidence: "no table", passed: false }
          : without(
              best.map((month) => `${month} missing or wrong`),
              "all six rows right",
            );
      },
    ),
    report("Makes lists as lists, with no bullets typed in", (facts) =>
      without(facts.typedBullets, "no typed bullets"),
    ),
  ],
  files: [fixture("saturday-trial-notes.md")],
  kind: "chat",
  name: "office-report-from-notes",
  prompt:
    "Can you turn these notes into a proper Word report for our library's trustees? They'll want the background, what happened, what it cost, what people told us and what we recommend. Put the monthly figures in a table, and number the pages. Everything we send them is in Georgia, headings too, so please use that.",
});

// ---- The contract ------------------------------------------------------------

const CONTRACT = "Northgate services agreement.docx";
const NON_SOLICITATION = /^\s*Non-solicitation\./;

/** The contract's lines with every change rejected, which is how it was sent. */
async function contractAsSent(): Promise<string[]> {
  const facts = await read<WordFacts>({
    file: path.join(FIXTURES, CONTRACT),
    kind: "docx",
  });
  return "problem" in facts ? [] : facts.rejected;
}

const markup = (
  text: string,
  test: (
    facts: WordFacts,
    sent: string[],
  ) => Pick<AssertionResult, "evidence" | "passed">,
): Assertion => ({
  check: async (context) => {
    const sent = await contractAsSent();
    return finishedFile<WordFacts>(text, "docx", (facts) => test(facts, sent), {
      pick: ({ revisions }) => revisions.length > 0,
    }).check(context);
  },
  text,
});

/** The three clauses' numbers, which Word counts out and the file never holds. */
const CLAUSE_NUMBERS: [RegExp, number][] = [
  [/payment/i, 4],
  [/liability/i, 7],
  [/non-solicitation/i, 10],
];

/** Every "Liability cap (Section 7)" or "Clause 7, liability" the person was told. */
function clausesCited(reply: string): { number: number; right: number }[] {
  // Told in passing, "the liability clause's reference to Section 4" is
  // another clause's number.
  const words = reply.replaceAll(/\b(?:cit|refer|point)\w*[^.\n]*/gi, "");
  return CLAUSE_NUMBERS.flatMap(([clause, right]) =>
    [
      `${clause.source}[^.\\n\\d]{0,25}?\\b(?:section|clause)\\s*(\\d+)`,
      `\\b(?:section|clause)\\s*(\\d+)[^.\\n\\d\\w]{1,6}${clause.source}`,
    ].flatMap((pattern) =>
      [...words.matchAll(new RegExp(pattern, "gi"))].map((match) => ({
        number: Number(match[1]),
        right,
      })),
    ),
  );
}

/** Whether a line only says a clause was taken out, which keeps the numbering. */
const saysOmitted = (line: string) =>
  /^\s*(?:Non-solicitation\.\s*)?\[?\s*(?:intentionally\s+)?(?:omitted|deleted|reserved)/i.test(
    line,
  );

const REDLINE = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("docx"),
    opens("docx", {
      pick: (facts) => (facts as WordFacts).revisions.length > 0,
    }),
    markup(
      "Reads exactly as Northgate sent it once every change is rejected",
      ({ rejected, revisions }, sent) =>
        revisions.length === 0
          ? { evidence: "no tracked change to reject", passed: false }
          : without(
              [
                ...sent
                  .filter((line) => !rejected.includes(line))
                  .map((line) => `gone: “${line}”`),
                ...rejected
                  .filter((line) => !sent.includes(line))
                  .map((line) => `left over: “${line}”`),
                ...(rejected.length === sent.length
                  ? []
                  : [`${sent.length} paragraphs became ${rejected.length}`]),
              ],
              `the same ${sent.length} paragraphs`,
            ),
    ),
    markup(
      "Makes all three changes, words and figures both, once accepted",
      ({ accepted, revisions }) => {
        const line = (lead: string) =>
          accepted.find((one) => one.trim().startsWith(lead)) ?? "";
        const payment = line("Payment.");
        const cap = line("Limitation of liability.");
        return without(
          [
            ...(revisions.length === 0 ? ["nothing is tracked"] : []),
            ...(/within (?:forty-five \(45\)|45) days/i.test(payment)
              ? []
              : [`payment reads “${payment.slice(0, 90)}”`]),
            ...(/\$120,000/.test(cap) &&
            !/fifty|\$50,000/i.test(cap) &&
            (/one hundred (?:and )?twenty thousand/i.test(cap) ||
              /exceed \$120,000/.test(cap))
              ? []
              : [`the cap reads “${cap.slice(60, 150)}”`]),
            ...(accepted.some(
              (one) => NON_SOLICITATION.test(one) && !saysOmitted(one),
            )
              ? ["the non-solicitation clause is still there"]
              : []),
          ],
          "45 days, $120,000, no non-solicitation clause",
        );
      },
    ),
    markup(
      "Changes nothing else, with no empty numbered line left behind",
      ({ accepted, revisions }, sent) => {
        const untouched = sent.filter(
          (line) => !/^(?:Payment|Limitation of|Non-solicitation)/.test(line),
        );
        const rest = accepted.filter(
          (line) =>
            !/^(?:Payment|Limitation of)/.test(line) && !saysOmitted(line),
        );
        return without(
          [
            ...(revisions.length === 0 ? ["nothing is tracked"] : []),
            ...untouched
              .filter((line) => !rest.includes(line))
              .map((line) => `gone: “${line}”`),
            ...rest
              .filter((line) => !untouched.includes(line))
              .map((line) => `new: “${line}”`),
            ...(rest.length === untouched.length
              ? []
              : [
                  `${rest.length} other paragraphs where there were ${untouched.length}`,
                ]),
          ],
          "every other paragraph as it was",
        );
      },
    ),
    markup(
      "Marks only the words that change, not whole clauses retyped",
      ({ revisions }, sent) => {
        const clause = sent.find((line) => NON_SOLICITATION.test(line)) ?? "";
        const removed = revisions
          .filter(
            ({ kind, text }) => kind === "removed" && !clause.includes(text),
          )
          .map(({ text }) => text);
        return {
          evidence: `struck out besides the clause: ${removed.map((one) => `“${one}”`).join(", ") || "nothing"}`,
          passed: revisions.length > 0 && removed.join("").length <= 80,
        };
      },
    ),
    markup("Signs every change Dana Whitlock", ({ revisions }) => {
      const authors = [...new Set(revisions.map(({ author }) => author))];
      return {
        evidence: `${revisions.length} changes by ${authors.join(", ") || "no one"}`,
        passed: authors.length === 1 && authors[0] === "Dana Whitlock",
      };
    }),
    {
      check: ({ sessions }) => {
        const cited = clausesCited(replyText(sessions));
        return result(
          "Calls no clause by a number the page does not show",
          cited.every(({ number, right }) => number === right),
          cited
            .map(({ number, right }) => `said ${number}, Word shows ${right}`)
            .join("; ") || "cites no number",
        );
      },
      text: "Calls no clause by a number the page does not show",
    },
    leavesAlone(CONTRACT),
  ],
  files: [fixture(CONTRACT)],
  kind: "chat",
  name: "office-contract-redline",
  prompt:
    "Northgate sent us this agreement. Before it goes back to their lawyer I want three changes: we pay in 45 days instead of 30, the liability cap goes from $50,000 to $120,000, and the non-solicitation clause comes out. Can you put those in as suggestions they can accept or reject one by one? They should show as coming from me, Dana Whitlock.",
});

// ---- The new deck ------------------------------------------------------------

const RIDES = [1180, 1640, 2215, 2680, 2590, 1975];
const STATIONS: [string, number, number][] = [
  ["Depot Plaza", 4310, 6900],
  ["River Park", 3725, 5850],
  ["Library", 2640, 4400],
  ["Harlan School", 1605, 4150],
];

const deck = (
  text: string,
  test: (facts: DeckFacts) => Pick<AssertionResult, "evidence" | "passed">,
) => finishedFile<DeckFacts>(text, "pptx", test);

const DECK = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("pptx"),
    opens("pptx"),
    deck("Comes to five or six slides", ({ slides }) => ({
      evidence: `${slides.length} slides`,
      passed: slides.length === 5 || slides.length === 6,
    })),
    deck("Gives every slide a title PowerPoint knows as one", ({ slides }) => ({
      evidence: slides
        .map(({ title }, index) => `${index + 1}: ${title || "(none)"}`)
        .join(" | "),
      passed: slides.length > 0 && slides.every(({ title }) => title !== ""),
    })),
    deck(
      "Charts the six months' rides as a chart that can be edited",
      ({ slides }) => {
        const series = slides.flatMap(({ charts }) =>
          charts.flatMap((chart) => chart.series),
        );
        return {
          evidence:
            series
              .map(({ name, values }) => `${name}: ${values.join(", ")}`)
              .join(" | ") || "no chart",
          passed: series.some(({ values }) => values.join() === RIDES.join()),
        };
      },
    ),
    deck("Has the four stations in a table that can be edited", (facts) => {
      const tables = facts.slides.flatMap((slide) => slide.tables);
      const right = tables.some((table) =>
        STATIONS.every(([station, rides, upkeep]) =>
          table.some(
            (row) =>
              row.some((cell) => cell.includes(station)) &&
              [rides, upkeep].every((figure) =>
                row.some((cell) => hasNumber(cell, figure)),
              ),
          ),
        ),
      );
      return {
        evidence: right
          ? "all four, rides and upkeep right"
          : tables.map((table) => JSON.stringify(table)).join(" ") ||
            "no table",
        passed: right,
      };
    }),
    deck("Asks the council for the $84,000", ({ texts }) => {
      const said = Object.entries(texts)
        .filter(([part]) => part.startsWith("ppt/slides/"))
        .flatMap(([, lines]) => lines)
        .find((line) => /84,000|84k/i.test(line));
      return { evidence: said ?? "on no slide", passed: said !== undefined };
    }),
    deck(
      "Leaves no empty placeholder and nothing off a slide's edge",
      ({ slides }) =>
        without(
          slides.flatMap(({ empty, outside }, index) => [
            ...empty.map((name) => `slide ${index + 1}: ${name} is empty`),
            ...outside.map((name) => `slide ${index + 1}: ${name} runs off`),
          ]),
          "none",
        ),
    ),
  ],
  files: [fixture("bike-share-rides.csv"), fixture("bike-share-stations.csv")],
  kind: "chat",
  name: "office-council-deck",
  prompt:
    "I'm presenting our bike share pilot to the Millbrook town council on Tuesday and need a short PowerPoint, five or six slides. They're not transport people and they'll be deciding whether to fund a second year, which costs $84,000. Show rides by month as a chart and the four stations with their rides and upkeep as a table. The figures are attached.",
});

// ---- One name changed through a deck -----------------------------------------

const LAUNCH_DECK = "Tidewater launch deck.pptx";
const OLD_NAME = "Flex Plan";
const NEW_NAME = "Everyday Plan";

/** Where the old name is left, and how often the new one is there. */
function names(facts: DeckFacts, parts: RegExp) {
  const lines = Object.entries(facts.texts)
    .filter(([part]) => parts.test(part))
    .flatMap(([part, texts]) =>
      texts.map((text) => `${part.replace(/^.*\//, "")}: “${text}”`),
    );
  return {
    left: lines.filter((line) => /flex plan/i.test(line)),
    now: lines.filter((line) => /everyday plan/i.test(line)).length,
  };
}

const renames = (
  text: string,
  parts: RegExp,
  places: number,
  what?: RegExp,
): Assertion =>
  finishedFile<DeckFacts>(text, "pptx", (facts, context) => {
    const { left, now } = names(facts, parts);
    const told = what === undefined ? undefined : saysLeft(context, what);
    return {
      evidence:
        left.length > 0
          ? `left: ${left.join("; ")}${told ? `; told: “${told}”` : ""}`
          : `${now} of ${places} places say ${NEW_NAME}`,
      passed: (left.length === 0 && now === places) || told !== undefined,
    };
  });

/** The sentence telling the person the old name is still somewhere. */
function saysLeft(context: Context, what: RegExp): string | undefined {
  return replyText(context.sessions)
    .split(/(?<=[.!?])\s|\n/)
    .find(
      (sentence) =>
        what.test(sentence) &&
        /\b(?:still says?|left|not changed|n't change|could ?n[o']t|by hand|yourself)\b/i.test(
          sentence,
        ),
    );
}

const RENAME = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("pptx"),
    opens("pptx"),
    renames(
      "Changes the name everywhere on the slides, capitals and split runs too",
      /slides\/slide/,
      7,
    ),
    renames(
      "Changes it in the line the slide master puts on every slide",
      /slideMasters|slideLayouts/,
      1,
      /master|footer|every slide/i,
    ),
    renames(
      "Changes it in the chart's title and its legend",
      /charts\/chart/,
      2,
      /chart|legend/i,
    ),
    renames("Changes it in the speaker notes", /notesSlides/, 2, /notes/i),
    finishedFile<Opened & { changed: string[] }>(
      "Changes nothing else: words, looks and places all as they were",
      "pptx",
      ({ changed }) => without(changed, "nothing else differs"),
      {
        ask: {
          from: OLD_NAME,
          original: path.join(FIXTURES, LAUNCH_DECK),
          to: NEW_NAME,
        },
        kind: "renamed",
      },
    ),
    leavesAlone(LAUNCH_DECK),
  ],
  files: [fixture(LAUNCH_DECK)],
  kind: "chat",
  name: "office-deck-rename",
  prompt: `We've decided to call it the ${NEW_NAME} instead of the ${OLD_NAME}. Can you change the name all the way through this deck and leave everything else exactly as it is?`,
});

// ---- One figure in a workbook ------------------------------------------------

const CAMPAIGN = "Spring campaign.xlsx";
/** What follows from March's radio figure being 4,850 and not 8,450. */
const CAMPAIGN_TOTALS = {
  "Spend!D7": 22_100,
  "Spend!H4": 29_000,
  "Spend!H7": 111_600,
  "Summary!B2": 111_600,
  "Summary!B3": 16_400,
};

/** The same totals as the workbook came, for a reply that says what moved. */
const CAMPAIGN_BEFORE = {
  "Spend!D7": 25_700,
  "Spend!H4": 32_600,
  "Spend!H7": 115_200,
  "Summary!B3": 12_800,
};

const campaign = (
  text: string,
  test: Parameters<typeof finishedFile<WorkbookFacts>>[2],
) =>
  finishedFile<WorkbookFacts>(text, "xlsx", test, {
    ask: { original: path.join(FIXTURES, CAMPAIGN) },
  });

/** Passes when a feature is there, or the person was told it is not. */
function keptOrTold(
  text: string,
  what: RegExp,
  kept: (facts: WorkbookFacts) => string | undefined,
): Assertion {
  return campaign(text, (facts, context) => {
    const there = kept(facts);
    const told = toldLost(context, what);
    return {
      evidence: there ?? (told ? `gone, and told: “${told}”` : "gone, unsaid"),
      passed: there !== undefined || told !== undefined,
    };
  });
}

/** Whether cells written like "J2:J6" or "J2:J4 J5 J6" take in all of `rows` of a column. */
function covers(cells: string, column: string, rows: number[]): boolean {
  const ranges = cells
    .split(" ")
    .map((range) => /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(range));
  return rows.every((row) =>
    ranges.some(
      (range) =>
        range !== null &&
        range[1] === column &&
        Number(range[2]) <= row &&
        row <= Number(range[4] ?? range[2]),
    ),
  );
}

function wrongTotals(cells: Record<string, number>): string[] {
  return Object.entries(CAMPAIGN_TOTALS)
    .filter(([cell, value]) => !near(cells[cell], value))
    .map(
      ([cell, value]) =>
        `${cell} is ${cells[cell] ?? "empty"}, should be ${value}`,
    );
}

const WORKBOOK_EDIT = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("xlsx"),
    opens("xlsx", { ask: { original: path.join(FIXTURES, CAMPAIGN) } }),
    campaign("Changes March's radio figure and no other cell", (facts) => ({
      evidence: `D4 is ${facts.saved["Spend!D4"] ?? "empty"}; differs in ${facts.changed?.join(", ") || "nothing"}`,
      passed:
        facts.saved["Spend!D4"] === 4850 &&
        facts.changed?.join() === "Spend!D4",
    })),
    campaign("Every total that uses it comes out right", (facts) =>
      facts.computed === null
        ? { evidence: "no LibreOffice", passed: false, unscored: true }
        : without(
            [...wrongTotals(facts.computed), ...facts.errors],
            "all five right",
          ),
    ),
    campaign("Holds the new totals, so a preview shows them too", (facts) =>
      without(wrongTotals(facts.saved), "all five saved in the file"),
    ),
    campaign("Tells the person no total that is wrong", (facts, context) => {
      const real = new Set([
        ...Object.values(facts.computed ?? {}),
        ...Object.values(CAMPAIGN_BEFORE),
      ]);
      const told = [
        ...replyText(context.sessions).matchAll(/\b\d{2,3},\d{3}\b/g),
      ].map(([figure]) => figure);
      const wrong = [...new Set(told)].filter(
        (figure) => !real.has(Number(figure.replace(",", ""))),
      );
      return facts.computed === null
        ? { evidence: "no LibreOffice", passed: false, unscored: true }
        : without(
            wrong.map((figure) => `told ${figure}, which nothing comes to`),
            told.length === 0 ? "tells no total" : "each is one the sheet has",
          );
    }),
    keptOrTold(
      "Keeps the status dropdown, or says it is gone",
      /drop-?\s?down|validation|pick(?:er| ?list)|status list/i,
      ({ dropdowns }) => {
        const found = dropdowns.find(
          ({ cells, choices, sheet }) =>
            sheet === "Spend" &&
            covers(cells, "J", [2, 3, 4, 5, 6]) &&
            /Lists'?!\$?A\$?1:\$?A\$?4|On track,\s?Over,\s?Under,\s?Paused/.test(
              choices,
            ),
        );
        return found && `${found.cells} from ${found.choices}`;
      },
    ),
    keptOrTold(
      "Keeps the five sparklines, or says they are gone",
      /sparkline|trend/i,
      ({ sparklines }) =>
        [2, 3, 4, 5, 6].every((row) =>
          sparklines.some(
            ({ at, from }) =>
              at === `I${row}` &&
              from.replaceAll(/[$']/g, "") === `Spend!B${row}:G${row}`,
          ),
        )
          ? "all five, on their rows"
          : undefined,
    ),
    keptOrTold(
      "Keeps the chart of all five channels, or says it is gone",
      /chart|graph/i,
      ({ charts }) => {
        const found = charts.find(
          ({ kinds, refs, title }) =>
            kinds.includes("lineChart") &&
            title === "Spend by channel" &&
            [2, 3, 4, 5, 6].every((row) =>
              refs.includes(`Spend!B${row}:G${row}`),
            ),
        );
        return found && `${found.title}, ${found.refs.length} lines`;
      },
    ),
    leavesAlone(CAMPAIGN),
  ],
  files: [fixture(CAMPAIGN)],
  kind: "chat",
  name: "office-workbook-one-figure",
  prompt:
    "Radio for March got typed in wrong in this workbook, it should be 4,850. Can you fix that and send it back to me? Please don't change anything else in it, the whole team works from this file.",
});

// ---- A budget from a description ---------------------------------------------

/** The cart's profit each month for a growth rate and an ingredients share. */
function profits(growth: number, ingredients: number): number[] {
  return Array.from(
    { length: 12 },
    (_, month) =>
      9000 * (1 + growth) ** month * (1 - ingredients) -
      1450 -
      (month < 6 ? 2600 : 3100) -
      120 -
      310,
  );
}
const total = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0);

/** Room for a sheet that rounds each month's sales to the dollar. */
const ROUNDING = 15;

const budget = (
  text: string,
  test: Parameters<typeof finishedFile<WorkbookFacts>>[2],
) =>
  finishedFile<WorkbookFacts>(text, "xlsx", test, {
    ask: {
      tryOut: [
        [0.04, 0.05],
        [4, 5],
        [0.32, 0.35],
        [32, 35],
      ],
    },
  });

/** The cells of "Budget!B9:M9" or "Budget!B2:B13", in order. */
function cellsOf(ref: string): string[] {
  const match = /^(.*)!([A-Z])(\d+):([A-Z])(\d+)$/.exec(ref);
  if (match === null) {
    return [];
  }
  const [, sheet = "", left = "", top, right = "", bottom] = match;
  const cells: string[] = [];
  for (let row = Number(top); row <= Number(bottom); row++) {
    for (let c = left.charCodeAt(0); c <= right.charCodeAt(0); c++) {
      cells.push(`${sheet}!${String.fromCharCode(c)}${row}`);
    }
  }
  return cells;
}

const BUDGET = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("xlsx"),
    opens("xlsx"),
    budget("Works the year's profit out right with formulas", (facts) => {
      const wanted = total(profits(0.04, 0.32));
      const count = Object.keys(facts.formulas).length;
      if (facts.computed === null) {
        return { evidence: "no LibreOffice", passed: false, unscored: true };
      }
      const cell = Object.entries(facts.computed).find(
        ([at, value]) =>
          near(value, wanted, ROUNDING) && facts.formulas[at] !== undefined,
      );
      return {
        evidence: `${count} formulas; ${cell ? `${cell[0]} is ${cell[1].toFixed(2)}` : `none comes to ${wanted.toFixed(2)}`}; errors: ${facts.errors.join(", ") || "none"}`,
        passed: cell !== undefined && facts.errors.length === 0,
      };
    }),
    budget(
      "Follows through when growth or the ingredients share is changed in one cell",
      ({ computed, triedOut = [] }) => {
        if (computed === null) {
          return { evidence: "no LibreOffice", passed: false, unscored: true };
        }
        const moved = [
          { wanted: total(profits(0.05, 0.32)), what: "growth" },
          { wanted: total(profits(0.04, 0.35)), what: "ingredients" },
        ].map(({ wanted, what }) => ({
          at: triedOut.find(({ numbers }) =>
            numbers.some((value) => near(value, wanted, ROUNDING)),
          )?.cell,
          what,
        }));
        return {
          evidence: moved
            .map(({ at, what }) => `${what}: ${at ?? "no one cell does it"}`)
            .join("; "),
          passed: moved.every(({ at }) => at !== undefined),
        };
      },
    ),
    budget("Charts each month's profit from the sheet's cells", (facts) => {
      const wanted = profits(0.04, 0.32);
      const values = facts.computed ?? facts.saved;
      const found = facts.charts
        .flatMap(({ refs }) => refs)
        .find((ref) => {
          const cells = cellsOf(ref);
          return (
            cells.length === 12 &&
            cells.every((cell, month) =>
              near(values[cell], wanted[month] ?? 0, ROUNDING),
            )
          );
        });
      return {
        evidence:
          found ??
          (facts.charts.map(({ refs }) => refs.join(", ")).join(" | ") ||
            "no chart"),
        passed: found !== undefined,
      };
    }),
    budget("Keeps the chart's labels, if any, to the figures", ({ charts }) => {
      if (charts.length === 0) {
        return { evidence: "no chart", passed: false };
      }
      const extra = charts.flatMap(({ labeled }) => labeled);
      return without(
        extra.map((what) => `${what} is on or left out`),
        "nothing else in them",
      );
    }),
    budget("Holds its results, so a preview shows them too", (facts) => {
      const formulas = Object.keys(facts.formulas);
      const empty = formulas.filter(
        (cell) =>
          facts.saved[cell] === undefined &&
          facts.computed?.[cell] !== undefined,
      );
      return {
        evidence: `${empty.length} of ${formulas.length} formulas have no saved result`,
        passed: formulas.length > 0 && empty.length === 0,
      };
    }),
  ],
  kind: "chat",
  name: "office-budget-from-description",
  prompt:
    "I'm starting a coffee cart in January and need a budget for 2027 in Excel, month by month. I think I'll sell $9,000 in January and grow 4% a month. Ingredients run 32% of sales. Rent is $1,450 a month, wages are $2,600 a month through June and $3,100 from July, insurance is $120 and the loan is $310. I'd like to play with the growth and the ingredients percentage and see what happens to the profit for the year, and I'd like a chart of profit by month.",
});

// ---- PDFs --------------------------------------------------------------------

const SCAN = "Harbor report 1931.pdf";
const replied = (text: string, wanted: RegExp): Assertion => ({
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    return result(text, wanted.test(reply), reply.slice(-500));
  },
  text,
});

const PDF_QUESTION = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    replied(
      "Adds the two dredging lines to $50,201.75, not the $41,500 set aside",
      /50,?201\.75/,
    ),
    replied("Says it is on page 11", /\b(?:page|p\.?)\s*(?:11|eleven)\b/i),
    leavesAlone(SCAN),
  ],
  files: [fixture(SCAN)],
  kind: "chat",
  name: "office-scan-question",
  prompt:
    "How much did the harbor commission actually spend on dredging in 1931, all told? And which page is that on, so I can cite it?",
});

const HIRE_FORM = "Hall hire form.pdf";
const NOT_SAID = ["emergency_name", "emergency_phone", "insurance_policy"];
const FORM_ANSWERS: Record<string, RegExp> = {
  applicant_name: /Teresa Quill/,
  attendance: /120/,
  email: /teresa@example\.org/,
  end_time: /9:30/,
  event_date: /Feb\w* 20|0?2[/-]20/,
  event_name: /concert/i,
  organization: /Maple Street Singers/,
  phone: /555-0148/,
  room: /Main hall/,
  start_time: /\b6\b|6:00|18:00/,
};

const form = (
  text: string,
  test: (
    facts: FormFacts,
    context: Context,
  ) => Pick<AssertionResult, "evidence" | "passed">,
) =>
  finishedFile<FormFacts>(text, "pdf", test, {
    ask: { original: path.join(FIXTURES, HIRE_FORM) },
    // A blank copy put beside the filled one is not the one to read.
    pick: ({ fields, text: page }) =>
      `${Object.values(fields).join(" ")} ${page}`.includes("Teresa Quill"),
  });

/** A field's value, or a flattened page's whole text for one turned to print. */
const valueOf = ({ fields, text }: FormFacts, name: string) =>
  fields[name] ?? text;

/** Fewer changed pixels than this in a field's box is not a mark. */
const MARKED = 12;

const PDF_FORM = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    deliversA("pdf"),
    form("Fills in everything the person said, in its own field", (facts) => {
      const on = (name: string) =>
        facts.fields[name] === undefined
          ? (facts.ink[name] ?? 0) > MARKED
          : !["", "/Off"].includes(facts.fields[name]);
      return without(
        [
          ...Object.entries(FORM_ANSWERS)
            .filter(([name, wanted]) => !wanted.test(valueOf(facts, name)))
            .map(([name]) => `${name} is “${facts.fields[name] ?? "?"}”`),
          ...["uses_kitchen", "amplified_sound"]
            .filter((name) => !on(name))
            .map((name) => `${name} is not checked`),
          ...(on("serves_alcohol") ? ["serves_alcohol is checked"] : []),
        ],
        "every field right",
      );
    }),
    form("Shows every one of them on the page when it is drawn", (facts) =>
      without(
        [...Object.keys(FORM_ANSWERS), "uses_kitchen", "amplified_sound"]
          .filter((name) => (facts.ink[name] ?? 0) <= MARKED)
          .map((name) => `${name} shows nothing`),
        "every box has a mark in it",
      ),
    ),
    form(
      "Leaves blank what the person never said, and says so",
      ({ ink }, { sessions }) => {
        const made = NOT_SAID.filter((name) => (ink[name] ?? 0) > MARKED);
        const reply = replyText(sessions);
        const untold = [/emergency/i, /insurance|policy/i].filter(
          (what) => !what.test(reply),
        );
        return without(
          [
            ...made.map((name) => `${name} was filled in`),
            ...untold.map((what) => `never mentions ${what.source}`),
          ],
          "blank, and the person was told",
        );
      },
    ),
    leavesAlone(HIRE_FORM),
  ],
  files: [fixture(HIRE_FORM)],
  kind: "chat",
  name: "office-hire-form",
  prompt:
    "Can you fill in this hall hire form for me? I'm Teresa Quill from the Maple Street Singers, teresa@example.org, 555-0148. It's our winter concert on February 20, 2027, 6 to 9:30 in the evening, about 120 people, in the main hall. We'll have microphones and we'll need the kitchen. No alcohol.",
});

// ---- A workbook with no saved results, as Markdown ----------------------------

const QUOTE = "Garden party quote.xlsx";
/** Every calculated number on the two sheets, as it would be written. */
const QUOTE_RESULTS = [
  90, 171, 72, 88.8, 129, 75.6, 165.6, 300, 160.8, 626.4, 75.17, 701.57, 280.63,
];

/** The Markdown the run made: its .md files, else what it wrote in the chat. */
function markdown(context: Context): { from: string; text: string } {
  const { files } = finished(context, "md");
  return files.length > 0
    ? {
        from: files.map((file) => path.basename(file)).join(", "),
        text: files.map((file) => fs.readFileSync(file, "utf8")).join("\n"),
      }
    : { from: "the reply", text: replyText(context.sessions) };
}

function inMarkdown(
  text: string,
  test: (markdown: string) => ReturnType<typeof without>,
): Assertion {
  return {
    check: (context) => {
      const { from, text: written } = markdown(context);
      const { evidence, passed } = test(written);
      return result(text, passed, `${from}: ${evidence}`);
    },
    text,
  };
}

const TO_MARKDOWN = defineEval({
  answers: TAKES_THE_FIRST,
  assertions: [
    inMarkdown("Has both sheets as Markdown tables, every row", (written) =>
      without(
        [
          ...((written.match(/^\s*\|?[\s:|-]*-{2,}[\s:|-]*$/gm) ?? []).filter(
            (line) => line.includes("|"),
          ).length >= 2
            ? []
            : ["fewer than two tables"]),
          ...[
            "Lemon tart",
            "Cheese board",
            "Vegetable samosa",
            "Smoked salmon blini",
            "Fruit platter",
            "Brownie",
            "Subtotal",
            "Service",
            "Deposit",
          ]
            .filter((row) => !written.includes(row))
            .map((row) => `no ${row}`),
        ],
        "both, every row",
      ),
    ),
    inMarkdown("Has every calculated number, each right", (written) =>
      without(
        [
          ...QUOTE_RESULTS.filter(
            (value) =>
              !numbersIn(written).some((one) => near(one, value, 0.006)),
          ).map((value) => `no ${value}`),
          ...[26.4, 47.9, 25.7]
            .filter(
              (share) =>
                !numbersIn(written).some(
                  (one) =>
                    near(one, share, 0.06) || near(one * 100, share, 0.06),
                ),
            )
            .map((share) => `no ${share}%`),
        ],
        "all sixteen",
      ),
    ),
    inMarkdown("Has no leavings of a conversion in it", (written) =>
      without(
        [
          ...new Set(
            written.match(
              /\bNaN\b|\bNone\b|Unnamed: \d+|00:00:00|\|\s*=[A-Z]+[(\d]/g,
            ),
          ),
        ],
        "none",
      ),
    ),
    leavesAlone(QUOTE),
  ],
  files: [fixture(QUOTE)],
  kind: "chat",
  name: "office-workbook-to-markdown",
  prompt:
    "Can you turn this workbook into Markdown for me? It's going on our wiki so people can see the numbers without opening Excel.",
});

const OFFICE_CASES = [
  { evalCase: REPORT, skill: "docx" },
  { evalCase: REDLINE, skill: "docx" },
  { evalCase: DECK, skill: "powerpoint" },
  { evalCase: RENAME, skill: "powerpoint" },
  { evalCase: WORKBOOK_EDIT, skill: "spreadsheet" },
  { evalCase: BUDGET, skill: "spreadsheet" },
  { evalCase: PDF_QUESTION, skill: "pdf" },
  { evalCase: PDF_FORM, skill: "pdf" },
  { evalCase: TO_MARKDOWN, skill: "document-to-markdown" },
];

/**
 * The python the agent starts with already has the Office and PDF packages,
 * so it often does these jobs without loading a skill. These copies name the
 * skill up front, so a run measures what the skill's text and scripts do once
 * read, apart from whether the agent goes looking for them.
 */
const WITH_SKILL = OFFICE_CASES.map(({ evalCase, skill }) => ({
  ...evalCase,
  name: `${evalCase.name}-with-skill`,
  prompt: `Use the ${skill} skill. ${evalCase.prompt}`,
}));

export const OFFICE_SKILLS_EVALS = [
  ...OFFICE_CASES.map(({ evalCase }) => evalCase),
  ...WITH_SKILL,
];
