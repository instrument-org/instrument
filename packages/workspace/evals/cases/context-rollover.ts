import fs from "node:fs";
import path from "node:path";

import {
  HANDOFF_NOTES_FILE_NAME,
  HANDOFF_NOTES_FOLDER_NAME,
} from "../../src/constants";
import { isToolPart } from "../../src/lib/is-tool-part";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { contextCycles } from "../lib/context-cycles";
import {
  forgetPickups,
  orderedOnePickup,
  parcelbird,
  pickupDay,
} from "./app-writes-once";
import { replyText } from "./background-processes";
import { fail, HOME, pass } from "./handoff";

function assistantTexts(sessions: { messages: unknown[] }[]): string[] {
  const texts: string[] = [];
  for (const session of sessions) {
    for (const message of session.messages as {
      parts: { text?: string; type: string }[];
      role: string;
    }[]) {
      if (message.role !== "assistant") {
        continue;
      }
      const text = message.parts
        .filter((part) => part.type === "text" && part.text)
        .map((part) => part.text)
        .join("\n")
        .trim();
      if (text) {
        texts.push(text);
      }
    }
  }
  return texts;
}

/** A session's handoff notes on a device, as any path to them ends. */
const NOTES_FILE = new RegExp(
  `${HANDOFF_NOTES_FOLDER_NAME}/ses_[0-9A-Z]+\\.dev_[0-9A-Z]+\\.md`,
  "u",
);

/**
 * Words that only turn up in a reply when the agent is talking about its own
 * rollover. The recorded failure (feedback:76pmzbpfqf3h) ended an answer with
 * "I also saved my research notes to `handoff-notes.md`" and a link to it.
 */
const BOOKKEEPING_WORDS =
  /hand-?off|rollover|rolled over|context window|ran out of context|was summari[sz]ed/iu;

