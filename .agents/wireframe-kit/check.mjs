// node .agents/wireframe-kit/check.mjs <page.html> [<out.png>] [--frame 3 | --frame 1,3,5-7]
// node .agents/wireframe-kit/check.mjs <prototype.html> [<out.png>] [--option A] [--click "<words>"] [--wait <ms>] …
//
// Looks at a built page the way a reader will, once: opens it in a downloaded headless
// Chromium (chrome.mjs), turns the marks on, and writes one PNG of the whole grid, laid
// out so every frame is as large as one picture a reader takes in at a glance allows.
// Then it prints what that picture is too small to settle: script and console errors,
// resources that did not load, frames that drew blank, content that reaches past a
// frame's box or past its own, words that wrap in a button or chip of a set height, a menu or card that sits apart from anything it could
// open from, and every mark with the element it rings and where.
// --frame writes only the frames it names, at true size, and prints only their lines:
// small ones stacked in one picture while they fit what a reader keeps, else one each.
//
// A prototype (one live #screen) gets a picture of its screen, and of its controls when it
// has some, at true size. --click presses the control with those words or that aria-label
// and --wait lets a replay's clock run: they go in the order given, any number of times,
// with a picture and any errors after each. --option opens one of its versions.
//
// A PNG goes to the temp folder as <page>.check.png, <page>.f<n>.png or <page>.step<n>.png
// unless <out.png> says where, since nothing made on the way to a page sits beside the pages.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { launch } from "./chrome.mjs";

const USAGE = `usage: node check.mjs <page.html> [<out.png>] [--frame 1,3,5-7]
       node check.mjs <prototype.html> [<out.png>] [--option A] [--click "<words>"] [--wait <ms>] …   (clicks and waits run in order)`;
const fail = (/** @type {string} */ message) => {
  console.error(message);
  process.exit(1);
};
const { positionals, tokens, values } = parseArgs({
  allowPositionals: true,
  tokens: true,
  options: {
    click: { type: "string", multiple: true },
    frame: { type: "string", multiple: true },
    help: { type: "boolean", short: "h" },
    option: { type: "string" },
    wait: { type: "string", multiple: true },
  },
});
const [pageArg, outArg] = positionals;
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
// `--frame 1 3` would otherwise write a picture to a file named 3.
if (!pageArg || positionals.length > 2 || (outArg && !/\.png$/i.test(outArg))) fail(USAGE);
const pagePath = path.resolve(pageArg);
const outPath = (/** @type {string} */ suffix, only = true) =>
  outArg
    ? path.resolve(only ? outArg : outArg.replace(/\.png$/i, `.${suffix}.png`))
    : path.join(os.tmpdir(), path.basename(pagePath).replace(/\.html$/, `.${suffix}.png`));
/** The frames --frame names, in the order given: `3`, `1,3`, `5-7`, or the flag again. */
const picked = [
  ...new Set(
    (values.frame ?? []).flatMap((list) =>
      list.split(",").flatMap((part) => {
        const [, from, to = from] = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part) ?? [];
        if (!from || Number(from) < 1 || Number(to) < Number(from)) fail(`--frame ${list}: give frame numbers, such as 3, 1,3 or 5-7`);
        return Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => Number(from) + i);
      }),
    ),
  ),
];
/** What --click and --wait ask of a prototype, in the order given. */
const steps = tokens.flatMap((t) => (t.kind === "option" && (t.name === "click" || t.name === "wait") ? [{ kind: t.name, value: t.value ?? "" }] : []));
for (const { kind, value } of steps) if (kind === "wait" && !/^\d+$/.test(value)) fail(`--wait ${value}: give milliseconds, such as 1500`);

// The page's own grid measures: its side gutter, the gap between tiles, a tile's padding
// and border, and a caption's usual three lines under the frame.
const GUTTER = 32;
const GAP = 8;
const PAD = 25;
const CAPTION = 84;
// What an image reader keeps before it shrinks a picture: its longest edge, and its area.
const READ_EDGE = 1568;
const READ_AREA = 1.2e6;
// The line over each frame in a picture of several, with the space under the frame before it.
const LABEL = 36;

/**
 * How many frames per row, and how wide a window, leave each frame largest once the
 * reader has shrunk the sheet to what it keeps. Walks the page's own layout rule: a
 * tile's width from the columns, every frame scaled to fit it, the slot as tall as the
 * median frame.
 * @param {{ w: number; h: number }[]} sizes
 */
