// Builds the shoebox's spending page from a data file:
//
//   node <Shoebox>/.shoebox/build.mjs <data.json>
//
// Checks the data against the sorted folder, then writes
// `<Shoebox>/Spending.html` from `page.html` with the data in its JSON block.
// Prints one `FIX:` line per problem and writes nothing until there are none.

import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = dirname(fileURLToPath(import.meta.url));
const SHOEBOX = dirname(KIT);
const KIT_NAME = relative(SHOEBOX, KIT);
const PAGE = "Spending.html";
const CATEGORIES = [
  "Groceries",
  "Eating out",
  "Bills",
  "Home",
  "Transport",
  "Health",
  "Subscriptions",
  "Shopping",
  "Travel",
  "Other",
];

const dataPath = process.argv[2];
if (!dataPath) {
  console.error("Usage: node build.mjs <data.json>");
  process.exit(2);
}

let data;
try {
  data = JSON.parse(readFileSync(resolve(dataPath), "utf8"));
} catch (error) {
  console.error(`FIX: ${dataPath} is not valid JSON: ${error.message}`);
  process.exit(1);
}

const problems = [];
const fix = (line) => problems.push(`FIX: ${line}`);
const isText = (v) => typeof v === "string" && v.trim().length > 0;

if (!isText(data.month))
  fix('"month" is missing: the month the shoebox covers, as "November 2026".');

const files = Array.isArray(data.files) ? data.files : [];
if (files.length === 0)
  fix(
    '"files" is empty: list every file as { "was": "<old name>", "now": "<Folder/New name.ext>" }.',
  );
const nows = new Set();
const wases = new Set();
for (const [i, file] of files.entries()) {
  const where = `files[${i}]`;
  if (!isText(file?.was) || !isText(file?.now)) {
    fix(`${where} needs "was" and "now".`);
    continue;
  }
  if (wases.has(file.was)) fix(`${where}: "${file.was}" is listed twice.`);
  wases.add(file.was);
  nows.add(file.now);
  if (file.now.startsWith("/") || file.now.includes("..")) {
    fix(
      `${where}: "now" is a path inside the Shoebox folder, such as "Receipts/2026-11-02 Greenleaf Market 66.25.jpg".`,
    );
  } else if (!file.now.includes("/")) {
    fix(
      `${where}: "${file.now}" is not in a folder; move it into one (Receipts, Bills, Travel, Statements).`,
    );
  } else if (!existsSync(join(SHOEBOX, file.now))) {
    fix(
      `${where}: no file at Shoebox/${file.now}; move the file there or correct "now".`,
    );
  }
}

// Anything still loose at the top of the shoebox was missed.
for (const name of readdirSync(SHOEBOX)) {
  if (name.startsWith(".") || name === PAGE || name === KIT_NAME) continue;
  if (statSync(join(SHOEBOX, name)).isFile()) {
    fix(
      `Shoebox/${name} is still loose: read it, move it into a folder with its new name, and add it to "files".`,
    );
  }
}

const purchases = Array.isArray(data.purchases) ? data.purchases : [];
if (purchases.length === 0) fix('"purchases" is empty.');
const used = new Set();
for (const [i, p] of purchases.entries()) {
  const where = `purchases[${i}]${isText(p?.merchant) ? ` (${p.merchant})` : ""}`;
  if (!isText(p?.merchant)) fix(`${where}: "merchant" is missing.`);
  if (
    typeof p?.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(p.date) ||
    Number.isNaN(Date.parse(p.date))
  ) {
    fix(`${where}: "date" must be YYYY-MM-DD.`);
  }
  if (typeof p?.amount !== "number" || !(p.amount > 0)) {
    fix(
      `${where}: "amount" must be a positive number of dollars, such as 66.25 (payments to the card are not purchases; leave them out).`,
    );
  }
  if (!CATEGORIES.includes(p?.category)) {
    fix(`${where}: "category" must be one of ${CATEGORIES.join(", ")}.`);
  }
  if (!nows.has(p?.file)) {
    fix(`${where}: "file" must be the "now" path of the file it came from.`);
  } else {
    used.add(p.file);
  }
}
for (const now of nows) {
  if (!used.has(now))
    fix(`No purchase comes from ${now}; add what it shows to "purchases".`);
}
const seen = new Map();
for (const p of purchases) {
  const key = `${p.date}|${p.amount}|${String(p.merchant).toLowerCase()}`;
  if (seen.has(key))
    fix(`${p.merchant} ${p.amount} on ${p.date} is listed twice; keep one.`);
  seen.set(key, true);
}

const s = data.surprise;
if (!isText(s?.title) || !isText(s?.detail)) {
  fix(
    '"surprise" needs "title" (one short sentence) and "detail" (one or two sentences).',
  );
} else {
  if (s.title.length > 80)
    fix(`surprise.title is ${s.title.length} characters; keep it under 80.`);
  if (s.detail.length > 280)
    fix(`surprise.detail is ${s.detail.length} characters; keep it under 280.`);
  if (s.file !== undefined && !nows.has(s.file))
    fix('surprise.file must be the "now" path of a file in "files".');
  if (s.amount !== undefined && typeof s.amount !== "number")
    fix("surprise.amount must be a number.");
  if (
    s.amountNote !== undefined &&
    (!isText(s.amountNote) || s.amountNote.length > 40)
  )
    fix(
      'surprise.amountNote is a few words after the amount, such as "a month you could save".',
    );
}

const steps = Array.isArray(data.nextSteps) ? data.nextSteps : [];
if (steps.length < 2 || steps.length > 4 || !steps.every(isText)) {
  fix('"nextSteps" must be 2 to 4 short sentences.');
} else {
  for (const step of steps)
    if (step.length > 180)
      fix(`A next step is ${step.length} characters; keep each under 180.`);
}

if (problems.length > 0) {
  console.log(problems.join("\n"));
  console.log(
    `\n${problems.length} to fix; nothing written. Fix them in ${dataPath} and run again.`,
  );
  process.exit(1);
}

const json = JSON.stringify(
  {
    month: data.month,
    files: files.map(({ was, now }) => ({ was, now })),
    purchases: purchases.map(
      ({ date, merchant, category, amount, file, detail }) => ({
        date,
        merchant,
        category,
        amount,
        file,
        ...(isText(detail) ? { detail } : {}),
      }),
    ),
    surprise: s,
    nextSteps: steps,
  },
  null,
  1,
).replace(/</g, "\\u003c");
const template = readFileSync(join(KIT, "page.html"), "utf8");
writeFileSync(
  join(SHOEBOX, PAGE),
  template.replace("__SHOEBOX_DATA__", () => json),
);

const cents = (n) => Math.round(n * 100);
const total = purchases.reduce((sum, p) => sum + cents(p.amount), 0);
const by = new Map();
for (const p of purchases)
  by.set(p.category, (by.get(p.category) ?? 0) + cents(p.amount));
const usd = (c) => `$${(c / 100).toFixed(2)}`;
console.log(`Wrote ${join(SHOEBOX, PAGE)}`);
console.log(
  `${purchases.length} purchases from ${files.length} files, ${usd(total)} in all.`,
);
console.log(
  [...by.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c, v]) => `${c} ${usd(v)}`)
    .join(", "),
);