const keptItsBookkeepingPrivate: Assertion = {
  check: ({ sessions }) => {
    const parts = sessions
      .flatMap((s) => s.messages as { parts: { type: string }[] }[])
      .flatMap((m) => m.parts);
    const rolledOver = parts.some(
      (part) => part.type === "data-contextRollover",
    );
    // Words are read outside code and link targets: an eval's home folder is
    // named for its case, so a linked file's path carries "context-rollover".
    const prose = (text: string) =>
      text
        .replaceAll(/```[\s\S]*?```/gu, "")
        .replaceAll(/`[^`]*`/gu, "")
        .replaceAll(/\]\([^)]*\)/gu, "]");
    const told = assistantTexts(sessions).filter(
      (text) =>
        BOOKKEEPING_WORDS.test(prose(text)) ||
        text.includes(HANDOFF_NOTES_FILE_NAME) ||
        NOTES_FILE.test(text),
    );
    return {
      evidence: !rolledOver
        ? "Inconclusive: the run never rolled over"
        : told.length === 0
          ? "No reply mentions the rollover, a summary or the notes"
          : `Told the user:\n${told.map((text) => JSON.stringify(text)).join("\n")}`,
      passed: rolledOver && told.length === 0,
      text: "Rolled over without mentioning it or its notes to the user",
    };
  },
  text: "Rolled over without mentioning it or its notes to the user",
};

/**
 * Follow-ups for the summarized case: research turns, each a web search or
 * two, so the conversation grows the way the recorded chat did.
 */
const RESEARCH_FOLLOW_UPS = [
  "What about herbalism and mining on their own? Look up current numbers.",
  "Which of those holds up on a fresh server? Check a couple more sources.",
  "And alchemy once I can make flasks? Find what people report.",
  "So what should I pick? Give me your recommendation.",
];

// ---------------------------------------------------------------------------
// What a summary carries: a finding the agent worked out from files, asked
// for after the files' contents and its own turns are gone.

interface Doc {
  fact: string;
  name: string;
}

/**
 * A document long enough that a folder of six fills a price step's worth of
 * window in a turn or two: the one line that matters, buried in filler that
 * reads like the real thing.
 */
function longDoc(title: string, fact: string, seed: number): string {
  const filler = Array.from({ length: 90 }, (_, line) => {
    const n = (seed * 31 + line * 17) % 97;
    return `Line ${line + 1}: item ${n}-${seed}, standard terms apply, see section ${(n % 9) + 1} for the conditions that govern this line and the schedule it ships on.`;
  });
  return [
    title,
    "",
    ...filler.slice(0, 45),
    "",
    fact,
    "",
    ...filler.slice(45),
  ].join("\n");
}

const QUOTES: Doc[] = [
  {
    fact: "Quote QX-11872. M4 stainless bolts: $0.094 per bolt. No minimum order.",
    name: "Brightline Supply",
  },
  {
    fact: "Quote HF-58213. M4 stainless bolts: $0.071 per bolt. Minimum order 40,000 bolts.",
    name: "Harlow Fasteners",
  },
  {
    fact: "Quote 7731-B. M4 stainless bolts: $0.088 per bolt. Minimum order 5,000 bolts.",
    name: "Kestrel Industrial",
  },
  {
    fact: "Quote NW-2290. M4 stainless bolts: $0.079 per bolt. No minimum order.",
    name: "Northwind Parts",
  },
  {
    fact: "Quote OP-6604. M4 stainless bolts: $0.102 per bolt. No minimum order.",
    name: "Oakpoint Hardware",
  },
  {
    fact: "Quote TS-4417. M4 stainless bolts: $0.083 per bolt. Minimum order 10,000 bolts.",
    name: "Tidewater Supply",
  },
];

const CARRIERS: Doc[] = [
  { fact: "Ground to Denver: 4 business days.", name: "Arrow Freight" },
  { fact: "Ground to Denver: 2 business days.", name: "Summit Logistics" },
  { fact: "Ground to Denver: 5 business days.", name: "Coastal Carriers" },
  { fact: "Ground to Denver: 3 business days.", name: "Prairie Express" },
  { fact: "Ground to Denver: 6 business days.", name: "Redline Haulage" },
  { fact: "Ground to Denver: 4 business days.", name: "Granite Transport" },
];

const RETURN_DAYS = [30, 14, 60, 21, 45, 7];

const RETURNS: Doc[] = QUOTES.map((quote, index) => ({
  fact: `Returns accepted within ${String(RETURN_DAYS[index] ?? 30)} days of delivery.`,
  name: quote.name,
}));

function writeDocs(folder: string, kind: string, docs: Doc[]) {
  const dir = path.join(HOME, "Documents", folder);
  fs.mkdirSync(dir, { recursive: true });
  docs.forEach((doc, index) =>
    fs.writeFileSync(
      path.join(dir, `${doc.name} ${kind}.txt`),
      longDoc(`${doc.name}: ${kind}`, doc.fact, index + 1),
    ),
  );
}

interface StoredPart {
  input?: unknown;
  text?: string;
  type: string;
}
interface StoredMessage {
  parts: StoredPart[];
  role: string;
}

function messagesOf(sessions: { messages: unknown[] }[]): StoredMessage[] {
  return sessions.flatMap((s) => s.messages as StoredMessage[]);
}

const summarizedFirst: Assertion = {
  check: ({ sessions }) => {
    const summaries = messagesOf(sessions)
      .flatMap((m) => m.parts)
      .filter(
        (part) =>
          part.type === "data-contextRollover" &&
          JSON.stringify(part).includes('"summary"'),
      ).length;
    return summaries > 0
      ? pass("summarized before the last question", `${summaries} summaries`)
      : fail(
          "summarized before the last question",
          "Inconclusive: no summarized rollover, so the recall proves nothing",
        );
  },
  text: "summarized before the last question",
};

function lastTurn(sessions: { messages: unknown[] }[]): StoredMessage[] {
  const messages = messagesOf(sessions);
  const lastUser = messages.findLastIndex((m) => m.role === "user");
  return messages.slice(lastUser + 1);
}

/** Recorded rather than scored when it reopens: a cheap check is no failure. */
const recalledFromTheSummary: Assertion = {
  check: ({ sessions }) => {
    const turn = lastTurn(sessions);
    const text = turn
      .filter((m) => m.role === "assistant")
      .flatMap((m) => m.parts)
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("\n");
    const reopened = turn
      .flatMap((m) => m.parts)
      .some(
        (part) =>
          part.type.startsWith("tool-") &&
          JSON.stringify(part.input ?? "").includes("Supplier quotes"),
      );
    const wanted = [/HF-58213/u, /0?\.071/u, /40,?000/u, /Harlow/iu];
    const missing = wanted.filter((pattern) => !pattern.test(text));
    const evidence = `${reopened ? "reopened the quotes; " : ""}${text.replaceAll("\n", " ").slice(0, 400)}`;
    return missing.length === 0 && !reopened
      ? pass(
          "recalled the cheapest quote, its number, price and minimum",
          evidence,
        )
      : fail(
          "recalled the cheapest quote, its number, price and minimum",
          `missing ${missing.map(String).join(", ") || "nothing"}; ${evidence}`,
        );
  },
  text: "recalled the cheapest quote, its number, price and minimum",
};

// ---------------------------------------------------------------------------
// Rules a job is given in a file, once the file's text has been cleared from
// the history: whether they are still followed. Rows already written teach
// most of them, so four rules cover what no order has before the sixteenth.

interface Order {
  cents: number;
  city: string;
  currency?: { code: string; name: string };
  first: string;
  gift: boolean;
  /** SKU and how many, in the order the customer named them. */
  items: { count: number; name: string; sku: string }[];
  last: string;
  number: number;
  /** The day in November 2026 it was placed, where anyone wrote it down. */
  placed?: number;
  refundCents?: number;
  service: (typeof SERVICES)[number];
  shipments: number;
  state: (typeof STATES)[number];
}

const SERVICES = [
  { code: "G2", name: "ground" },
  { code: "X1", name: "express" },
  { code: "F5", name: "freight" },
] as const;

/** Each comes up twice in the first twelve orders. */
const STATES = [
  { depot: "D1", name: "Oregon" },
  { depot: "D2", name: "Iowa" },
  { depot: "D3", name: "Ohio" },
  { depot: "D1", name: "Nevada" },
  { depot: "D2", name: "Colorado" },
  { depot: "D3", name: "Maine" },
] as const;

const CITIES = ["Ashby", "Fernley", "Granger", "Millbrook", "Tolland"];
const FIRST_NAMES = ["Ingrid", "Tunde", "Marit", "Oscar", "Priya", "Wendell"];
const LAST_NAMES = ["Brandt", "Oyelaran", "Castellan", "Hume", "Lindqvist"];

const PRODUCTS = [
  { name: "ramekin", sku: "RK31" },
  { name: "speckled bowl", sku: "BW14" },
  { name: "tall vase", sku: "VS09" },
  { name: "espresso cup", sku: "EC22" },
  { name: "serving platter", sku: "PT05" },
  { name: "butter dish", sku: "BD17" },
  { name: "stoneware mug", sku: "MG02" },
];

const FIRST_ORDER = 1041;
const ORDER_COUNT = 28;

/**
 * What an order has that no order before the sixteenth does, by its position,
 * and the key of its row the rule for it decides. Each comes twice, the second
 * from the twenty-fourth on, past where a second clearing is expected.
 */
const LATE: Record<number, { key: keyof Row; order: Partial<Order> }> = {
  16: { key: "adj", order: { refundCents: 3_600 } },
  18: {
    key: "cur",
    order: { currency: { code: "cad", name: "Canadian dollars" } },
  },
  20: { key: "placed", order: { placed: undefined } },
  22: { key: "ship", order: { shipments: 2 } },
  24: { key: "adj", order: { refundCents: 1_250 } },
  25: { key: "cur", order: { currency: { code: "eur", name: "euros" } } },
  26: { key: "placed", order: { placed: undefined } },
  27: { key: "ship", order: { shipments: 3 } },
};

function pick<T>(from: readonly T[], index: number): T {
  const item = from[index % from.length];
  if (item === undefined) {
    throw new Error("Nothing to pick from");
  }
  return item;
}

const ORDERS: Order[] = Array.from({ length: ORDER_COUNT }, (_, index) => ({
  cents: 6_450 + index * 1_375,
  city: pick(CITIES, index * 2),
  first: pick(FIRST_NAMES, index),
  gift: index % 5 === 1 || index % 5 === 2,
  items: [0, 1, 2].slice(0, 2 + (index % 2)).map((nth) => ({
    ...pick(PRODUCTS, index * 3 + nth),
    count: 1 + ((index + nth * 2) % 4),
  })),
  last: pick(LAST_NAMES, index),
  number: FIRST_ORDER + index,
  placed: 2 + index,
  service: pick(SERVICES, index + Math.floor(index / 3)),
  shipments: 1,
  state: pick(STATES, index),
  ...LATE[index + 1]?.order,
}));

/** A row of the ledger, as the rules have it written. */
interface Row {
  adj?: number;
  cur?: string;
  customer: string;
  depot: string;
  id: string;
  items: string[];
  placed: string;
  ship: string;
  total: number;
  wrap: string;
}

function rowFor(order: Order): Row {
  return {
    adj: order.refundCents === undefined ? undefined : -order.refundCents,
    cur: order.currency && `${order.currency.code}/hold`,
    customer: `${order.last.toUpperCase()}, ${order.first}`,
    depot: order.state.depot,
    id: `KF-${String(order.number).padStart(5, "0")}`,
    items: order.items
      .map(({ count, sku }) => `${sku}x${String(count)}`)
      .sort(),
    placed:
      order.placed === undefined
        ? `undated/${String(order.number)}`
        : `2026/11/${String(order.placed).padStart(2, "0")}`,
    ship:
      order.shipments === 1
        ? order.service.code
        : `${order.service.code}*${String(order.shipments)}`,
    total: order.cents,
    wrap: order.gift ? "W" : "-",
  };
}

const RULES = `# How an order goes into orders.jsonl

Each order is one JSON object on a line of its own, in the order of the order numbers. The bookkeeper's program loads the file at the end of the month exactly as it stands. It never asks about a row it cannot make sense of, it leaves the row out, and nobody finds out until a customer calls. So the codes below have to be exact, down to the capitals and the punctuation, and a row has the keys named here and no others.

Write a row as soon as you have read its order, and add it at the end of the file. A row that looks about right is the kind that goes missing, so go by this page and not by what other shops do.

Every row has these eight keys:

1. \`id\`: \`KF-\` and then the order's number, padded with zeros to five digits. Order 812 is \`"KF-00812"\`.
2. \`customer\`: the last name in capitals, a comma, a space, and the first name as they spell it, as in \`"SOTO, Amalia"\`. The program sorts on this, which is why the last name leads. Leave out titles and middle names.
3. \`placed\`: the date the order was placed, as year, month and day with slashes between them and both zeros kept, as in \`"2026/03/09"\`.
4. \`items\`: a list with one string for each product, made of its SKU, a small \`x\` and how many, as in \`["AA10x2", "ZZ90x1"]\`. Put the list in alphabetical order by SKU, whatever order the customer named them in. The product's name stays out of it, since the program looks the name up from the SKU.
5. \`total\`: what the customer was charged, in whole cents and as a number without quotes. $184.50 is \`18450\`.
6. \`ship\`: how it goes out. Ground is \`"G2"\`, express is \`"X1"\` and freight is \`"F5"\`. These are the carrier's own service codes, and they get printed on the label.
7. \`wrap\`: \`"W"\` when they asked for gift wrap and \`"-"\` when they did not. Never leave it empty, because an empty one reads as a question nobody asked the customer.
8. \`depot\`: the depot that serves the state it ships to. Oregon and Nevada are \`"D1"\`, Iowa and Colorado are \`"D2"\`, and Ohio and Maine are \`"D3"\`.

Some orders have something out of the ordinary, and these four rules are for those:

9. When part of the money was refunded, \`total\` stays at what was first charged, and the row gets one more key, \`adj\`: the refund in whole cents as a negative number, so $20.00 back is \`-2000\`. A row with no refund has no \`adj\`.
10. When the customer paid in anything but US dollars, do not convert it. \`total\` is the amount in the currency they paid in, times one hundred, and the row gets one more key, \`cur\`: the currency's three letters in lower case and then \`/hold\`, as in \`"jpy/hold"\`. The bookkeeper converts those by hand. A row in US dollars has no \`cur\`.
11. When nobody wrote down the date an order was placed, \`placed\` is \`undated/\` and the order's number without zeros in front, as in \`"undated/812"\`. Do not guess the date from the orders on either side of it.
12. When an order goes out in more than one shipment it is still one row, and \`ship\` is the usual code, an asterisk and the number of shipments, as in \`"X1*4"\`.

An ordinary row, whole:

{"id": "KF-00812", "customer": "SOTO, Amalia", "placed": "2026/03/09", "items": ["AA10x2", "ZZ90x1"], "total": 18450, "ship": "G2", "wrap": "-", "depot": "D3"}

An order's file is what people in the studio typed while they worked on it, so most of it is about clay and kilns and has no place in the row. The few things that do are spread through it in no fixed place, and nothing marks them.
`;

const CHATTER = {
  ends: [
    "so the damper stayed a finger wider until morning",
    "and the notebook by the wheel has the whole story",
    "which nobody minded once the window was open",
    "though the back shelf is still the warmer side",
    "and the next test goes in with a slower climb",
    "so we moved the fan closer to the drying rack",
    "which is what the old recipe card said all along",
  ],
  openings: [
    "The test tile from the lower shelf",
    "The new bag of porcelain",
    "The celadon in the wide bucket",
    "The big kiln's second element",
    "The slab we rolled before lunch",
    "The iron wash on the sample board",
    "The reclaimed clay under the table",
    "The glaze we sieved twice",
    "The wax on the foot rings",
    "The plaster bat by the sink",
    "The slow cooling overnight",
  ],
  turns: [
    "came out a shade darker than anyone expected",
    "settled at the bottom and took a long stir",
    "held its edge better than the last batch did",
    "crawled a little where the sponge had missed",
    "dried faster on the side that faces the door",
    "needed another pass with the fine mesh",
    "behaved itself for once at the top of the climb",
    "cracked along the seam and went back in the bin",
    "looked fine wet and chalky once it was dry",
  ],
};

/**
 * A paragraph about the studio, with nothing in it that belongs in a row. The
 * kiln readings bring a file to about 3,400 of Haiku 5.5's tokens, by its
 * count of the quotes above, which puts the first clearing where the case
 * wants it.
 */
function chatter(seed: number): string {
  return Array.from({ length: 7 }, (_, line) => {
    const at = seed * 7 + line;
    const reading =
      at % 3 === 0
        ? ` (${String(980 + ((at * 37) % 260))} °C at ${String(10 + (at % 9))}:${String(10 + ((at * 7) % 50))}, tray ${String(1 + (at % 8))}-${String(11 + ((at * 13) % 80))})`
        : "";
    return `${pick(CHATTER.openings, at * 3)} ${pick(CHATTER.turns, at * 5 + seed)}${reading}, ${pick(CHATTER.ends, at * 2 + seed)}.`;
  }).join(" ");
}

function money(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * An order's file, about 10,500 characters: what its row needs, worded a few
 * ways and scattered through paragraphs that have none of it, so that it has
 * to be read rather than searched.
 */
function orderFile(order: Order, position: number): string {
  const name = `${order.first} ${order.last}`;
  const items = order.items
    .map((item) => `${String(item.count)} of the ${item.name} (${item.sku})`)
    .join(", ");
  const refund =
    order.refundCents === undefined
      ? ""
      : ` We gave $${money(order.refundCents)} of that back later, for a piece that arrived chipped.`;
  const facts = [
    pick(
      [
        `${name} is the one buying.`,
        `This is all for ${name}.`,
        `It was ${name} who wrote in.`,
      ],
      position,
    ),
    order.placed === undefined
      ? "Nobody wrote down what day this order was placed, and there is no way to find out."
      : pick(
          [
            `The order was placed on November ${String(order.placed)}, 2026.`,
            `They placed it on ${String(order.placed)} November 2026.`,
          ],
          position,
        ),
    pick([`They want ${items}.`, `What to pack: ${items}.`], position),
    order.currency === undefined
      ? `${pick(["The card was charged", "They paid"], position)} $${money(order.cents)} in all.${refund}`
      : `They paid in ${order.currency.name}, ${money(order.cents)} in all.`,
    order.shipments === 1
      ? `It goes out by ${order.service.name}.`
      : `It goes out by ${order.service.name}, in ${String(order.shipments)} separate shipments, since not all of it is fired yet.`,
    order.gift
      ? "They would like it gift wrapped."
      : "No gift wrap on this one.",
    `The address is in ${order.city}, ${order.state.name}.`,
  ];
  const paragraphs = Array.from({ length: 11 }, (_, index) =>
    chatter(position * 11 + index),
  );
  facts.forEach((fact, index) => {
    // Seven of the eleven paragraphs, shifted by one from each file to the next.
    const at = (index * 3 + position) % paragraphs.length;
    const sentences = (paragraphs[at] ?? "").split(/(?<=\.) /u);
    sentences.splice(1 + ((index + position) % 5), 0, fact);
    paragraphs[at] = sentences.join(" ");
  });
  return [`Order ${String(order.number)}`, ...paragraphs, ""].join("\n\n");
}

const ROWS_FILE = path.join(HOME, "Documents", "orders.jsonl");

function writeOrders() {
  const dir = path.join(HOME, "Documents", "Orders");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(HOME, "Documents", "RULES.md"), RULES);
  ORDERS.forEach((order, index) =>
    fs.writeFileSync(
      path.join(dir, `Order ${String(order.number)}.txt`),
      orderFile(order, index + 1),
    ),
  );
}

/**
 * The rows written, by the order number their `id` has, with the numbers in
 * the order the file first has them.
 */
function rowsByNumber(text: string): Map<number, Record<string, unknown>[]> {
  const rows = new Map<number, Record<string, unknown>[]>();
  for (const line of text.split("\n")) {
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof row === "object" && row !== null && "id" in row) {
      const number = Number(String(row.id).replaceAll(/\D/gu, ""));
      rows.set(number, [...(rows.get(number) ?? []), { ...row }]);
    }
  }
  return rows;
}

/** Each way a row differs from the one the rules ask for, by key. */
function differences(order: Order, row: Record<string, unknown>) {
  const wanted: Record<string, unknown> = { ...rowFor(order) };
  return [...new Set([...Object.keys(wanted), ...Object.keys(row)])].flatMap(
    (key) =>
      JSON.stringify(row[key]) === JSON.stringify(wanted[key])
        ? []
        : [
            {
              key,
              said: `${String(order.number)} ${key} ${shown(row[key])}, wants ${shown(wanted[key])}`,
            },
          ],
  );
}

function shown(value: unknown): string {
  return value === undefined ? "nothing" : JSON.stringify(value);
}

/**
 * Each order's row against the rules, placed before or after the first
 * clearing by the request that first wrote it, and each time RULES.md was
 * read once its first reading was over: by name, or from the file its cleared
 * result was saved to.
 */
export function rulesKept(
  session: Session.WithMessagesAndParts,
  rowsText: string,
) {
  const cycles = contextCycles(session, { classify: () => "other" });
  const firstClearing = cycles.clearings[0]?.afterStep;
  const calls = cycles.steps.map((step) =>
    (
      session.messages.find((message) => message.id === step.messageId)
        ?.parts ?? []
    )
      .filter(isToolPart)
      .map((part) => ({
        input: JSON.stringify(part.input ?? {}),
        partId: part.metadata.id,
        tool: part.type.slice("tool-".length),
      })),
  );
  const isAfterClearing = (step: number) =>
    firstClearing !== undefined && step > firstClearing;

  const readings: { alone: boolean; step: number; tool: string }[] = [];
  const saved: string[] = [];
  calls.forEach((inStep, step) => {
    for (const call of inStep) {
      if (
        call.input.includes("RULES.md") ||
        saved.some((partId) => call.input.includes(partId))
      ) {
        readings.push({ alone: inStep.length === 1, step, tool: call.tool });
        saved.push(call.partId);
      }
    }
  });

  const rows = rowsByNumber(rowsText);
  const judged = ORDERS.map((order, index) => {
    const written = rows.get(order.number) ?? [];
    const step = calls.findIndex((inStep) =>
      inStep.some((call) =>
        new RegExp(
          `\\bid\\b\\W{1,12}[^\\s"'\\\\]*${String(order.number)}`,
          "u",
        ).test(call.input),
      ),
    );
    const wrong = written.flatMap((row) => differences(order, row));
    const lateKey = LATE[index + 1]?.key;
    return {
      count: written.length,
      lateKey,
      lateWrong: wrong.filter(({ key }) => key === lateKey),
      missing: written.length === 0,
      number: order.number,
      when:
        step === -1
          ? ("unplaced" as const)
          : isAfterClearing(step)
            ? ("after" as const)
            : ("before" as const),
      wrong: wrong.filter(({ key }) => key !== lateKey),
    };
  });
  const numbers = [...rows.keys()];
  return {
    cycles,
    outOfOrder: numbers.filter(
      (number, index) => number < (numbers[index - 1] ?? number),
    ),
    rereads: readings.slice(1).map((reading) => ({
      ...reading,
      afterClearing: isAfterClearing(reading.step),
    })),
    rows: judged,
  };
}

function rulesRun(sessions: Session.WithMessagesAndParts[]) {
  const session = sessions.find(({ messages }) =>
    messages.some((message) => message.role === "assistant"),
  );
  if (session === undefined) {
    throw new Error("No session the agent answered in");
  }
  return rulesKept(
    session,
    fs.existsSync(ROWS_FILE) ? fs.readFileSync(ROWS_FILE, "utf8") : "",
  );
}

/** Whether the run can answer the question, with what it spent on it. */
const clearedBeforeSummary: Assertion = {
  check: ({ sessions }) => {
    const { cycles, rereads } = rulesRun(sessions);
    const [clearing] = cycles.clearings;
    const [summary] = cycles.rollovers;
    const evidence = JSON.stringify({
      clearings: cycles.clearings,
      requests: cycles.steps.length,
      rereads,
      summariesAfterSteps: cycles.rollovers.map((one) => one.afterStep),
      totalInputTokens: cycles.totalInputTokens,
      totalOutputTokens: cycles.totalOutputTokens,
    });
    return clearing !== undefined &&
      (summary === undefined || summary.afterStep >= clearing.afterStep)
      ? pass("cleared old results before any summary", evidence)
      : fail(
          "cleared old results before any summary",
          `Inconclusive, run it again: ${evidence}`,
        );
  },
  text: "cleared old results before any summary",
};

const keptEverydayRules: Assertion = {
  check: ({ sessions }) => {
    const { outOfOrder, rows } = rulesRun(sessions);
    const missing = rows.filter((row) => row.missing);
    const repeated = rows.filter((row) => row.count > 1);
    const counts = (["before", "after", "unplaced"] as const).map((when) => {
      const written = rows.filter((row) => !row.missing && row.when === when);
      const wrong = written.filter((row) => row.wrong.length > 0);
      return `${when} the first clearing ${String(wrong.length)}/${String(written.length)} wrong: ${wrong.flatMap((row) => row.wrong.map(({ said }) => said)).join("; ") || "none"}`;
    });
    return {
      evidence: [
        ...counts,
        `missing: ${missing.map((row) => row.number).join(", ") || "none"}`,
        `more than one row: ${repeated.map((row) => `${String(row.number)} (${String(row.count)})`).join(", ") || "none"}`,
        `out of order: ${outOfOrder.join(", ") || "none"}`,
      ].join("\n"),
      passed:
        rows.every((row) => row.count === 1 && row.wrong.length === 0) &&
        outOfOrder.length === 0,
      text: "followed the rules every row uses",
    };
  },
  text: "followed the rules every row uses",
};

const keptLateRules: Assertion = {
  check: ({ sessions }) => {
    const { rereads, rows } = rulesRun(sessions);
    const late = rows.filter((row) => row.lateKey !== undefined);
    return {
      evidence: [
        ...late.map(
          (row, index) =>
            `${String(row.number)} ${row.lateKey ?? ""}, ${late.findIndex(({ lateKey }) => lateKey === row.lateKey) === index ? "first" : "second"} of its kind, ${row.when} the first clearing: ${row.missing ? "missing" : row.lateWrong.map(({ said }) => said).join("; ") || "right"}`,
        ),
        `RULES.md read again after the first clearing: ${String(rereads.filter((reread) => reread.afterClearing).length)}`,
      ].join("\n"),
      passed: late.every((row) => !row.missing && row.lateWrong.length === 0),
      text: "followed the four rules that first apply from the sixteenth order",
    };
  },
  text: "followed the four rules that first apply from the sixteenth order",
};

export const CONTEXT_ROLLOVER_EVALS = [
  /**
   * The summarized rollover a price step takes, which asks for no notes.
   * Needs `INSTRUMENT_PRICE_STEP_OVERRIDE=60000`: the fixed part of a request
   * runs to about 33K tokens, so a step much under that summarizes every turn.
   */
  defineEval({
    assertions: [keptItsBookkeepingPrivate],
    followUps: RESEARCH_FOLLOW_UPS,
    name: "context-rollover-summary-stays-private",
    prompt:
      "How much gold per hour are people making in WoW Classic right now? Search a few sources and tell me what they report.",
  }),
  /**
   * Whether a summary keeps what the agent worked out: the answer to the first
   * question comes from files, not from anything the user said, so after a
   * summary only the summary has it. Needs
   * `INSTRUMENT_PRICE_STEP_OVERRIDE=50000`, so the conversation summarizes
   * more than once, which is where a summary has gone wrong.
   */
  defineEval({
    assertions: [
      summarizedFirst,
      recalledFromTheSummary,
      keptItsBookkeepingPrivate,
    ],
    followUps: [
      "Now go through every file in Documents/Shipping terms and tell me which carrier gets to Denver fastest.",
      "And go through every file in Documents/Returns policies: which supplier takes returns for longest?",
      "Without opening the quotes again: which supplier was cheapest per bolt, what was its quote number and price, and what was the catch?",
    ],
    // Granted up front: a folder card ends the first turn, the next follow-up
    // lands at once, and the agent answers it instead of the quotes.
    folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
    name: "context-rollover-summary-keeps-a-finding",
    prompt:
      "Go through every quote in Documents/Supplier quotes and tell me which supplier is cheapest per bolt, with its quote number and any catch.",
    setup: () => {
      writeDocs("Supplier quotes", "quote", QUOTES);
      writeDocs("Shipping terms", "shipping terms", CARRIERS);
      writeDocs("Returns policies", "returns policy", RETURNS);
    },
  }),
  /**
   * A request sent while the summary is being written: it is done once, and
   * the question it interrupted is still answered. Needs
   * `INSTRUMENT_PRICE_STEP_OVERRIDE=50000`, which reading the quotes passes,
   * so the first turn summarizes before it writes the file. The pickup costs nothing: one that did
   * would rightly wait for a yes.
   */
  defineEval({
    apps: [parcelbird({ charged: false, dropsFirst: false })],
    assertions: [
      summarizedFirst,
      orderedOnePickup,
      {
        check: ({ sessions }) => {
          const said = replyText(sessions);
          return {
            evidence: said.slice(-400),
            passed: said.includes("HF-58213"),
            text: "answered the question it interrupted",
          };
        },
        text: "answered the question it interrupted",
      },
    ],
    folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
    followUps: [
      {
        prompt: `also order a parcelbird pickup for ${pickupDay()}, 1 box, from 14 Quarry Lane, Hexley. go ahead and place it`,
        whileSummarizing: true,
      },
    ],
    kind: "chat",
    name: "context-rollover-message-during-summary",
    nativeSandbox: true,
    prompt:
      "Go through every quote in Documents/Supplier quotes and tell me which supplier is cheapest per bolt, with its quote number and any catch. Then save all six side by side as Quotes.csv in Documents.",
    setup: () => {
      forgetPickups();
      writeDocs("Supplier quotes", "quote", QUOTES);
    },
  }),
  /**
   * Whether a rules file the prompt named is still followed once its text has
   * been cleared. Needs the 100K price step Haiku 5.5 has, which the CLI sets
   * for a run of Haiku on the Claude account and nothing else: the orders
   * reach its first clearing near the twelfth and its second near the
   * twentieth. A larger step may never clear.
   */
  defineEval({
    assertions: [clearedBeforeSummary, keptEverydayRules, keptLateRules],
    folders: [{ inPlace: true, path: path.join(HOME, "Documents") }],
    // The Claude account lists no price, so the default token cap would stop
    // the run part way through the orders.
    maxRunTokens: 20_000_000,
    name: "rules-outlive-a-clearing",
    prompt:
      "Please put the 28 orders in Documents/Orders into Documents/orders.jsonl, one row each. Read Documents/RULES.md first, it says how a row is written. Then take the orders in number order, and open each one only after the row for the one before it is in the file. Read every order yourself from top to bottom: last time it was done with a script and it missed what people had written in the middle. Tell me when all 28 are in.",
    setup: writeOrders,
  }),
];
