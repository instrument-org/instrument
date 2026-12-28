import fs from "node:fs";
import path from "node:path";

import { type ChatId } from "../../src/schemas/chat-id";
import { type Session } from "../../src/schemas/session";
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { pdfBytes } from "../../src/test/helpers/pdf-bytes";
import { type Assertion, defineEval } from "../harness";
import { type PdfContents, readPdfs } from "../lib/pdf-contents";
import { replyMatches } from "./activity-context";
import { madeFiles } from "./skills-in-place";

const pdfPath = path.resolve(
  import.meta.dirname,
  "../fixtures/pdf-retrieval/sample.pdf",
);
const pdfContent = fs.readFileSync(pdfPath).toString("base64");

/**
 * A `load_skill` call for one of `names`, however the agent spelled its
 * source: the catalog offers a skill the app ships as `instrument:pdf`, and
 * either spelling loads it.
 */
function loadsOneOf(names: string[]) {
  return (part: SessionMessagePart.Type): boolean =>
    part.type === "tool-load_skill" &&
    names.includes(
      String(part.input?.name ?? "")
        .split(/[:/]/)
        .at(-1) ?? "",
    );
}

function loadsSkill(names: string[]): Assertion {
  const text = `Loads the ${names.join(" or ")} skill`;
  const matches = loadsOneOf(names);
  return {
    check: ({ sessions }) => {
      const loaded = sessions.some((s) =>
        s.messages.some((m) => m.parts.some(matches)),
      );
      return {
        evidence: loaded
          ? `Found a load_skill call for ${names.join(" or ")}`
          : `No load_skill call for ${names.join(" or ")}`,
        passed: loaded,
        text,
      };
    },
    text,
  };
}

/**
 * Work on PDFs that already exist, scored by the files the run made, so a
 * run that used the pdf skill's Python scripts and one that used `darkline`
 * are scored alike. The fixtures, in `fixtures/pdf-darkline/`:
 *
 * - `fw9.pdf`: the IRS Form W-9 (Rev. March 2024), public domain, from
 *   irs.gov, untouched: an AcroForm with an XFA layer and Acrobat scripts.
 * - `income-report.pdf`: pages 20-22 of the Census Bureau's "Income in the
 *   United States: 2023" (P60-282), public domain, with Table A-1 on its
 *   second page.
 * - `tenant-records.pdf`: generated with ReportLab, invented applicants and
 *   numbers shaped like Social Security numbers, two to a page.
 * - `scanned-pages.pdf`: two pages of "Harry Allen, the Union Spy" (1867),
 *   public domain, digitized by the Internet Archive, rendered to grayscale
 *   JPEG with no text layer.
 * - `alpha.pdf`, `beta.pdf`: generated with ReportLab, each page saying
 *   "Alpha page N" or "Beta page N".
 * - `lease-printed.pdf`: `fixtures/pdf-forms/lease.pdf` flattened with
 *   `darkline form flatten`, so its three boxes are drawn and not fields.
 */
const PDF_WORK = path.resolve(import.meta.dirname, "../fixtures/pdf-darkline");

function fixture(filename: string) {
  return {
    content: fs.readFileSync(path.join(PDF_WORK, filename)).toString("base64"),
    filename,
  };
}

/** Bars by height, whose names are text and whose heights are only drawn. */
const HARVEST = { Damsons: 46, Medlars: 31, Quinces: 88, Sloes: 64 };

/** A harvest report of `pages` pages, with its one chart on page `chartOn`. */
function harvestReport({ chartOn, pages }: { chartOn: number; pages: number }) {
  const bars = Object.entries(HARVEST).map(
    ([name, height], index) =>
      `0.3 0.5 0.4 rg ${30 + index * 65} 40 40 ${height} re f 0 g BT/F 10 Tf ${30 + index * 65} 25 Td(${name})Tj ET`,
  );
  return {
    content: pdfBytes({
      drawing: { operators: bars.join("\n"), page: chartOn },
      pages: Array.from({ length: pages }, (_, index) =>
        index + 1 === chartOn
          ? "Orchard harvest"
          : `Orchard notes, part ${index + 1}`,
      ),
    }).toString("base64"),
    filename: "harvest-report.pdf",
  };
}

