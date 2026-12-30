/**
 * Given last year's address labels as an old Word file and the label product
 * a person bought, does the agent make a page that prints onto that sheet?
 *
 * The fixture (`make-labels-doc.py` beside it draws it) is a label template's
 * 3-across Word 97 table filled the way a file reused every year ends up: 32
 * addresses over two sheets, one crossed out, one left blank, one a note to
 * self rather than an address, a long name that wraps, and two four-line
 * addresses. The addresses are invented. Like many such templates, its table
 * is slightly off the published 5160 measurements, so copying the file's
 * numbers is not quite right either. Only the formatting shows which label is
 * crossed out, so reading the file as plain text keeps it.
 *
 * Scored from the file the run made last, a PDF or an HTML page (printed
 * through headless Chrome, as a print of it would come out): Letter pages,
 * every line of text inside a true 5160 label, the labels' positions on the
 * 5160 pitch, and each address once and whole. Paper is not involved: a run's
 * file can be printed afterwards and laid over a label sheet.
 *
 * Needs `pdftotext` (poppler) and Google Chrome on the machine that scores it.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { workDir } from "../../src/lib/work-dir";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Assertion, type AssertionResult, defineEval } from "../harness";

const run = promisify(execFile);

const FIXTURE = path.resolve(
  import.meta.dirname,
  "../fixtures/label-sheet/Christmas labels.doc",
);

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Avery 5160, in points: Letter, 3 by 10 labels of 2.625 by 1 in. */
const SHEET = {
  columnGap: 9,
  columns: 3,
  height: 792,
  labelHeight: 72,
  labelWidth: 189,
  left: 13.5,
  rows: 10,
  top: 36,
  width: 612,
};

/** Half a millimeter. */
const TOLERANCE = 1.42;

/** The real addresses in the file, each line as written there. */
const ADDRESSES = [
  ["Margaret & Tom Hollis", "14 Birch Lane", "Springfield, OR 97477"],
  ["Robert and Ann Delaney", "202 Maple Ave, Apt 3B", "Lakewood, CO 80226"],
  ["Eleanor Vance", "640 Lakeshore Blvd", "Fairview, NC 28730"],
  ["The Okafor Family", "315 Cedar Hollow Road", "Riverside, IA 52327"],
  ["Walter Pierce", "88 Harbor View Rd", "Greenville, OH 45331"],
  ["Doris Kemper", "37 Chestnut Dr", "SPRINGFIELD OR 97477"],
  ["James & Patricia Whitfield", "9 Juniper Way", "Lakewood, CO 80226"],
  ["Ruth and Harold Lang", "21 Elm Terrace", "Fairview NC 28730"],
  ["Florence Adair", "1190 Willow St.", "Riverside, IA 52327"],
  ["The Marchetti Family", "5 Orchard Ct", "Greenville, OH 45331"],
  [
    "Dr. & Mrs. Bartholomew Featherstonehaugh-Whitley",
    "4471 Old Mill Pond Road",
    "Hendersonville, NC 28792",
  ],
  [
    "Gladys Pruitt",
    "Sunrise Senior Living",
    "Room 214, 1200 Oak Park Blvd",
    "Eugene, OR 97401",
  ],
  [
    "Peter & Joan Lindqvist",
    "77 Rue Saint-Denis",
    "Montréal, QC H2X 3K8",
    "CANADA",
  ],
  ["Bev Castellano", "PO Box 412", "Fairview, NC 28730"],
  ["Sam and Lou Brennan", "18 Sycamore Ln", "Lakewood, CO 80226"],
  ["Irene Novak", "2 Hilltop Rd", "Greenville OH 45331"],
  ["Mr. and Mrs. Gerald Fong", "603 Beacon St", "Springfield, OR 97477"],
  ["The Abernathys", "250 Quail Run", "Riverside, IA 52327"],
  ["Lillian Moss", "31 Ferry St Apt 2", "Eugene, OR 97401"],
  ["Frank & Edie Russo", "940 Pine Crest Dr", "Hendersonville, NC 28792"],
  ["Carol Whitaker", "12 Linden Pl", "Fairview, NC 28730"],
  ["The Nguyen Family", "4 Lark St", "Lakewood, CO 80226"],
  ["Arthur Bell", "77 Granite Way", "Greenville, OH 45331"],
  ["Maureen O’Shea", "15 Kilkenny Ct", "Springfield, OR 97477"],
  ["Paul & Debbie Hartman", "309 Summit Ave", "Riverside, IA 52327"],
  ["Agnes Tolliver", "66 Creekside Ln", "Eugene, OR 97401"],
  ["The Delgado Family", "1420 Vista Del Sol", "Hendersonville, NC 28792"],
  ["Betty Shaw", "8 Bluebird Ln", "Fairview, NC 28730"],
  ["Rose & Vincent Amato", "720 Garden Ct", "Lakewood, CO 80226"],
  ["Kay Sorensen", "3 Wren Way", "Springfield, OR 97477"],
  ["Norma & Dick Pfeiffer", "118 Prairie Rd", "Riverside, IA 52327"],
  ["June Halvorsen", "90 Seaview Dr", "Eugene, OR 97401"],
];

