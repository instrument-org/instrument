// node .agents/wireframe-kit/piece.mjs <name or word> …
// Shows how to call the kit's pieces, without reading kit/ or REFERENCE.md: for each name,
// the comment over it, its arguments with their defaults, its line in REFERENCE.md and the
// shortest frame of baseline.js that calls it, or a call from the kit itself. A word that names no piece lists the pieces
// whose name, comment or line has it ("toast", "side panel").
import fs from "node:fs";
import path from "node:path";

import { KIT_FILES, SKILL, declarations, here, kitSource } from "./kit.mjs";

const USAGE = "usage: node piece.mjs <name or word> …";
/** What prints of one long value, call or frame, in characters. */
const LONG = 1200;
const cut = (/** @type {string} */ s, max = LONG) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** @typedef {{ name: string; at: string; comment: string; call: string; isFunction: boolean; reference: string }} Piece */

/** Where the bracket at `from` closes, strings and templates skipped. */
const closing = (/** @type {string} */ src, /** @type {number} */ from) => {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth === 0) return i;
  }
  return src.length;
};

/**
 * The comment over `line` (1 is the first), its markers dropped, or the one that heads the
 * lines run together above it, as one comment heads several pieces.
 */
const commentOver = (/** @type {string[]} */ lines, /** @type {number} */ line) => {
  const isComment = (/** @type {number} */ i) => /^(?:\/[/*]| \*)/.test(lines[i] ?? "");
  let to = line - 1;
  let from = to;
  while (isComment(from - 1)) from--;
  if (from === to) {
    while (lines[from - 1]?.trim()) from--;
    for (to = from; isComment(to); ) to++;
  }
  return lines
    .slice(from, to)
    .map((l) => l.replace(/^ ?(?:\/\*\*?|\*\/|\*|\/\/) ?/, "").replace(/\s*\*\/$/, ""))
    .join("\n")
    .trim();
};

const rows = Array.from(fs.readFileSync(path.join(here, "REFERENCE.md"), "utf8").matchAll(/^\| (.+?) \| (.+) \|$/gm), ([, names, draws]) => ({ names, draws }));

/** @type {Map<string, Piece>} */
const pieces = new Map();
const readPieces = (/** @type {string} */ file, /** @type {string} */ label, only = "") => {
  const src = fs.readFileSync(file, "utf8");
  const lines = src.split("\n");
  for (const [name, line] of declarations(src)) {
    if (pieces.has(name)) continue;
    const start = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    const value = /^(?:const|let)\s+[\w$]+\s*=\s*|^function\s+[\w$]+\s*/.exec(lines[line - 1])?.[0].length ?? 0;
    const open = start + value;
    const end = src[open] === "(" ? closing(src, open) + 1 : open;
    const isFunction = lines[line - 1].startsWith("function") || /^\s*=>/.test(src.slice(end, end + 5));
    pieces.set(name, {
      name,
      at: `${label}:${line}${only}`,
      comment: commentOver(lines, line),
      call: isFunction ? `${name}${src.slice(open, end)}` : src.slice(start).split(/;\n(?=\S|\n|$)/, 1)[0],
      isFunction,
      reference: rows.find((r) => r.names.includes(`\`${name}\``) || r.names.includes(`\`${name}(`))?.draws ?? "",
    });
  }
};
const FRAMES_ONLY = ", only in a part of frames";
for (const f of KIT_FILES) readPieces(path.join(here, "kit", f), `kit/${f}`);
readPieces(path.join(here, "kit", "pieces.js"), "kit/pieces.js", FRAMES_ONLY);
readPieces(path.join(SKILL, "pieces.js"), "the skill's pieces.js", FRAMES_ONLY);

const frames = Array.from(fs.readFileSync(path.join(here, "baseline.js"), "utf8").matchAll(/^  \{\n([^]*?)^  \},?$/gm), ([, body]) => body.replace(/^ {4}(?:note|measure):.*\n/gm, "").replace(/^ {4}/gm, "").trim());

const kitText = kitSource();

/** Each call of a piece in `src`, its definition left out. */
const callsOf = (/** @type {string} */ name, /** @type {string} */ src) =>
  Array.from(src.matchAll(new RegExp(`(?<![\\w$.]|function )${name.replaceAll("$", "\\$")}(?=\\()`, "g")), (m) => src.slice(m.index, closing(src, m.index + name.length) + 1));
const shortest = (/** @type {string[]} */ all) => all.sort((a, b) => a.length - b.length)[0];

/** A piece in use: the shortest frame of baseline.js that calls it, or a call from the kit's own files, one that passes it something first. */
const example = (/** @type {Piece} */ p) => {
  const passes = (/** @type {string} */ src) => callsOf(p.name, src).some((c) => /["`[{]/.test(c));
  const uses = frames.filter((f) => (p.isFunction ? callsOf(p.name, f).length > 0 : new RegExp(`(?<![\\w$.])${p.name}(?![\\w$])`).test(f)));
  const frame = shortest(uses.filter(passes)) ?? shortest(uses);
  if (frame) return `In baseline.js:\n${cut(frame)}`;
  const calls = p.isFunction ? callsOf(p.name, kitText).filter(passes) : [];
  const call = shortest(calls.filter((c) => c.includes("{ "))) ?? shortest(calls);
  return call ? `In the kit's own files:\n${cut(call)}` : "";
};

const show = (/** @type {Piece} */ p) =>
  [`== ${p.name} (${p.at})${p.comment ? `\n${p.comment}` : ""}`, cut(p.call), p.reference && `REFERENCE.md: ${p.reference}`, example(p)].filter(Boolean).join("\n\n");

/** The pieces about a word: named by it first, then by comment or REFERENCE.md. */
const about = (/** @type {string} */ word) => {
  const has = (/** @type {string} */ s) => s.toLowerCase().includes(word.toLowerCase());
  const all = [...pieces.values()];
  return [...new Set([...all.filter((p) => has(p.name)), ...all.filter((p) => has(p.comment) || has(p.reference))])];
};

const names = process.argv.slice(2);
if (names.length === 0 || names.includes("--help") || names.includes("-h")) {
  console.log(USAGE);
  process.exit(names.length === 0 ? 1 : 0);
}
for (const [i, asked] of names.entries()) {
  if (i > 0) console.log("");
  const piece = pieces.get(asked) ?? [...pieces.values()].find((p) => p.name.toLowerCase() === asked.toLowerCase());
  if (piece) {
    console.log(show(piece));
    continue;
  }
  const close = about(asked);
  // A made-up name ("sidebarRow") is looked up by the words in it.
  const found = close.length > 0 ? close : [...new Set(asked.split(/(?=[A-Z])|\W+/).filter((w) => w.length > 3).flatMap(about))];
  console.log(`no piece is named ${asked}.${found.length ? " About it:" : " REFERENCE.md lists them all."}`);
  for (const p of found.slice(0, 12)) console.log(`  ${p.name}: ${cut(p.comment.replace(/\s+/g, " "), 110)}`);
  if (found.length > 12) console.log(`  and ${found.slice(12, 40).map((p) => p.name).join(", ")}`);
}