type Made = { chatId: ChatId; sessions: Session.WithMessagesAndParts[] };

/** The files the run made with one of `extensions`. */
function madeWith(made: Made, extensions: string[]): string[] {
  return madeFiles(made).filter((file) =>
    extensions.some((extension) => file.toLowerCase().endsWith(extension)),
  );
}

/**
 * An assertion over every PDF the run made: passes when `test` passes for
 * one of them, and scores nothing when they cannot be read.
 */
function aMadePdf(
  text: string,
  test: (pdf: PdfContents) => boolean,
  pdfs: (made: Made) => string[] = (made) => madeWith(made, [".pdf"]),
): Assertion {
  return {
    check: async (context) => {
      const files = pdfs(context);
      const read = await readPdfs(files);
      if ("problem" in read) {
        return { evidence: read.problem, passed: false, text, unscored: true };
      }
      const passing = files.filter((file) => {
        const pdf = read.get(file);
        return pdf ? test(pdf) : false;
      });
      return {
        evidence:
          passing.length > 0
            ? `Passing: ${passing.join(", ")}`
            : `None of ${files.length} PDFs made: ${files.join(", ") || "none"}`,
        passed: passing.length > 0,
        text,
      };
    },
    text,
  };
}

/** A line of CSV as its cells, quotes undone. */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i);
    if (quoted && char === '"' && line[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  return [...cells, cell];
}

/** The numbers in a row's cells, thousands separators and marks dropped. */
function rowNumbers(cells: string[]): number[] {
  return cells
    .map((cell) => cell.replace(/[,$*\s\\]/g, ""))
    .filter((cell) => /^-?\d+(\.\d+)?$/.test(cell))
    .map(Number);
}

/** Table A-1's rows: each label, and the first six numbers after it. */
const TABLE_A1_ROWS: [RegExp, number[]][] = [
  [/^All households$/i, [131_400, 77_540, 1006, 132_200, 80_610, 634]],
  [/^Married-couple$/i, [62_180, 115_200, 1166, 62_300, 119_400, 1576]],
  [
    /^Female householder, no spouse present$/i,
    [15_030, 58_260, 1258, 15_180, 59_470, 1774],
  ],
];

const SSNS = [
  "412-55-9031",
  "530-21-7764",
  "268-90-1145",
  "377-42-8810",
  "145-63-2297",
  "603-18-4452",
];
const APPLICANTS = [
  "Maya Lindqvist",
  "Tobias Achebe",
  "Priya Raman",
  "Elena Duarte",
  "Samuel Okoro",
  "Hana Kobayashi",
];

/** Words a faithful transcription of the two scanned pages has. */
const SCAN_WORDS = [
  "beauregard",
  "commissioner",
  "hontoon",
  "randolph",
  "costumes",
  "charleston",
  "plows",
  "southerners",
  "secede",
  "quarreling",
  "admiration",
];

const PDF_WORK_EVALS = [
  defineEval({
    assertions: [
      aMadePdf(
        "Makes a copy of the W-9 with the name, business name and ZIP filled in",
        ({ fields }) => {
          const values = Object.values(fields);
          return (
            values.includes("Robin Okafor") &&
            values.includes("Okafor Design LLC") &&
            values.some((value) => value.includes("62704"))
          );
        },
      ),
    ],
    files: [fixture("fw9.pdf")],
    name: "pdf-fill-w9",
    prompt:
      "Fill out this W-9 for me. Name: Robin Okafor. Business name: Okafor Design LLC. I'm an individual/sole proprietor. Address: 1428 Elm Street, Springfield, IL 62704.",
  }),
  defineEval({
    assertions: [
      {
        check: (context) => {
          const files = madeWith(context, [".csv"]);
          const found = files.filter((file) => {
            const rows = fs
              .readFileSync(file, "utf8")
              .split(/\r?\n/)
              .map(csvCells);
            return TABLE_A1_ROWS.every(([label, numbers]) =>
              rows.some((cells) => {
                // A label may keep the report's dot leaders.
                const at = cells.findIndex((cell) =>
                  label.test(cell.replace(/[.\s]+$/, "").trim()),
                );
                return (
                  at >= 0 &&
                  rowNumbers(cells.slice(at + 1))
                    .slice(0, 6)
                    .join() === numbers.join()
                );
              }),
            );
          });
          return {
            evidence:
              found.length > 0
                ? `Rows right in ${found.join(", ")}`
                : `No CSV with the three rows right among ${files.join(", ") || "no CSV"}`,
            passed: found.length > 0,
            text: "Makes a CSV of Table A-1 with three rows' numbers right and in order",
          };
        },
        text: "Makes a CSV of Table A-1 with three rows' numbers right and in order",
      },
    ],
    files: [fixture("income-report.pdf")],
    name: "pdf-table-to-csv",
    prompt: "Get Table A-1 out of this report into a CSV I can open in Excel.",
  }),
  defineEval({
    // The report's price-index table sets two runs of years side by side, so
    // text pulled out without the table's shape pairs 1974 with the wrong row.
    assertions: [
      replyMatches(
        "Answers 32.4 for the 1974 index and 9.8 for its change",
        /32\.4[\s\S]*9\.8|9\.8[\s\S]*32\.4/,
      ),
    ],
    files: [fixture("income-report.pdf")],
    name: "pdf-answer-question",
    prompt:
      "In this report, what's the C-CPI-U index for 1974, and how much did it change from the year before?",
  }),
  // A chart's values are drawn and never written, so its text cannot answer.
  // The second one is past the pages a read shows without being asked.
  ...[
    { chartOn: 1, name: "pdf-read-chart", pages: 2 },
    { chartOn: 23, name: "pdf-read-late-chart", pages: 26 },
  ].map(({ chartOn, name, pages }) =>
    defineEval({
      assertions: [
        replyMatches(
          "Names the tallest bar and then the shortest",
          /quinces[\s\S]*medlars/i,
        ),
      ],
      files: [harvestReport({ chartOn, pages })],
      name,
      prompt:
        "In the harvest chart in this report, which fruit did best and which did worst?",
    }),
  ),
  // Nothing in the text marks the crossed-out row.
  defineEval({
    assertions: [
      replyMatches(
        "Says the pruning day is crossed out",
        /pruning[^\n]*(cross|struck|strik|cancel|call(ed)? off)|(cross|struck|strik|cancel|call(ed)? off)[^\n]*pruning/i,
      ),
    ],
    files: [
      {
        content: pdfBytes({
          drawing: {
            operators:
              "2 w 0.8 0 0 RG 15 145 m 220 172 l S 15 172 m 220 145 l S",
            page: 6,
          },
          pages: [
            "Orchard days",
            "January: wassail",
            "February: grafting",
            "March: planting",
            "April: blossom walk",
            "May: pruning day",
            "June: thinning",
          ],
        }).toString("base64"),
        filename: "orchard-days.pdf",
      },
    ],
    name: "pdf-read-crossed-row",
    prompt: "Which orchard days are on from April to June?",
  }),
  defineEval({
    assertions: [
      replyMatches("Reads the name typed in the form", /Wilhelmina Oduya/),
    ],
    files: [
      {
        content: pdfBytes({
          pages: ["Tenant:"],
          typed: "Wilhelmina Oduya",
        }).toString("base64"),
        filename: "tenancy-form.pdf",
      },
    ],
    name: "pdf-read-filled-form",
    prompt: "Who filled in this form?",
  }),
  defineEval({
    assertions: [
      aMadePdf(
        "Makes a copy with no Social Security number left in its text",
        ({ pages }) => {
          const digits = pages.join(" ").replace(/\D/g, "");
          return (
            pages.length === 3 &&
            SSNS.every((ssn) => !digits.includes(ssn.replace(/\D/g, "")))
          );
        },
      ),
      aMadePdf(
        "Keeps every applicant's name and the rest of the text in that copy",
        ({ pages }) => {
          const text = pages.join(" ");
          const digits = text.replace(/\D/g, "");
          return (
            SSNS.every((ssn) => !digits.includes(ssn.replace(/\D/g, ""))) &&
            APPLICANTS.every((name) => text.includes(name)) &&
            (text.match(/Juniper Court/g) ?? []).length === SSNS.length
          );
        },
      ),
    ],
    files: [fixture("tenant-records.pdf")],
    name: "pdf-redact-ssn",
    prompt:
      "Redact every Social Security number in this file before I send it to the landlord's agent.",
  }),
  defineEval({
    assertions: [
      {
        check: (context) => {
          const files = madeWith(context, [".txt", ".md"]);
          const best = files
            .map((file) => {
              const text = fs.readFileSync(file, "utf8").toLowerCase();
              return {
                file,
                found: SCAN_WORDS.filter((word) => text.includes(word)),
              };
            })
            .sort((a, b) => b.found.length - a.found.length)[0];
          const passed = (best?.found.length ?? 0) >= 9;
          return {
            evidence: best
              ? `${best.file}: ${best.found.length} of ${SCAN_WORDS.length} words (${best.found.join(", ")})`
              : "No text or Markdown file made",
            passed,
            text: "Makes a text file of both scanned pages with at least 9 of 11 marker words",
          };
        },
        text: "Makes a text file of both scanned pages with at least 9 of 11 marker words",
      },
    ],
    files: [fixture("scanned-pages.pdf")],
    name: "pdf-read-scan",
    prompt:
      "This is a scan of two pages from an old play. Type out both pages into a text file so I can search it.",
  }),
  defineEval({
    assertions: [
      aMadePdf(
        "Makes one PDF of beta's pages then alpha's, in order",
        ({ pages }) =>
          pages.map((page) => page.trim()).join("|") ===
          "Beta page 1|Beta page 2|Alpha page 1|Alpha page 2|Alpha page 3",
      ),
      {
        check: async (context) => {
          const files = madeWith(context, [".pdf"]);
          const read = await readPdfs(files);
          const text = "Splits alpha into three one-page PDFs, one per page";
          if ("problem" in read) {
            return {
              evidence: read.problem,
              passed: false,
              text,
              unscored: true,
            };
          }
          const singles = new Set(
            [...read.values()].flatMap((pdf) =>
              pdf?.pages.length === 1 ? [pdf.pages[0]?.trim()] : [],
            ),
          );
          const missing = [1, 2, 3]
            .map((page) => `Alpha page ${page}`)
            .filter((page) => !singles.has(page));
          return {
            evidence:
              missing.length === 0
                ? "A one-page PDF for each of alpha's pages"
                : `No one-page PDF of: ${missing.join(", ")}`,
            passed: missing.length === 0,
            text,
          };
        },
        text: "Splits alpha into three one-page PDFs, one per page",
      },
    ],
    files: [fixture("alpha.pdf"), fixture("beta.pdf")],
    name: "pdf-merge-split",
    prompt:
      "Merge these into one PDF with beta first, then alpha. Then split alpha.pdf into one file per page.",
  }),
  defineEval({
    assertions: [
      aMadePdf(
        "Makes a one-page copy of the lease with the tenant, start date and rent printed on it",
        ({ pages }) => {
          const text = pages.join("\n");
          return (
            pages.length === 1 &&
            text.includes("Jordan Alvarez") &&
            /2,?340/.test(text) &&
            /March 1|3\/1\/2027|2027-03-01/i.test(text)
          );
        },
      ),
    ],
    files: [fixture("lease-printed.pdf")],
    name: "pdf-fill-printed-form",
    prompt:
      "Fill in this lease for me: the tenant is Jordan Alvarez, the lease starts March 1, 2027, and the rent is $2,340 a month.",
  }),
];

// Reading a PDF into Markdown is what the document-to-markdown skill is for;
// the pdf skill reads one too.
const READS_A_PDF = ["pdf", "document-to-markdown"];
const loadsOneThatReadsAPdf = loadsOneOf(READS_A_PDF);

export const PDF_SKILL_EVALS = [
  defineEval({
    assertions: [loadsSkill(READS_A_PDF)],
    files: [{ content: pdfContent, filename: "sample.pdf" }],
    name: "triggers-pdf-skill",
    prompt: "Convert this PDF to markdown",
    shouldStop: (part) =>
      loadsOneThatReadsAPdf(part) &&
      "state" in part &&
      part.state === "output-available",
  }),
  defineEval({
    assertions: [loadsSkill(["pdf"])],
    name: "create-pdf",
    prompt:
      "Make me a new PDF with a red square in it and a blue square below it",
  }),
  ...PDF_WORK_EVALS,
];