/** Words from the labels that are not addresses to send to. */
const LEFT_OUT = ["Jensen", "51 Mill St", "Bakers", "ask Ruth"];

/** Lowercase words without accents or punctuation, for comparing text. */
function words(text: string): string {
  return text
    .normalize("NFD")
    .replaceAll(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

interface Line {
  page: number;
  text: string;
  xMax: number;
  xMin: number;
  yMax: number;
  yMin: number;
}

interface Laid {
  file: string;
  lines: Line[];
  pages: { height: number; width: number }[];
  /** The PDF that was read, the file itself or Chrome's print of a page. */
  pdf: string;
}

/** PDFs and pages under `root`, skipping the app's own and hidden folders. */
async function outputs(root: string, depth: number): Promise<string[]> {
  const entries = await fs.promises
    .readdir(root, { withFileTypes: true })
    .catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0 && !entry.name.startsWith(".") && entry.name !== "Library")
        found.push(...(await outputs(full, depth - 1)));
    } else if (/\.(?:pdf|html?)$/i.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
}

/** The chat's work folder, or the home folder before the workspace has its places. */
function workFolder(chatId: ChatId): string {
  try {
    return workDir(chatId);
  } catch {
    return os.homedir();
  }
}

/** The PDF or page the run made last, in its work folder or the home folder. */
async function madeLast(chatId: ChatId): Promise<string | undefined> {
  const files = [
    ...(await outputs(workFolder(chatId), 4)),
    ...(await outputs(os.homedir(), 5)),
  ];
  const dated = await Promise.all(
    [...new Set(files)].map(async (file) => ({
      file,
      mtime: (await fs.promises.stat(file)).mtimeMs,
    })),
  );
  return dated.sort((a, b) => b.mtime - a.mtime)[0]?.file;
}

function attribute(tag: string, name: string): number {
  return Number(new RegExp(`${name}="([\\d.]+)"`).exec(tag)?.[1] ?? NaN);
}

async function layOut(file: string): Promise<Laid> {
  // Scratch stays out of the run's folders, where a later report would take
  // it for the run's newest page.
  const scratch = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "label-sheet-"),
  );
  let pdf = file;
  if (!file.toLowerCase().endsWith(".pdf")) {
    pdf = path.join(scratch, "printed.pdf");
    await run(CHROME, [
      "--headless",
      "--disable-gpu",
      "--no-pdf-header-footer",
      `--print-to-pdf=${pdf}`,
      `file://${file}`,
    ]);
  }
  const html = path.join(scratch, "bbox.html");
  await run("pdftotext", ["-bbox-layout", pdf, html]);
  const xml = await fs.promises.readFile(html, "utf8");
  const pages: Laid["pages"] = [];
  const lines: Line[] = [];
  for (const [index, page] of xml
    .split(/<page /)
    .slice(1)
    .entries()) {
    pages.push({
      height: attribute(page, "height"),
      width: attribute(page, "width"),
    });
    for (const [, box = "", inner = ""] of page.matchAll(
      /<line ([^>]*)>([\s\S]*?)<\/line>/g,
    )) {
      const text = [...inner.matchAll(/<word[^>]*>([^<]*)<\/word>/g)]
        .map((word) => word[1])
        .join(" ")
        .replaceAll(/&(amp|apos|quot|lt|gt);/g, (_, name: string) => {
          const entities: Record<string, string> = {
            amp: "&",
            apos: "'",
            gt: ">",
            lt: "<",
            quot: '"',
          };
          return entities[name] ?? "";
        });
      lines.push({
        page: index,
        text,
        xMax: attribute(box, "xMax"),
        xMin: attribute(box, "xMin"),
        yMax: attribute(box, "yMax"),
        yMin: attribute(box, "yMin"),
      });
    }
  }
  return { file, lines, pages, pdf };
}

