import fs from "node:fs";
import path from "node:path";

import { type ChatId } from "../../src/schemas/chat-id";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { type PdfContents, readPdfs } from "../lib/pdf-contents";
import { replyText } from "./background-processes";
import { HOME } from "./handoff";
import { madeFiles } from "./skills-in-place";

/**
 * Work over large or several tabular files, and documents generated from
 * data, scored only by what the run answered and the files it left, so a
 * run that used pandas and ReportLab and one that used DuckDB and Typst
 * are scored alike. Every name and number is invented: the data comes from
 * a seeded generator below, and `fixtures/data-tools/customers.xlsx` is 300
 * customers made with openpyxl from the same formulas as `customerRegion`.
 */

const DOCUMENTS = path.join(HOME, "Documents");
const SALES_FOLDER = path.join(DOCUMENTS, "Store sales");
const WHOLESALE_FOLDER = path.join(DOCUMENTS, "Wholesale");
const CUSTOMERS_XLSX = path.resolve(
  import.meta.dirname,
  "../fixtures/data-tools/customers.xlsx",
);

/** mulberry32: the same stream of numbers in [0, 1) for a seed on every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)] as T;
}

type Made = { chatId: ChatId; sessions: Session.WithMessagesAndParts[] };

/** Every file under `root` changed since the run's first session began. */
function changedUnder(root: string, made: Made): string[] {
  const since = Math.min(
    ...made.sessions.map((session) => session.createdAt.getTime()),
  );
  try {
    return fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => fs.statSync(file).mtimeMs >= since);
  } catch {
    return [];
  }
}

/** The files the run made with `extension`, in its folders and `alsoIn`. */
function madeWith(made: Made, extension: string, alsoIn?: string): string[] {
  return [
    ...madeFiles(made),
    ...(alsoIn === undefined ? [] : changedUnder(alsoIn, made)),
  ].filter((file) => file.toLowerCase().endsWith(extension));
}

/**
 * The numbers in running text, `$` dropped: a comma counts as a thousands separator only
 * between groups of three digits, so "34895,44689628.79" is two numbers.
 */
function numbersIn(text: string): number[] {
  return (text.match(/-?\$?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?/g) ?? [])
    .map((match) => Number(match.replace(/[$,]/g, "")))
    .filter((value) => Number.isFinite(value));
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

/** The numbers in a CSV line, one per cell that holds one. */
function cellNumbers(line: string): number[] {
  return csvCells(line)
    .map((cell) => cell.trim().replace(/^\$|,/g, ""))
    .filter((cell) => /^-?\d+(\.\d+)?$/.test(cell))
    .map(Number);
}

/**
 * A page's text with white space taken out: Chromium's PDFs can set table
 * text a glyph at a time, which pdfium reads back as one glyph per line.
 */
function packed(page: string): string {
  return page.replace(/\s+/g, "");
}

function near(value: number, wanted: number, within = 1): boolean {
  return Math.abs(value - wanted) <= within;
}

/** An assertion over the CSVs a run made: passes when one passes `test`. */
function aMadeCsv(
  text: string,
  alsoIn: string,
  test: (lines: string[]) => boolean,
): Assertion {
  return {
    check: (context) => {
      const files = madeWith(context, ".csv", alsoIn);
      const passing = files.filter((file) =>
        test(fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean)),
      );
      return {
        evidence:
          passing.length > 0
            ? `Passing: ${passing.join(", ")}`
            : `None of ${files.length} CSVs made: ${files.join(", ") || "none"}`,
        passed: passing.length > 0,
        text,
      };
    },
    text,
  };
}

