// Runs the viewer's own .px reader and writer (the part of `viewer/index.html`
// before its view) outside the browser, on a generated Lantern.px: draws on
// one cel, then on a cel four frames share, saves each through `writePx`, and
// checks the result with `check-px.mjs`, which reads the file apart from the
// viewer. Untouched records have to come back the same bytes.
//
//   node fixtures/viewers/pixquare/round-trip.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { comparePx, readPx } from "./check-px.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, "viewer", "index.html"), "utf8");
const script = /<script>([\s\S]*?)\/\/ ---- The view ----/.exec(html)?.[1];
if (!script) {
  throw new Error("The viewer's reader and writer were not found");
}
const viewer = vm.createContext({
  Blob,
  CompressionStream,
  DataView,
  DecompressionStream,
  Map,
  Response,
  TextDecoder,
  Uint8Array,
});
vm.runInContext(
  `${script}; globalThis.px = { parsePx, writePx, inflate };`,
  viewer,
);
const { inflate, parsePx, writePx } = viewer.px;

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "px-round-trip-"));
execFileSync(process.execPath, [path.join(here, "make-samples.mjs"), folder]);
const original = new Uint8Array(
  fs.readFileSync(path.join(folder, "Lantern.px")),
);

async function edit(bytes, contentId, paint) {
  const art = parsePx(bytes);
  const raw = await inflate(art.contentById.get(contentId).compressed);
  paint(raw, art.width);
  return writePx(bytes, art, new Map([[contentId, raw]]));
}

let failed = false;
async function step(name, before, after) {
  fs.writeFileSync(path.join(folder, `${name}.px`), after);
  console.log(`\n${name}:`);
  try {
    for (const line of comparePx(Buffer.from(before), Buffer.from(after))) {
      console.log(`  ${line}`);
    }
  } catch (error) {
    failed = true;
    console.log(`  DOES NOT HOLD: ${error.message}`);
  }
}

// A red dot on the first frame's flame, a cel that frame has alone.
const one = await edit(original, "glow-f0", (raw, width) => {
  raw.set([255, 0, 0, 255], (2 * width + 2) * 4);
});
await step("one cel", original, one);

// A line erased across the sky, which all four frames share.
const shared = await edit(one, "sky", (raw, width) => {
  for (let x = 0; x < width; x++) raw.set([0, 0, 0, 0], (8 * width + x) * 4);
});
await step("shared cel", one, shared);

// The red dot drawn back to the flame's own color, compared with the
// original: the flame has the original's pixels again (its record may differ
// only by how the pixels deflate), and the sky keeps its line.
const back = await edit(shared, "glow-f0", (raw, width) => {
  const at = (2 * width + 2) * 4;
  raw.set(
    readPx(Buffer.from(original))
      .pixels.get("glow-f0")
      .subarray(at, at + 4),
    at,
  );
});
await step("drawn back, against the original", original, back);

console.log(`\nFiles in ${folder}`);
process.exit(failed ? 1 : 0);