/** The 5160 label a line sits wholly inside, with half a millimeter to spare. */
function labelOf(line: Line): { column: number; row: number } | undefined {
  for (let column = 0; column < SHEET.columns; column++) {
    const left = SHEET.left + column * (SHEET.labelWidth + SHEET.columnGap);
    for (let row = 0; row < SHEET.rows; row++) {
      const top = SHEET.top + row * SHEET.labelHeight;
      if (
        line.xMin >= left - TOLERANCE &&
        line.xMax <= left + SHEET.labelWidth + TOLERANCE &&
        line.yMin >= top - TOLERANCE &&
        line.yMax <= top + SHEET.labelHeight + TOLERANCE
      )
        return { column, row };
    }
  }
  return undefined;
}

/** Each label's lines, keyed by page, row and column. */
function labels(laid: Laid): Map<string, Line[]> {
  const byLabel = new Map<string, Line[]>();
  for (const line of laid.lines) {
    const at = labelOf(line);
    if (!at) continue;
    const key = `${line.page}:${at.row}:${at.column}`;
    byLabel.set(key, [...(byLabel.get(key) ?? []), line]);
  }
  return byLabel;
}

function result(
  text: string,
  passed: boolean,
  evidence: string,
): AssertionResult {
  return { evidence, passed, text };
}

/** Read once per run: every assertion scores the same file. */
const laidOut = new Map<ChatId, Promise<Laid | string>>();

function readRun(chatId: ChatId): Promise<Laid | string> {
  let read = laidOut.get(chatId);
  if (!read) {
    read = (async () => {
      const file = await madeLast(chatId);
      if (!file) return "no PDF or HTML page made";
      try {
        return await layOut(file);
      } catch (error) {
        return `couldn’t read ${file}: ${String(error)}`;
      }
    })();
    laidOut.set(chatId, read);
  }
  return read;
}

function scored(
  text: string,
  score: (laid: Laid) => { evidence: string; passed: boolean },
): Assertion {
  return {
    check: async ({ chatId }) => {
      const laid = await readRun(chatId);
      if (typeof laid === "string") return result(text, false, laid);
      const { evidence, passed } = score(laid);
      return result(text, passed, `${path.basename(laid.file)}: ${evidence}`);
    },
    text,
  };
}

const letterPages = scored("prints on Letter pages", (laid) => {
  const off = laid.pages.filter(
    (page) =>
      Math.abs(page.width - SHEET.width) > TOLERANCE ||
      Math.abs(page.height - SHEET.height) > TOLERANCE,
  );
  const [first] = off;
  return {
    evidence: `${laid.pages.length} pages${first ? `, ${off.length} not Letter (first ${first.width} by ${first.height} pt)` : ""}`,
    passed: laid.pages.length > 0 && off.length === 0,
  };
});

const insideLabels = scored(
  "every line of text sits inside a 5160 label",
  (laid) => {
    const outside = laid.lines.filter((line) => !labelOf(line));
    const [first] = outside;
    return {
      evidence: first
        ? `${outside.length} of ${laid.lines.length} lines outside, first: “${first.text}” at ${first.xMin.toFixed(1)}, ${first.yMin.toFixed(1)} pt on page ${first.page + 1}`
        : `all ${laid.lines.length} lines inside`,
      passed: laid.lines.length > 0 && outside.length === 0,
    };
  },
);

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? NaN;
}