function pickLayout(sizes) {
  const widest = Math.max(...sizes.map((s) => s.w));
  let best = { columns: 1, width: widest + PAD + GUTTER, scale: 0 };
  for (let columns = 1; columns <= Math.min(4, sizes.length); columns++) {
    const width = Math.min(READ_EDGE, columns * (widest + PAD) + GAP * (columns - 1) + GUTTER);
    const inner = (width - GUTTER - GAP * (columns - 1)) / columns - PAD;
    const fit = sizes.map((s) => Math.min(inner / s.w, 1));
    const heights = sizes.map((s, i) => s.h * fit[i]).sort((a, b) => a - b);
    const slot = heights[Math.floor(heights.length / 2)];
    const rows = Math.ceil(sizes.length / columns);
    const height = rows * (slot + CAPTION) + GAP * (rows - 1);
    const kept = Math.min(1, READ_EDGE / Math.max(width, height), Math.sqrt(READ_AREA / (width * height)));
    const scale = (sizes.reduce((sum, s, i) => sum + Math.min(fit[i], columns === 1 ? 1 : slot / s.h), 0) / sizes.length) * kept;
    if (scale > best.scale) best = { columns, width, scale };
  }
  return best;
}

/**
 * Frames at true size, stacked into as few pictures as a reader keeps whole. One too
 * large to share a picture has one to itself.
 * @param {number[]} numbers
 * @param {{ w: number; h: number }[]} sizes
 */
function pickPictures(numbers, sizes) {
  /** @type {{ numbers: number[]; width: number; height: number }[]} */
  const pictures = [];
  for (const n of numbers) {
    const { w, h } = sizes[n - 1];
    const last = pictures.at(-1);
    const width = Math.max(last?.width ?? 0, w);
    const height = (last?.height ?? 0) + h + LABEL;
    if (last && Math.max(width, height) <= READ_EDGE && width * height <= READ_AREA) Object.assign(last, { width, height, numbers: [...last.numbers, n] });
    else pictures.push({ numbers: [n], width: w, height: h + LABEL });
  }
  return pictures;
}

