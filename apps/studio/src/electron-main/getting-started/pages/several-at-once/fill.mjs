// Fills template.html with a comparison's data and writes the page.
//
//   node fill.mjs <data.json> <page.html>
//
// <data.json> has the page's title, subtitle and verdict, and its `items`:
// each an object, or the path of a JSON file holding one (as a task writes
// it). Paths resolve from the current folder, then from the data file's.
// Prints the page's path, or what is wrong and exits 1.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [dataPath, outPath] = process.argv.slice(2);
if (!dataPath || !outPath) {
  console.error("Usage: node fill.mjs <data.json> <page.html>");
  process.exit(1);
}

const problems = [];
const notes = [];

function readJson(path, what) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    problems.push(`${what} (${path}) is not valid JSON: ${error.message}`);
    return undefined;
  }
}

const data = readJson(resolve(dataPath), "The data file") ?? {};
const items = [];
for (const [index, entry] of (Array.isArray(data.items)
  ? data.items
  : []
).entries()) {
  if (typeof entry === "string") {
    const path = [
      resolve(entry),
      resolve(dirname(resolve(dataPath)), entry),
    ].find((p) => existsSync(p));
    if (!path) {
      problems.push(`items[${index}]: no file at ${entry}`);
      continue;
    }
    const item = readJson(path, `items[${index}]`);
    if (item) items.push(item.item ?? item);
  } else if (entry && typeof entry === "object") {
    items.push(entry);
  }
}

if (!data.title) problems.push("`title` is missing");
if (items.length < 2) problems.push(`needs 2 to 4 items, has ${items.length}`);
if (items.length > 4)
  notes.push(`only the first 4 of ${items.length} items are shown`);

// A Wikimedia thumbnail at a size the page fills; the page falls back to
// the address as given when that size fails.
function sizedImage(address) {
  if (typeof address !== "string" || !/^https?:\/\//i.test(address))
    return undefined;
  const thumb = address.match(
    /^(https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/[^/]+\/thumb\/.+\/)(\d+)px-([^/?#]+)/,
  );
  if (thumb && Number(thumb[2]) < 960) return `${thumb[1]}960px-${thumb[3]}`;
  return address;
}

const labels = new Set();
for (const [index, item] of items.entries()) {
  const at = item.name ? `“${item.name}”` : `items[${index}]`;
  if (!item.name) problems.push(`${at}: \`name\` is missing`);
  const sized = sizedImage(item.image);
  if (sized && sized !== item.image) item.imageFallback = item.image;
  item.image = sized;
  if (!item.image) notes.push(`${at}: no photo, shows its initial instead`);
  if (!Array.isArray(item.scores) || item.scores.length === 0) {
    notes.push(`${at}: no scores`);
    item.scores = [];
  }
  item.scores = item.scores
    .filter((score) => score && score.label)
    .map((score) => ({
      label: String(score.label),
      value: Math.min(5, Math.max(0, Math.round(Number(score.value) || 0))),
    }));
  for (const score of item.scores) labels.add(score.label.trim().toLowerCase());
}
for (const item of items) {
  const own = new Set(
    item.scores.map((score) => score.label.trim().toLowerCase()),
  );
  const missing = [...labels].filter((label) => !own.has(label));
  if (missing.length)
    notes.push(
      `“${item.name}” has no score for: ${missing.join(", ")} (use the same labels in every item)`,
    );
}

const verdict = data.verdict ?? {};
const norm = (s) =>
  String(s ?? "")
    .trim()
    .toLowerCase();
if (!verdict.pick)
  problems.push(
    "`verdict.pick` is missing: the name of the item you recommend",
  );
else if (!items.some((item) => norm(item.name) === norm(verdict.pick)))
  problems.push(
    `\`verdict.pick\` (“${verdict.pick}”) must be one item's name exactly: ${items.map((item) => `“${item.name}”`).join(", ")}`,
  );
if (!verdict.headline)
  problems.push("`verdict.headline` is missing: the verdict in a few words");

if (problems.length) {
  console.error(`Not written:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

const page = { ...data, items: items.slice(0, 4) };
// `<` escaped so no string can close the script block.
const json = JSON.stringify(page, null, 2).replace(/</g, "\\u003c");
const template = readFileSync(join(here, "template.html"), "utf8");
const block =
  /(<script type="application\/json" id="comparison-data">)[\s\S]*?(<\/script>)/;
if (!block.test(template)) {
  console.error("template.html has no comparison-data block");
  process.exit(1);
}
writeFileSync(
  resolve(outPath),
  template
    .replace(block, (_, open, close) => `${open}\n${json}\n${close}`)
    .replace(
      /<title>[\s\S]*?<\/title>/,
      () => `<title>${escapeHtml(data.title)}</title>`,
    ),
);
console.log(`Wrote ${resolve(outPath)}`);
for (const note of notes) console.log(`note: ${note}`);