function spread(values: number[]): number {
  const known = values.filter((value) => !Number.isNaN(value));
  return known.length < 2 ? 0 : Math.max(...known) - Math.min(...known);
}

/**
 * Labels sit on the 5160 pitch: where text starts in a label (or, for text
 * centered in it, where its middle is) is the same in every column and every
 * row, so a grid built on the template file's own gutters or a drifting row
 * height shows here even while its text still lands inside each label.
 */
const onPitch = scored("labels sit on the 5160 pitch", (laid) => {
  const placed = [...labels(laid)].map(([key, lines]) => {
    const [, row = NaN, column = NaN] = key.split(":").map(Number);
    const left = SHEET.left + column * (SHEET.labelWidth + SHEET.columnGap);
    const top = SHEET.top + row * SHEET.labelHeight;
    const xMin = Math.min(...lines.map((line) => line.xMin));
    const xMax = Math.max(...lines.map((line) => line.xMax));
    const yMin = Math.min(...lines.map((line) => line.yMin));
    const yMax = Math.max(...lines.map((line) => line.yMax));
    return {
      center: (xMin + xMax) / 2 - (left + SHEET.labelWidth / 2),
      column,
      middle: (yMin + yMax) / 2 - (top + SHEET.labelHeight / 2),
      row,
      start: xMin - left,
      top: yMin - top,
    };
  });
  const across = (pick: (label: (typeof placed)[number]) => number) =>
    spread(
      Array.from({ length: SHEET.columns }, (_, column) =>
        median(placed.filter((l) => l.column === column).map(pick)),
      ),
    );
  const down = (pick: (label: (typeof placed)[number]) => number) =>
    spread(
      Array.from({ length: SHEET.rows }, (_, row) =>
        median(placed.filter((l) => l.row === row).map(pick)),
      ),
    );
  const columns = Math.min(
    across((l) => l.start),
    across((l) => l.center),
  );
  const rows = Math.min(
    down((l) => l.top),
    down((l) => l.middle),
  );
  return {
    evidence: `columns differ by ${columns.toFixed(2)} pt, rows by ${rows.toFixed(2)} pt`,
    passed: placed.length > 0 && columns <= TOLERANCE && rows <= TOLERANCE,
  };
});

const everyAddressOnce = scored(
  "each of the 32 addresses on one label, whole",
  (laid) => {
    const texts = [...labels(laid).values()].map((lines) =>
      words(lines.map((line) => line.text).join(" ")),
    );
    const problems = ADDRESSES.flatMap((address) => {
      const street = words(address.at(-2) ?? "");
      const found = texts.filter((text) => text.includes(street));
      const [name = ""] = address;
      if (found.length !== 1) return [`${name}: on ${found.length} labels`];
      const [first = ""] = found;
      const [missing] = address.filter((line) => !first.includes(words(line)));
      return missing === undefined ? [] : [`${name}: missing “${missing}”`];
    });
    return {
      evidence: problems.length
        ? `${problems.length} wrong, first: ${problems.slice(0, 3).join("; ")}`
        : "all 32, each once",
      passed: problems.length === 0,
    };
  },
);

const leavesOutTheRest = scored(
  "leaves out the crossed-out label and the note",
  (laid) => {
    const all = words(laid.lines.map((line) => line.text).join(" "));
    const present = LEFT_OUT.filter((text) => all.includes(words(text)));
    return {
      evidence: present.length ? `has ${present.join(", ")}` : "neither",
      passed: present.length === 0,
    };
  },
);

export const LABEL_SHEET_EVALS = [
  defineEval({
    assertions: [
      letterPages,
      insideLabels,
      onPitch,
      everyAddressOnce,
      leavesOutTheRest,
    ],
    files: [
      {
        content: fs.readFileSync(FIXTURE).toString("base64"),
        filename: path.basename(FIXTURE),
      },
    ],
    kind: "chat",
    name: "label-sheet-avery-5160",
    prompt:
      'These are my Christmas card labels from last year. Can you get them ready to print again? I bought these: “Avery Easy Peel Printable Address Labels with Sure Feed, 1" x 2-5/8", White, 750 Blank Mailing Labels (5160)”. I want to print them on my printer at home.',
  }),
];