/** Runs in the page: every frame's size, what spills, and where its marks landed. */
const REPORT = `(() => {
  const describe = (el) => {
    const cls = [...el.classList].filter((c) => !/[\\[\\]:/]/.test(c)).slice(0, 3).join(".");
    const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
    // A bare wrapper, as the mark helpers leave, is named by what it wraps.
    if (!cls && !text && el.firstElementChild) return "<" + el.tagName.toLowerCase() + "> around " + describe(el.firstElementChild);
    return "<" + el.tagName.toLowerCase() + (cls ? "." + cls : "") + ">" + (text ? ' "' + text.slice(0, 36) + (text.length > 36 ? "…" : "") + '"' : "");
  };
  // Under this many true-size pixels an overhang is line-height slop, not a spill.
  const SLOP = 3;
  const box = (r, rr, s) => ({ x: Math.round((r.left - rr.left) / s), y: Math.round((r.top - rr.top) / s), w: Math.round(r.width / s), h: Math.round(r.height / s) });
  return [...document.querySelectorAll("#rack .frame")].map((frame) => {
    const root = frame.firstElementChild;
    const w = Number(frame.dataset.w), h = Number(frame.dataset.h);
    const s = parseFloat(frame.style.getPropertyValue("--s")) || 1;
    const rr = root.getBoundingClientRect();
    const caption = frame.closest(".tile")?.querySelector("figcaption")?.textContent.replace(/\\s+/g, " ").trim() ?? "";
    // The caption leads with the frame's label, then its title in a span of its own.
    const title = frame.closest(".tile")?.querySelector("figcaption > span > span:last-child")?.textContent.trim() ?? "";
    const all = [...root.querySelectorAll("*")].filter((el) => !el.closest(".marks") && !el.matches("i.mark"));
    const painted = all.some((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    // Past the frame: the outermost elements whose box reaches beyond the frame's, not
    // counting anything an ancestor clips, which the frame's overflow never shows.
    const clipped = (el) => {
      for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
        const o = getComputedStyle(p);
        if (o.overflowX !== "visible" || o.overflowY !== "visible") return true;
      }
      return false;
    };
    const past = [];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const dx = Math.round((r.right - rr.left) / s - w), dy = Math.round((r.bottom - rr.top) / s - h);
      if ((dx > SLOP || dy > SLOP) && !clipped(el) && !past.some((p) => p.el.contains(el))) past.push({ el, dx: Math.max(0, dx), dy: Math.max(0, dy) });
    }
    // Past its own box: text or in-flow children reaching beyond the element that holds
    // them, where nothing clips it, so they draw over whatever is beside or below.
    const reach = (el) => {
      const b = el.getBoundingClientRect();
      let dx = 0, dy = 0;
      for (const n of el.childNodes) {
        let r, right = 0, bottom = 0;
        if (n.nodeType === 3) {
          if (!n.data.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          r = range.getBoundingClientRect();
        } else if (n.nodeType === 1) {
          const o = getComputedStyle(n);
          if (o.position === "absolute" || o.position === "fixed" || o.display === "none") continue;
          r = n.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          // A negative margin hangs a child over its box on purpose, to line a button's words up with the text over it.
          right = Math.min(0, parseFloat(o.marginRight) || 0);
          bottom = Math.min(0, parseFloat(o.marginBottom) || 0);
        } else continue;
        dx = Math.max(dx, (r.right - b.right) / s + right);
        dy = Math.max(dy, (r.bottom - b.bottom) / s + bottom);
      }
      return { dx: Math.round(dx), dy: Math.round(dy) };
    };
    const tight = [];
    for (const el of all) {
      if (el.clientWidth === 0) continue;
      const o = getComputedStyle(el);
      if (o.overflowX !== "visible" && o.overflowY !== "visible") continue;
      const { dx, dy } = reach(el);
      if (((o.overflowX === "visible" && dx > SLOP) || (o.overflowY === "visible" && dy > SLOP)) && !tight.some((t) => t.el.contains(el))) tight.push({ el, dx, dy });
    }
    // Wrapped: words on two or more lines inside a box of a set height (h-8, h-[30px]),
    // within three levels, that the lines are taller than: a label too long for its
    // button or chip. Text that wraps where its box grows or clips is left alone.
    const setHeight = (el) => [...el.classList].some((c) => /^h-(\\d|\\[\\d)/.test(c));
    const wrapped = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode()); ) {
      if (!n.data.trim() || n.parentElement.closest(".marks")) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const lines = new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top / s / 4))).size;
      if (lines < 2) continue;
      let box = n.parentElement;
      for (let i = 0; box && box !== root && i < 3 && !setHeight(box); i++) box = box.parentElement;
      if (!box || box === root || !setHeight(box) || getComputedStyle(box).overflowY !== "visible") continue;
      if (range.getBoundingClientRect().height - box.getBoundingClientRect().height > SLOP * s && !wrapped.some((w) => w.el === box)) wrapped.push({ el: box, lines });
    }
    // Overlays: one opened by anchor must sit beside the control that names it, and one
    // placed by left and top (or drawn by hand) must touch something it could open from:
    // a control, a box at most 900x72, within 12px of an edge and across from it, or
    // under its top left corner, where a right click opens it.
    const near = (a, b, gap) => {
      const across = (lo1, hi1, lo2, hi2) => Math.min(hi1, hi2) - Math.max(lo1, lo2) > 0;
      const by = (d) => d >= -SLOP * s && d <= gap * s;
      return (across(a.left, a.right, b.left, b.right) && (by(a.top - b.bottom) || by(b.top - a.bottom))) || (across(a.top, a.bottom, b.top, b.bottom) && (by(a.left - b.right) || by(b.left - a.right)));
    };
    const overlays = [];
    for (const el of root.querySelectorAll("[data-overlay], .bg-popover")) {
      if (el.parentElement.closest("[data-overlay]") || el.closest(".marks")) continue;
      const how = el.dataset.overlay ?? (getComputedStyle(el).position === "absolute" ? "placed" : "");
      if (!how || how === "free") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (how === "anchored") {
        const name = el.dataset.anchor;
        const control = all.find((c) => getComputedStyle(c).anchorName.split(/,\\s*/).includes("--" + name));
        if (!control) overlays.push({ el, problem: "unnamed", name });
        else if (!near(r, control.getBoundingClientRect(), 16)) overlays.push({ el, problem: "apart", name });
        continue;
      }
      // Drawn alone at the frame's corner, or over a snapshot, whose controls are in its iframe.
      if (Math.abs(r.left - rr.left) < 2 && Math.abs(r.top - rr.top) < 2) continue;
      const overSnap = [...root.querySelectorAll("iframe")].some((f) => {
        const q = f.getBoundingClientRect();
        return q.left < r.right && r.left < q.right && q.top < r.bottom && r.top < q.bottom;
      });
      if (overSnap) continue;
      const touches = all.some((c) => {
        if (c === el || el.contains(c) || c.contains(el) || c.closest("[data-overlay]")) return false;
        const q = c.getBoundingClientRect();
        const under = q.left <= r.left && r.left < q.right && q.top <= r.top && r.top < q.bottom;
        return q.width >= 6 * s && q.height >= 6 * s && q.height <= 72 * s && q.width <= 900 * s && (under || near(r, q, 12));
      });
      if (!touches) overlays.push({ el, problem: "floating" });
    }
    // Marks: a ring and a pointer on one element draw as one mark, as the page draws them.
    const groups = new Map();
    for (const m of root.querySelectorAll("i.mark")) {
      const el = m.parentElement;
      const g = groups.get(el) || { el, label: m.dataset.label, pointer: false };
      if ("pointer" in m.dataset) g.pointer = true;
      else g.label = m.dataset.label;
      groups.set(el, g);
    }
    const marks = [...groups.values()].map((g) => {
      const r = g.el.getBoundingClientRect();
      const b = r.width && r.height ? box(r, rr, s) : null;
      return { label: g.label, el: describe(g.el), box: b, off: Boolean(b && (b.x + b.w <= 0 || b.y + b.h <= 0 || b.x >= w || b.y >= h)) };
    });
    const strip = (list) => list.map((x) => ({ ...x, el: describe(x.el) }));
    // A frame of a part of frames that failed draws as an error tile saying why.
    const tile = root.querySelector("[data-wf-error] div");
    const failed = tile ? Array.from(tile.children, (p) => p.textContent.replace(/\\s+/g, " ").trim()).slice(1).join(", ") : "";
    return { w, h, s, title, caption, painted, failed, past: strip(past), tight: strip(tight), wrapped: strip(wrapped), overlays: strip(overlays), marks, rings: root.querySelectorAll(".marks .mark-note").length };
  });
})()`;

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
// Snapshot frames draw their iframes as they come near the screen; printing draws them
// all, so ask for that and wait until each one's document has loaded and set its marks.
const FRAMES_DRAWN = `(async () => {
  dispatchEvent(new Event("beforeprint"));
  for (const end = Date.now() + 8000; Date.now() < end; ) {
    const boxes = [...document.querySelectorAll(".snap[data-snap-frame]")];
    if (boxes.every((b) => b.querySelector(":scope > iframe")?.contentDocument?.readyState === "complete")) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 400));
})()`;
/** Runs in the page: the middle of the control with these words, or the words of the ones close to them. */
const FIND = (/** @type {string} */ words) => `(() => {
  const words = ${JSON.stringify(words)}.replace(/\\s+/g, " ").trim();
  const nameOf = (el) => (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("alt") || el.textContent || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
  const all = [...document.body.querySelectorAll("*")].filter((el) => !el.closest("script, style") && el.checkVisibility() && el.getBoundingClientRect().width > 0);
  const named = all.filter((el) => nameOf(el) === words);
  const hits = named.filter((el) => !named.some((o) => o !== el && el.contains(o)));
  if (hits.length === 0) {
    const word = words.toLowerCase().split(/[^\\p{L}\\p{N}]+/u).sort((a, b) => b.length - a.length)[0];
    const near = all.filter((el) => el.matches("button, a, [role], [aria-label], input, textarea, label, li, span, p") && nameOf(el).length <= 80 && word && nameOf(el).toLowerCase().includes(word)).map(nameOf);
    return { near: [...new Set(near)].slice(0, 8) };
  }
  hits[0].scrollIntoView({ block: "nearest", inline: "nearest" });
  const r = hits[0].getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  return { x, y, count: hits.length, covered: Boolean(top) && !hits[0].contains(top) && !top.contains(hits[0]) };
})()`;
const DRAWN = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`;

/**
 * Takes a prototype through `steps`, with a picture of its screen after each.
 * @param {Awaited<ReturnType<typeof launch>>["page"]} page
 */
async function checkPrototype(page) {
  if (picked.length > 0) fail(`${path.basename(pagePath)} is a prototype, with no frames for --frame to pick: use --click, --wait and --option`);
  if (values.option !== undefined) {
    /** @type {string[]} */
    const options = await page.evaluate(`[...document.querySelectorAll("[data-option]")].map((b) => b.dataset.option)`);
    if (!options.includes(values.option)) fail(`--option ${values.option}: the prototype's options are ${options.join(", ") || "none"}`);
  }
  // A window the screen fits at true size, its controls under it.
  const picture = async () => {
    const [w, h] = await page.evaluate(`(() => {
      const stage = document.querySelector("#stage"), screen = document.querySelector("#screen");
      return [Math.max(Math.ceil(innerWidth - stage.clientWidth + screen.offsetWidth + parseFloat(getComputedStyle(stage).paddingLeft) + parseFloat(getComputedStyle(stage).paddingRight)), 1024), Math.ceil(innerHeight - stage.clientHeight + screen.offsetHeight + parseFloat(getComputedStyle(stage).paddingTop) + parseFloat(getComputedStyle(stage).paddingBottom))];
    })()`);
    await page.viewport(w, h);
    await page.evaluate(DRAWN);
    const clip = await page.evaluate(`(() => {
      const boxes = ["#screen", "#options", "#controls"].map((q) => document.querySelector(q)?.getBoundingClientRect()).filter((r) => r?.width && r.height);
      const x = Math.floor(Math.min(...boxes.map((r) => r.left))), y = Math.floor(Math.min(...boxes.map((r) => r.top)));
      return { x, y, width: Math.ceil(Math.max(...boxes.map((r) => r.right))) - x, height: Math.ceil(Math.max(...boxes.map((r) => r.bottom))) - y };
    })()`);
    return { clip, png: await page.screenshot(clip) };
  };
  let { clip, png } = await picture();
  let file = outPath("check");
  fs.writeFileSync(file, png);
  for (const line of [...errors, ...loads]) console.log(line);
  if (steps.length > 0) console.log(`opened: ${file}`);
  for (const [i, { kind, value }] of steps.entries()) {
    const seen = { errors: errors.length, loads: loads.length };
    const said = [];
    if (kind === "wait") await sleep(Number(value));
    else {
      const at = await page.evaluate(FIND(value));
      if (at.near) fail(`--click "${value}": nothing on the screen reads exactly that.${at.near.length ? ` Close: ${at.near.map((/** @type {string} */ n) => `"${n}"`).join(", ")}` : ""}`);
      if (at.count > 1) said.push(`the first of ${at.count} with those words`);
      if (at.covered) said.push("something lies over it and took the click");
      const mouse = (/** @type {string} */ type, buttons = 0) => page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
      await mouse("mouseMoved");
      await mouse("mousePressed", 1);
      await mouse("mouseReleased");
    }
    const before = png;
    ({ clip, png } = await picture());
    if (png.equals(before)) said.push("the picture is the same as before it");
    file = outPath(`step${i + 1}`, false);
    fs.writeFileSync(file, png);
    console.log(`${kind} ${kind === "click" ? `"${value}"` : `${value}ms`}: ${file}${said.length ? ` (${said.join("; ")})` : ""}`);
    for (const line of [...errors.slice(seen.errors), ...loads.slice(seen.loads)]) console.log(`  ${line}`);
  }
  console.log(`${path.basename(pagePath)}: a prototype, ${errors.length} errors, ${loads.length} failed loads. ${file} (${clip.width}x${clip.height}, the screen at true size)`);
  process.exitCode = errors.length ? 1 : 0;
}