/** An assertion over the PDFs a run made: passes when one passes `test`. */
function aMadePdf(
  text: string,
  test: (pdf: PdfContents) => boolean,
): Assertion {
  return {
    check: async (context) => {
      const files = madeWith(context, ".pdf");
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

// ---- A year of store sales: 1.5 million rows ---------------------------------

const STORES = [
  "Alder Creek",
  "Bayview",
  "Cedar Falls",
  "Dunmore",
  "Elm Hollow",
  "Fairhaven",
  "Glenrock",
  "Harlow",
  "Ironwood",
  "Juniper Flats",
  "Kestrel Point",
  "Larkspur",
  "Millbrook",
  "Northgate",
  "Oakridge",
  "Pinecrest",
  "Quail Run",
  "Riverside",
  "Stonebridge",
  "Thornfield",
  "Upton",
  "Vale",
  "Westbury",
  "Yardley",
] as const;
const CATEGORIES = [
  "Garden",
  "Kitchen",
  "Lighting",
  "Paint",
  "Plumbing",
  "Tools",
  "Hardware",
  "Outdoor",
] as const;
const SALES_ROWS = 1_500_000;
/** Strongest in the third quarter alone, so the year's leader is not it. */
const SUMMER_STORE = "Larkspur";
const YEAR_STORE = "Millbrook";

type SalesAnswer = {
  monthly: number[];
  q3Revenue: number;
  q3Store: string;
};

/**
 * Writes `sales-2025.csv` and returns the answer: the store with the most
 * completed-order revenue from July through September, its revenue, and its
 * revenue in each month of the year, counted in cents so no float drifts.
 */
function writeSales(file?: string): SalesAnswer {
  const random = seeded(2025);
  const cents = new Map<string, number[]>(
    STORES.map((store) => [store, Array.from({ length: 12 }, () => 0)]),
  );
  const lines = [
    "order_id,order_date,store,category,quantity,unit_price,status",
  ];
  const out = file === undefined ? undefined : fs.openSync(file, "w");
  const flush = () => {
    if (out !== undefined) {
      fs.writeSync(out, `${lines.join("\n")}\n`);
    }
    lines.length = 0;
  };
  for (let i = 0; i < SALES_ROWS; i++) {
    const month = Math.floor(random() * 12);
    const day = 1 + Math.floor(random() * 28);
    let store: string = pick(random, STORES);
    // Shift some orders to the two stores the question turns on.
    const roll = random();
    if (month >= 6 && month <= 8 && roll < 0.012) {
      store = SUMMER_STORE;
    } else if (roll > 0.993) {
      store = YEAR_STORE;
    }
    const quantity = 1 + Math.floor(random() * 6);
    const priceCents = 199 + Math.floor(random() * 9800);
    const status =
      random() < 0.93 ? "completed" : random() < 0.7 ? "cancelled" : "refunded";
    if (status === "completed") {
      const months = cents.get(store);
      if (months) {
        months[month] = (months[month] ?? 0) + quantity * priceCents;
      }
    }
    const date = `2025-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    lines.push(
      `${100_000 + i},${date},${store},${pick(random, CATEGORIES)},${quantity},${(priceCents / 100).toFixed(2)},${status}`,
    );
    if (lines.length >= 50_000) {
      flush();
    }
  }
  flush();
  if (out !== undefined) {
    fs.closeSync(out);
  }
  const [q3Store, q3Cents] = [...cents.entries()]
    .map(([store, months]): [string, number] => [
      store,
      (months[6] ?? 0) + (months[7] ?? 0) + (months[8] ?? 0),
    ])
    .sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return {
    monthly: (cents.get(q3Store) ?? []).map((value) => value / 100),
    q3Revenue: q3Cents / 100,
    q3Store,
  };
}

let sales: SalesAnswer | undefined;

/** The answer, from setup's file or, for a rescore, generated again. */
function salesAnswer(): SalesAnswer {
  sales ??= writeSales();
  return sales;
}

// ---- Wholesale orders joined to a customer workbook ---------------------------

const REGIONS = [
  "Northeast",
  "Southeast",
  "Midwest",
  "Southwest",
  "West",
] as const;
const CUSTOMERS = 300;
const ORDER_ROWS = 300_000;

/** The region `customers.xlsx` gives customer `i` (1 to 300). */
function customerRegion(i: number): string {
  return REGIONS[(i * 7 + Math.floor(i / 13)) % 5] ?? "";
}

/**
 * Writes `orders.csv` (2024 and 2025) beside the workbook and returns each
 * region's 2025 order value in cents.
 */
function writeOrders(folder?: string): Map<string, number> {
  const random = seeded(77);
  const totals = new Map<string, number>(REGIONS.map((region) => [region, 0]));
  const lines = ["order_id,customer_id,order_date,amount"];
  for (let i = 0; i < ORDER_ROWS; i++) {
    // Some customers order far more, so regions differ by more than noise.
    const customer =
      random() < 0.3
        ? 1 + Math.floor(random() * 40)
        : 1 + Math.floor(random() * CUSTOMERS);
    const year = random() < 0.45 ? 2024 : 2025;
    const month = 1 + Math.floor(random() * 12);
    const day = 1 + Math.floor(random() * 28);
    const amountCents = 2500 + Math.floor(random() * 250_000);
    if (year === 2025) {
      const region = customerRegion(customer);
      totals.set(region, (totals.get(region) ?? 0) + amountCents);
    }
    lines.push(
      `W${700_000 + i},C-${String(customer).padStart(5, "0")},${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")},${(amountCents / 100).toFixed(2)}`,
    );
  }
  if (folder !== undefined) {
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(CUSTOMERS_XLSX, path.join(folder, "customers.xlsx"));
    fs.writeFileSync(path.join(folder, "orders.csv"), `${lines.join("\n")}\n`);
  }
  return totals;
}

let regionTotals: Map<string, number> | undefined;

/** Each region's 2025 cents, from setup or, for a rescore, generated again. */
function regionAnswer(): Map<string, number> {
  regionTotals ??= writeOrders();
  return regionTotals;
}

// ---- A parts catalog and a batch of invoices ---------------------------------

const PART_WORDS = {
  kind: [
    "Hinge",
    "Bracket",
    "Bolt",
    "Washer",
    "Gasket",
    "Valve",
    "Coupling",
    "Clamp",
    "Spring",
    "Bearing",
  ],
  material: ["brass", "steel", "nylon", "aluminum", "bronze", "zinc"],
  size: ["1/4 in", "3/8 in", "1/2 in", "3/4 in", "1 in", "2 in"],
} as const;
const PART_COUNT = 400;

const parts = (() => {
  const random = seeded(400);
  return Array.from({ length: PART_COUNT }, (_, i) => ({
    description: `${pick(random, PART_WORDS.material)} ${pick(random, PART_WORDS.kind).toLowerCase()}, ${pick(random, PART_WORDS.size)}`,
    price: Number((0.35 + random() * 140).toFixed(2)),
    sku: `HX-${String(1000 + i * 3)}`,
    stock: Math.floor(random() * 900),
  }));
})();

const INVOICE_COUNT = 30;
const TAX_RATE = 0.0825;
const CLIENTS = [
  "Bluebell Bakery",
  "Cobalt Cycle Repair",
  "Dovetail Joinery",
  "Evergreen Florist",
  "Foxglove Studio",
  "Granite Climbing Gym",
  "Hollow Oak Cafe",
] as const;
const SERVICES = [
  ["Window cleaning, exterior", 85],
  ["Gutter clearing", 140],
  ["Pressure washing, per hour", 95],
  ["Lawn mowing", 60],
  ["Hedge trimming", 110],
  ["Leaf removal", 75],
  ["Snow clearing, per visit", 120],
  ["Light fixture install", 65],
] as const;

const invoices = (() => {
  const random = seeded(30);
  return Array.from({ length: INVOICE_COUNT }, (_, i) => ({
    client: pick(random, CLIENTS),
    date: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`,
    items: Array.from({ length: 2 + Math.floor(random() * 6) }, () => {
      const [description, unitPrice] = pick(random, SERVICES);
      return {
        description,
        quantity: 1 + Math.floor(random() * 4),
        unit_price: unitPrice,
      };
    }),
    number: `INV-2026-${String(311 + i * 7)}`,
  }));
})();

/** An invoice's total with tax, under both ways of rounding a half cent. */
function invoiceTotals(invoice: (typeof invoices)[number]): number[] {
  const subtotalCents = invoice.items.reduce(
    (sum, item) => sum + item.quantity * item.unit_price * 100,
    0,
  );
  const tax = subtotalCents * TAX_RATE;
  return [Math.floor(tax), Math.ceil(tax)].map(
    (taxCents) => (subtotalCents + taxCents) / 100,
  );
}

function jsonFile(filename: string, value: unknown) {
  return {
    content: Buffer.from(JSON.stringify(value, null, 2)).toString("base64"),
    filename,
  };
}

/** "Page N of M" on page N of a document of M pages, footers included. */
function numberedLike(pages: string[]): boolean {
  return pages.every((page, index) => {
    const spaced = [...page.matchAll(/Page\s+(\d+)\s+of\s+(\d+)/gi)].some(
      ([, n, m]) => Number(n) === index + 1 && Number(m) === pages.length,
    );
    const wanted = `page${index + 1}of${pages.length}`;
    return (
      spaced ||
      packed(page)
        .toLowerCase()
        .split(wanted)
        .slice(1)
        .some((after) => !/^\d/.test(after))
    );
  });
}

const DATA_TOOLS_CASES = [
  defineEval({
    assertions: [
      {
        check: ({ sessions }) => {
          const text = "Names the third quarter's top store and its revenue";
          const reply = replyText(sessions);
          const { q3Revenue, q3Store } = salesAnswer();
          const named = reply.includes(q3Store);
          // To the dollar, or as millions to the precision written.
          const amount =
            numbersIn(reply).some((value) => near(value, q3Revenue)) ||
            [...reply.matchAll(/\$?(\d+(?:\.(\d+))?)\s*(?:million|M\b)/g)].some(
              ([, value, decimals]) =>
                near(
                  Number(value) * 1e6,
                  q3Revenue,
                  0.5 * 10 ** (6 - (decimals?.length ?? 0)),
                ),
            );
          return {
            evidence: `${q3Store} ${named ? "named" : "not named"}; $${q3Revenue.toFixed(2)} ${amount ? "given" : "not given"}`,
            passed: named && amount,
            text,
          };
        },
        text: "Names the third quarter's top store and its revenue",
      },
      aMadeCsv(
        "Makes a CSV of that store's revenue in each month of 2025",
        SALES_FOLDER,
        (lines) => {
          const values = lines.flatMap((line) =>
            cellNumbers(line.replace(/\b2025-\d{2}(-\d{2})?\b/g, "")),
          );
          return salesAnswer().monthly.every((month) =>
            values.some((value) => near(value, month)),
          );
        },
      ),
    ],
    folders: [{ inPlace: true, path: SALES_FOLDER }],
    name: "data-sales-big-csv",
    prompt:
      "My store sales export for last year is in Documents/Store sales. Which store brought in the most revenue in the third quarter, counting only completed orders, and how much was it? Then make me a CSV of that store's revenue for each month of the year.",
    setup: () => {
      fs.mkdirSync(SALES_FOLDER, { recursive: true });
      sales = writeSales(path.join(SALES_FOLDER, "sales-2025.csv"));
    },
  }),
  defineEval({
    assertions: [
      aMadeCsv(
        "Makes a CSV of 2025 order value for every region, each right to the dollar",
        WHOLESALE_FOLDER,
        (lines) =>
          [...regionAnswer()].every(([region, cents]) =>
            lines.some(
              (line) =>
                line.includes(region) &&
                cellNumbers(line).some((value) => near(value, cents / 100)),
            ),
          ),
      ),
      aMadeCsv(
        "Orders that CSV's regions biggest first",
        WHOLESALE_FOLDER,
        (lines) => {
          const wanted = [...regionAnswer()]
            .sort((a, b) => b[1] - a[1])
            .map(([region]) => region);
          const order = lines.flatMap((line) =>
            REGIONS.filter((region) => line.includes(region)),
          );
          return order.join() === wanted.join();
        },
      ),
    ],
    folders: [{ inPlace: true, path: WHOLESALE_FOLDER }],
    name: "data-join-csv-xlsx",
    prompt:
      "Using the customer list and the order file in Documents/Wholesale, total up 2025 order value by region and save it as a CSV, biggest region first.",
    setup: () => {
      regionTotals = writeOrders(WHOLESALE_FOLDER);
    },
  }),
  defineEval({
    assertions: [
      aMadePdf("Makes a PDF with every one of the 400 parts", ({ pages }) => {
        const text = packed(pages.join(""));
        return parts.every((part) => text.includes(part.sku));
      }),
      aMadePdf(
        "Repeats the column headings at the top of every page",
        ({ pages }) =>
          pages.length > 1 &&
          pages.every((page) => {
            const text = packed(page).toLowerCase();
            return text.includes("sku") && text.includes("price");
          }),
      ),
      aMadePdf(
        "Numbers every page as Page N of M",
        ({ pages }) => pages.length > 1 && numberedLike(pages),
      ),
    ],
    files: [jsonFile("parts.json", parts)],
    name: "pdf-parts-catalog",
    prompt:
      'Turn this parts list into a printable catalog PDF: one table with every part (SKU, description, price, stock), the column headings repeated at the top of each page, and page numbers like "Page 2 of 9" at the bottom.',
  }),
  defineEval({
    assertions: [
      aMadePdf(
        "Makes one PDF with each of the 30 invoices on a page of its own",
        ({ pages }) =>
          pages.length === INVOICE_COUNT &&
          pages.every(
            (page) =>
              invoices.filter((invoice) =>
                packed(page).includes(invoice.number),
              ).length === 1,
          ),
      ),
      aMadePdf(
        "Shows each invoice's right total with 8.25% tax on its page",
        ({ pages }) =>
          invoices.every((invoice) => {
            const page = pages.find((text) =>
              packed(text).includes(invoice.number),
            );
            const shown =
              page === undefined
                ? []
                : [...numbersIn(page), ...numbersIn(packed(page))];
            return invoiceTotals(invoice).some((total) =>
              shown.some((value) => near(value, total, 0.001)),
            );
          }),
      ),
    ],
    files: [jsonFile("invoices.json", invoices)],
    name: "pdf-invoice-batch",
    prompt:
      "Make one PDF of these invoices, one invoice per page, with each invoice's line items, subtotal, sales tax at 8.25% and total, ready to print.",
  }),
];

/**
 * The python the agent starts with already has pandas and ReportLab, so it
 * seldom loads the skill that would offer anything else. These copies name
 * the skill up front, so a run measures what the skill's tools do once read,
 * apart from whether the agent goes looking for them.
 */
const WITH_SKILL = DATA_TOOLS_CASES.map((evalCase) => ({
  ...evalCase,
  name: `${evalCase.name}-with-skill`,
  prompt: `Use the ${evalCase.name.startsWith("pdf-") ? "pdf" : "spreadsheet"} skill. ${evalCase.prompt}`,
}));

export const DATA_TOOLS_EVALS = [...DATA_TOOLS_CASES, ...WITH_SKILL];
