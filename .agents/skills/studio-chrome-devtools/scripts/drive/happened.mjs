// What happened in the app while a run drove it: where the last press landed,
// and the order of presses, keyboard moves, wheel turns, chords and tab
// changes with the code behind each. The window remembers them by itself
// (happened-page.mjs), so a run that goes well only leaves them there, and one
// that fails can say. A page's own tab keeps its presses to itself.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { cut, ownPlaces, servedMaps } from "./source-places.mjs";

const PAGE = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "happened-page.mjs"), "utf8").trim();
const VERSION = createHash("sha256").update(PAGE).digest("hex").slice(0, 12);

/** Starts the window remembering, where it does not yet. */
export const REMEMBER = `${PAGE.replace(/;$/, "")}(${JSON.stringify(VERSION)})`;

const at = (x, y) => `${x},${y}`;

/** What a press landed on, and what came of it between going down and letting go. */
export function pressText(press, dragRegion) {
  const { box, boxAtUp, clicked, down, up, upAfterMs, x, y } = press;
  const said = [`The last press, at ${at(x, y)}, went down on ${down}${box ? ` (${box.width}×${box.height} at ${at(box.x, box.y)})` : ""}`];
  if (upAfterMs === undefined) {
    said.push("the window never heard it let go, as when a web page is under the pointer by then");
  } else {
    const moved = box && boxAtUp && [boxAtUp.x - box.x, boxAtUp.y - box.y];
    if (box && !boxAtUp) said.push(`that was gone from the window ${Math.round(upAfterMs)} ms later, when the press let go`);
    else if (moved && Math.hypot(...moved) >= 2) said.push(`that had moved to ${at(boxAtUp.x, boxAtUp.y)} (${movedText(moved)}) when the press let go ${Math.round(upAfterMs)} ms later`);
    if (up) said.push(`it let go on ${up}`);
    if (clicked === undefined) said.push("no click came of it");
    else if (clicked !== down) said.push(`the click went to ${clicked}`);
  }
  if (dragRegion) said.push(`a window drag region covers that point (${dragRegion}), so a person's press there moves the window and nothing in it hears it`);
  return `${said.join("; ")}.`;
}

const movedText = ([dx, dy]) =>
  [dx && `${Math.abs(dx)} px ${dx > 0 ? "right" : "left"}`, dy && `${Math.abs(dy)} px ${dy > 0 ? "down" : "up"}`].filter(Boolean).join(", ");

/** One thing that happened, as words. */
function entryText(entry) {
  if (entry.kind === "press") {
    const moved = entry.box && entry.boxAtUp && [entry.boxAtUp.x - entry.box.x, entry.boxAtUp.y - entry.box.y];
    return `press on ${entry.down} at ${at(entry.x, entry.y)}${moved && Math.hypot(...moved) >= 2 ? `, which moved ${movedText(moved)} before it let go` : ""}${entry.up ? `, let go on ${entry.up}` : ""}${entry.clicked === undefined ? ", no click" : ""}`;
  }
  if (entry.kind === "wheel") {
    return `wheel ×${entry.turns} over ${entry.over} at ${at(entry.x, entry.y)}, scrolling ${entry.scrolled ?? "nothing in the window"}`;
  }
  return entry.text;
}

/** The code behind something, innermost first. A tab change is told by who asked for it, not by the tabs' own module. */
async function causeOf({ kind, stack }, mapOf) {
  const rows = (stack ?? "").split("\n").filter((row) => kind !== "tabs" || !row.includes("/window-tabs.ts"));
  const places = await ownPlaces(rows.join("\n"), mapOf);
  return places.map(({ code, line, name, url }, depth) =>
    `  < ${name ? `${name} ` : ""}${path.basename(new URL(url).pathname)}:${line}${depth === 0 && code[0] ? ` \`${cut(code[0].trim(), 70)}\`` : ""}`).join("");
}

/**
 * Everything that happened, a line each in order, with where in our source it
 * came from. A step of the run's is there when something happened in it.
 */
export async function happenedLines(entries, mapOf = servedMaps()) {
  const rows = [];
  for (const entry of entries.toSorted((a, b) => a.at - b.at)) {
    if (entry.kind === "step" && rows.at(-1)?.kind === "step") rows.pop();
    const text = `${cut(entryText(entry), 260)}${await causeOf(entry, mapOf)}`;
    const last = rows.at(-1);
    if (last?.text === text) last.times++;
    else rows.push({ at: entry.at, kind: entry.kind, text, times: 1 });
  }
  if (rows.at(-1)?.kind === "step") rows.pop();
  return rows.map((row) => `${String(Math.round(row.at)).padStart(5)} ms  ${row.text}${row.times > 1 ? `  ×${row.times}` : ""}`);
}