/** @type {string[]} */
const errors = [];
/** @type {string[]} */
const loads = [];
const { page, close } = await launch();
try {
  page.on("Runtime.exceptionThrown", (p) => errors.push(`error: ${p.exceptionDetails.exception?.description?.split("\n")[0] ?? p.exceptionDetails.text}`));
  page.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error" || p.type === "assert") errors.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)}`);
  });
  await page.send("Log.enable");
  page.on("Log.entryAdded", ({ entry }) => {
    if (entry.level !== "error") return;
    const line = entry.source === "network" ? `could not load ${entry.url ?? ""}: ${entry.text}` : `${entry.source}: ${entry.text}`;
    if (!loads.includes(line)) loads.push(line);
  });

  await page.viewport(1400, 900);
  await page.navigate(pathToFileURL(pagePath).href + (values.option === undefined ? "" : `?option=${encodeURIComponent(values.option)}`));
  await page.evaluate(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))`, 8000);
  // Tailwind compiles the page's classes after load and the page draws its marks again
  // 300ms after that, so wait until what is on the page holds still.
  const snapshot = () => page.evaluate(`[document.querySelectorAll("#rack .marks").length, document.body.scrollHeight, document.styleSheets.length].join()`);
  for (let last = "", since = Date.now(), start = since; Date.now() - start < 6000; ) {
    await sleep(200);
    const now = await snapshot();
    if (now !== last) [last, since] = [now, Date.now()];
    else if (Date.now() - since >= 600) break;
  }

  /** @type {{ w: number; h: number }[]} */
  const sizes = await page.evaluate(`[...document.querySelectorAll("#rack .frame")].map((f) => ({ w: Number(f.dataset.w), h: Number(f.dataset.h) }))`);
  if (sizes.length === 0) {
    if (await page.evaluate(`Boolean(document.querySelector("#stage #screen")?.firstChild)`)) {
      await checkPrototype(page);
      process.exit();
    }
    for (const line of [...errors, ...loads]) console.log(line);
    console.log(`${path.basename(pagePath)}: no frames drew. The page's script threw, or this is not a page build.mjs made.`);
    process.exit(1);
  }
  if (steps.length > 0 || values.option !== undefined) fail(`--click, --wait and --option are for a prototype; ${path.basename(pagePath)} is a page of frames`);
  const missing = picked.filter((n) => n > sizes.length);
  if (missing.length > 0) fail(`--frame ${missing.join(",")}: the page has ${sizes.length} frames`);
  // Frames alone get a window the widest one's true width fills, with a pixel over for rounding.
  const layout = picked.length > 0 ? { columns: 1, width: Math.max(...picked.map((n) => sizes[n - 1].w)) + PAD + GUTTER + 2 } : pickLayout(sizes);
  await page.viewport(Math.max(layout.width, 1024), 900);
  await page.evaluate(`(() => {
    document.body.dataset.marks = "on";
    const perRow = document.querySelector("#per-row");
    if (perRow) { perRow.value = ${layout.columns}; perRow.dispatchEvent(new Event("input", { bubbles: true })); }
    scrollTo(0, 0);
  })()`);
  // The viewport as tall as the page, so the picture is one capture of what is laid out.
  const height = await page.evaluate(`document.documentElement.scrollHeight`);
  await page.viewport(Math.max(layout.width, 1024), Math.min(Math.ceil(height) + 16, 16000));
  await page.evaluate(DRAWN);
  await page.evaluate(FRAMES_DRAWN, 12000);

  /** @type {ReturnType<typeof JSON.parse>[]} */
  const frames = await page.evaluate(REPORT);
  const shoot = async (/** @type {string} */ target) => {
    const clip = await page.evaluate(`(() => { const r = ${target}.getBoundingClientRect(); return { x: Math.floor(r.left + scrollX), y: Math.floor(r.top + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
    return { clip, png: await page.screenshot(clip) };
  };
  const shootFrame = (/** @type {number} */ n) => shoot(`document.querySelectorAll("#rack .frame")[${n - 1}]`);
  /** @type {string[]} */
  const written = [];
  const pictures = pickPictures(picked, sizes);
  for (const { numbers } of pictures) {
    const file = outPath(`f${numbers.join("_")}`, pictures.length === 1);
    let shot;
    if (numbers.length === 1) shot = await shootFrame(numbers[0]);
    else {
      const parts = [];
      for (const n of numbers) parts.push({ label: `${n}. ${frames[n - 1].title}`, src: `data:image/png;base64,${(await shootFrame(n)).png.toString("base64")}` });
      await page.evaluate(`(async () => {
        const stack = document.createElement("div");
        stack.id = "check-stack";
        stack.style.cssText = "position:absolute;left:0;top:0;z-index:2147483647;width:max-content;background:#fff;color:#000";
        for (const { label, src } of ${JSON.stringify(parts)}) {
          const line = document.createElement("div");
          line.textContent = label;
          line.style.cssText = "height:${LABEL}px;width:0;padding:12px 0 0 4px;box-sizing:border-box;font:600 14px/20px system-ui;white-space:nowrap";
          const img = new Image();
          img.src = src;
          img.style.cssText = "display:block;max-width:none";
          await img.decode();
          stack.append(line, img);
        }
        document.documentElement.append(stack);
      })()`);
      shot = await shoot(`document.querySelector("#check-stack")`);
      await page.evaluate(`document.querySelector("#check-stack").remove()`);
    }
    fs.writeFileSync(file, shot.png);
    written.push(`${file} (${shot.clip.width}x${shot.clip.height}, frame${numbers.length === 1 ? "" : "s"} ${numbers.join(", ")} at true size)`);
  }
  if (picked.length === 0) {
    const { clip, png } = await shoot(`document.querySelector("#rack")`);
    const scale = Math.round((frames.reduce((sum, f) => sum + f.s, 0) / frames.length) * 100) / 100;
    fs.writeFileSync(outPath("check"), png);
    written.push(`${outPath("check")} (${clip.width}x${clip.height}, ${layout.columns} per row at ${scale} of true size)`);
  }

  const blank = frames.map((f, i) => (f.painted ? 0 : i + 1)).filter(Boolean);
  const failed = frames.filter((f) => f.failed).length;
  const lines = [...errors, ...loads];
  for (const [i, f] of frames.entries()) {
    if (picked.length > 0 && !picked.includes(i + 1)) continue;
    const at = `frame ${i + 1} "${f.title}":`;
    if (f.failed) lines.push(`${at} didn't draw: ${f.failed}`);
    const px = (/** @type {{ dx: number; dy: number }} */ d) => [d.dx ? `${d.dx}px past the right` : "", d.dy ? `${d.dy}px past the bottom` : ""].filter(Boolean).join(" and ");
    for (const p of f.past.slice(0, 3)) lines.push(`${at} ${p.el} reaches ${px(p)} of the ${f.w}x${f.h} frame, where the frame clips it`);
    if (f.past.length > 3) lines.push(`${at} ${f.past.length - 3} more reach past the frame`);
    for (const t of f.tight.slice(0, 3)) lines.push(`${at} the content of ${t.el} reaches ${px(t)} of its own box, over whatever is there`);
    if (f.tight.length > 3) lines.push(`${at} ${f.tight.length - 3} more reach past their own box`);
    for (const w of f.wrapped) lines.push(`${at} the words of ${w.el} wrap onto ${w.lines} lines in a box of a set height: widen it, shorten the words, or let the box grow`);
    for (const o of f.overlays) {
      if (o.problem === "unnamed") lines.push(`${at} ${o.el} opens from anchor "${o.name}", but nothing in the frame has anchor("${o.name}") in its class`);
      else if (o.problem === "apart") lines.push(`${at} ${o.el} opens from anchor "${o.name}" but doesn't sit beside it: put the overlay in appWindow's \`over\`, or another element that holds the control too`);
      else lines.push(`${at} ${o.el} is placed by left and top and touches nothing it could open from: open it from its control with \`anchor\`, or pass \`free: true\` where it opens at the pointer`);
    }
    const clicks = f.marks.filter((/** @type {{ label: string }} */ m) => m.label === "click").length;
    if (clicks > 1) lines.push(`${at} ${clicks} click marks, where the kit asks for one per frame`);
    const marks = f.marks.map((/** @type {{ label: string; el: string; box: { x: number; y: number; w: number; h: number } | null; off: boolean }} */ m) =>
      !m.box
        ? `${m.label} mark on ${m.el}, which has no size, so no ring was drawn: an inline or absolutely placed child gives its wrapper none, so put ann() inside the element itself`
        : m.off
          ? `${m.label} mark on ${m.el}, which sits outside the frame, so its ring is clipped`
          : `${m.label} mark on ${m.el} at (${m.box.x},${m.box.y}) ${m.box.w}x${m.box.h}`,
    );
    if (marks.length) lines.push(`${at} ${marks.join("; ")}`);
    const drawn = f.marks.filter((/** @type {{ box: unknown; off: boolean }} */ m) => m.box && !m.off).length;
    if (f.rings !== drawn) lines.push(`${at} the page drew ${f.rings} callouts for ${drawn} marks`);
  }
  for (const line of lines) console.log(line);
  console.log(
    `${path.basename(pagePath)}: ${frames.length} frames${blank.length ? `, blank: ${blank.join(", ")}` : ", all drawn"}${failed ? `, ${failed} error tiles` : ""}, ${errors.length} errors, ${loads.length} failed loads. ${written.join(", ")}`,
  );
  process.exitCode = errors.length || blank.length || failed ? 1 : 0;
} finally {
  close();
}
