// Find what sits a pixel or two off what it should line up with, the kind of
// miss an eye catches and a review of the code does not:
//
// - icon: an icon (an `svg`, the tile it sits on, or a small ringed or filled
//   mark with a number or letter in it, such as a choice's number) whose
//   middle is off the middle of the capital letters on the first line of the
//   label beside it, which is where the eye judges an icon beside a label.
// - edge: a row in a stack of rows whose first letter starts, or whose first
//   icon's middle sits, a little left or right of where the other rows' do.
//
//   node studio-drive.mjs run <this file> --workspace documents --args '{"out":"<dir>","chat":"red-and-blue-squares"}'
//   node studio-drive.mjs run <this file> --args '{"out":"<dir>","here":true}'   # the screen up now only
//
// `threshold` (px, default 1) is the smallest offset reported, `zoom` the UI
// zoom to sweep at (a rung of the app's ladder, 1.1, 1.25, 1.5…; set back to
// 1 at the end). Without `here` it walks the app's screens, a chat and its
// task, a chat whose stand-in model asks a question card, the command menu and
// each Settings section, a page at a time down each scroller. On each it also
// opens every popup trigger (`aria-haspopup`) and rests the pointer on each
// kind of row that shows more under it (a Tailwind `group`), once per name or
// kind for the whole run.
//
// Each finding is written to `<out>` as three crops of the same place:
// `<n>.png` as the app draws it, `<n>-lines.png` with the measurement drawn
// beside it, and `<n>-moved.png` with the thing moved by its offset, which is
// what a fix has to do. For an icon, red runs through its middle, blue
// through the capitals' middle and gray on the baseline; for an edge, blue is
// where the other rows start and red where this one does. `findings.json`
// lists them worst first; rows that repeat count as one finding.
//
// An icon's middle is its box's middle: Phosphor draws its glyphs centered in
// their box, and a mark centers its own text. An icon centered on a whole
// title-and-description block, or on a label that wraps, is placed on purpose
// and left out. Icons in this app sit about 0.4px above the capitals' middle,
// which is the font's baseline rather than a finding.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  appsHref,
  browserHref,
  chatHref,
  filesHref,
  newTabHref,
  releaseNotesHref,
  taskHref,
} from "../../../../apps/studio/scripts/drive-routes.ts";
import { sleep } from "./studio-app.mjs";
import { firstChat } from "./sweep-screens.mjs";

/** An offset smaller than this is under what a person sees at 1x. */
const THRESHOLD_PX = 1;
/** An edge further off than this is an indent, made on purpose. */
const EDGE_LIMIT_PX = 4;
const SETTLE_MS = 900;
/** How much of a label a crop takes in past the icon. */
const TEXT_CROP_PX = 180;
const CROP_PAD_PX = 16;
/** How many popups and hovers one screen opens, past the ones already seen. */
const OPENS_PER_SCREEN = 12;

/** The app's UI zoom, from the custom property its zoom root sets. */
const APP_ZOOM = `parseFloat([...document.querySelectorAll("[style]")].find((e) => e.style.getPropertyValue("--app-zoom"))?.style.getPropertyValue("--app-zoom")) || 1`;

/** Helpers every in-page measurement shares. */
const HELPERS = `
  const visible = (element) => {
    if (element.closest("[inert]")) return false;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    return box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
  };
  const filledOrRinged = (style) =>
    (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== "none") ||
    (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent") ||
    style.backgroundImage !== "none";
  const describe = (element) => {
    const classes = typeof element.className === "string" ? element.className : element.getAttribute("class") ?? "";
    return element.tagName.toLowerCase() + (classes ? "." + classes.trim().split(/\\s+/).slice(0, 8).join(".") : "");
  };
`;

const MEASURE = ({ threshold, zoom }) => `(() => {
  const threshold = ${threshold};
  const zoom = ${zoom};
  ${HELPERS}
  const isMark = (element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 12 * zoom || box.width > 32 * zoom || box.height < 12 * zoom || box.height > 32 * zoom) return false;
    if (Math.abs(box.width - box.height) > 3 * zoom) return false;
    const text = element.textContent.trim();
    if (text.length === 0 || text.length > 3 || element.children.length > 1) return false;
    return filledOrRinged(getComputedStyle(element));
  };
  // An icon drawn on a tile of its own sits on the tile, so the tile is what
  // lines up with the text.
  const tileOf = (svg) => {
    let at = svg.parentElement;
    for (let depth = 0; at && depth < 2; depth++, at = at.parentElement) {
      if (at.textContent.trim() || at.querySelectorAll("svg,img").length > 1) return null;
      const box = at.getBoundingClientRect();
      if (box.width > 56 * zoom || box.height > 56 * zoom) return null;
      if (filledOrRinged(getComputedStyle(at))) return at;
    }
    return null;
  };
  const found = new Set();
  for (const svg of document.querySelectorAll("svg")) {
    const box = svg.getBoundingClientRect();
    if (box.width < 8 * zoom || box.width > 40 * zoom || box.height < 8 * zoom || box.height > 40 * zoom) continue;
    if (svg.parentElement?.closest("svg")) continue;
    found.add(tileOf(svg) ?? svg);
  }
  for (const element of document.querySelectorAll("span,div,kbd,i")) {
    if (isMark(element)) found.add(element);
  }
  const icons = [...found].filter(visible);
  const marks = icons.filter((icon) => icon.tagName !== "svg");
  const inIcon = (node) => icons.some((icon) => icon.contains(node));
  const metricsCache = new Map();
  const context = document.createElement("canvas").getContext("2d");
  const metricsFor = (style) => {
    const font = style.fontStyle + " " + style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
    if (!metricsCache.has(font)) {
      context.font = font;
      const H = context.measureText("H");
      const x = context.measureText("x");
      metricsCache.set(font, { ascent: H.fontBoundingBoxAscent, descent: H.fontBoundingBoxDescent, cap: H.actualBoundingBoxAscent, x: x.actualBoundingBoxAscent });
    }
    return metricsCache.get(font);
  };
  const componentsOf = (element) => {
    const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
    const names = [];
    for (let fiber = key ? element[key] : null; fiber && names.length < 4; fiber = fiber.return) {
      const type = fiber.type;
      const name = typeof type === "function" ? type.displayName || type.name : type && typeof type === "object" ? type.displayName || type.render?.displayName || type.render?.name : null;
      if (name && !names.includes(name) && !/^(Primitive|Slot|Presence|Provider|Context)/.test(name)) names.push(name);
    }
    return names;
  };
  const firstRects = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter((rect) => rect.width > 0);
  };
  // Text something else is drawn over (a field's value under its overlay) is
  // not what the eye lines anything up with.
  const onTop = (rect, parent) => {
    const hit = document.elementFromPoint(rect.left + Math.min(4, rect.width / 2), rect.top + rect.height / 2);
    return !hit || hit.contains(parent) || parent.contains(hit);
  };
  const partnerOf = (icon) => {
    const iconBox = icon.getBoundingClientRect();
    let ancestor = icon.parentElement;
    for (let depth = 0; ancestor && depth < 4; depth++, ancestor = ancestor.parentElement) {
      const walker = document.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT);
      let best = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim() || inIcon(node)) continue;
        const parent = node.parentElement;
        if (!parent || !visible(parent)) continue;
        const rects = firstRects(node);
        if (rects.length === 0) continue;
        const first = rects[0];
        const gap = first.left >= iconBox.right ? first.left - iconBox.right : iconBox.left >= first.right ? iconBox.left - first.right : -1;
        if (gap < 0 || gap > 24 * zoom) continue;
        if (first.bottom < iconBox.top || first.top > iconBox.bottom) continue;
        if (!onTop(first, parent)) continue;
        if (!best || gap < best.gap) best = { gap, first, rects, node, parent };
      }
      if (best) return { ...best, row: ancestor };
    }
    return null;
  };
  const round = (value) => Math.round(value * 100) / 100;
  const box = (rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });

  for (const old of document.querySelectorAll("[data-align-audit]")) old.removeAttribute("data-align-audit");
  const findings = [];
  const counts = { centeredOnBlock: 0, edgesMeasured: 0, iconsMeasured: 0, wrapped: 0 };
  const mark = (element) => {
    element.setAttribute("data-align-audit", String(findings.length));
    return findings.length;
  };

  for (const icon of icons) {
    if (icon.tagName === "svg" && marks.some((each) => each.contains(icon))) continue;
    const partner = partnerOf(icon);
    if (!partner) continue;
    const style = getComputedStyle(partner.parent);
    const metrics = metricsFor(style);
    const scale = partner.first.height / (metrics.ascent + metrics.descent);
    const baseline = partner.first.top + metrics.ascent * scale;
    const capMiddle = baseline - (metrics.cap * scale) / 2;
    const iconBox = icon.getBoundingClientRect();
    const iconMiddle = iconBox.top + iconBox.height / 2;
    const lines = new Set(partner.rects.map((rect) => Math.round(rect.top))).size;
    if (lines > 1 && getComputedStyle(partner.row).alignItems === "center") {
      counts.wrapped++;
      continue;
    }
    // A label with a line under it (a title and its description) is a block;
    // an icon centered on the whole block is placed on purpose.
    let column = partner.parent;
    while (column.parentElement && column.parentElement !== partner.row) column = column.parentElement;
    const columnBox = column.getBoundingClientRect();
    const blockMiddle = columnBox.top + columnBox.height / 2;
    const isBlock = !column.contains(icon) && columnBox.height > partner.first.height * 1.6;
    if (isBlock && Math.abs(iconMiddle - blockMiddle) <= 1.5 * scale) {
      counts.centeredOnBlock++;
      continue;
    }
    counts.iconsMeasured++;
    const offset = (iconMiddle - capMiddle) / scale;
    if (Math.abs(offset) < threshold) continue;
    const after = partner.first.left >= iconBox.right;
    // A crop takes in only the part of a long label next to the icon.
    const textRight = after ? Math.min(partner.first.right, partner.first.left + ${TEXT_CROP_PX} * zoom) : partner.first.right;
    const textLeft = after ? partner.first.left : Math.max(partner.first.left, partner.first.right - ${TEXT_CROP_PX} * zoom);
    const pad = ${CROP_PAD_PX};
    const crop = {
      left: Math.min(iconBox.left, textLeft) - pad,
      top: Math.min(iconBox.top, partner.first.top) - pad,
      right: Math.max(iconBox.right, textRight) + pad,
      bottom: Math.max(iconBox.bottom, partner.first.bottom) + pad,
    };
    // Drawn only where there is no ink (each side of the icon and past the
    // label), so the lines never hide the letters they measure.
    const spans = after
      ? [[crop.left, iconBox.left], [iconBox.right, partner.first.left], ...(textRight === partner.first.right ? [[textRight, crop.right]] : [])]
      : [...(textLeft === partner.first.left ? [[crop.left, textLeft]] : []), [partner.first.right, iconBox.left], [iconBox.right, crop.right]];
    const across = (y, color, dashed) => spans.filter(([from, to]) => to - from >= 1).map(([from, to]) => ({ x1: from, y1: y, x2: to, y2: y, color, dashed }));
    findings.push({
      at: mark(icon),
      kind: icon.tagName === "svg" ? "icon" : "mark",
      offset: round(offset),
      offsetFromBlock: isBlock ? round((iconMiddle - blockMiddle) / scale) : null,
      target: describe(icon),
      text: partner.node.textContent.trim().slice(0, 60),
      textElement: describe(partner.parent),
      font: style.fontWeight + " " + style.fontSize + "/" + style.lineHeight,
      components: componentsOf(icon),
      crop,
      outline: box(iconBox),
      lines: [...across(baseline, "rgba(100,100,100,.7)", true), ...across(capMiddle, "rgb(37,99,235)"), ...across(iconMiddle, "rgb(220,38,38)")],
      move: { x: 0, y: -offset },
    });
  }

  // Stacks of rows: a container whose children are rows, most of them
  // starting at the same left edge. Within it, each row's first thing (an
  // icon or a letter) and first letter are compared with where most rows put
  // theirs.
  const firstThings = (row) => {
    let first = null;
    let text = null;
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && !text; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (!first && icons.includes(node)) {
          // Icons of different widths in one column line up by their middles.
          const rect = node.getBoundingClientRect();
          first = { element: node, kind: "icon", x: rect.left + rect.width / 2 };
        }
        continue;
      }
      if (!node.textContent.trim() || inIcon(node)) continue;
      const parent = node.parentElement;
      if (!parent || !visible(parent)) continue;
      const style = getComputedStyle(parent);
      if (["center", "right", "end"].includes(style.textAlign)) return null;
      const rects = firstRects(node);
      if (rects.length === 0 || !onTop(rects[0], parent)) continue;
      text = { element: parent, kind: "text", x: rects[0].left };
      first ??= text;
    }
    return first ? { first, text } : null;
  };
  const modeOf = (values) => {
    const tally = new Map();
    for (const value of values) {
      const key = Math.round(value * 2) / 2;
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    return [...tally.entries()].toSorted((a, b) => b[1] - a[1])[0];
  };
  for (const container of document.querySelectorAll("*")) {
    if (container.children.length < 3 || !visible(container)) continue;
    const containerStyle = getComputedStyle(container);
    if (containerStyle.display.includes("flex") && !containerStyle.flexDirection.startsWith("column")) continue;
    if (containerStyle.display.includes("grid") && containerStyle.gridTemplateColumns.split(" ").length > 1) continue;
    const rows = [...container.children].filter((child) => {
      if (!visible(child)) return false;
      const rect = child.getBoundingClientRect();
      return rect.height >= 14 * zoom && rect.height <= 90 * zoom && rect.width >= 80 * zoom;
    });
    if (rows.length < 3) continue;
    const [rowLeft, rowCount] = modeOf(rows.map((row) => row.getBoundingClientRect().left));
    if (rowCount < 3) continue;
    const aligned = rows.filter((row) => Math.abs(row.getBoundingClientRect().left - rowLeft) < 1);
    const things = aligned.map((row) => ({ row, ...firstThings(row) })).filter((each) => each.first);
    if (things.length < 3) continue;
    // A row whose own layout centers what is in it starts where its content
    // ends up, which is no edge.
    const centered = (row) => {
      const style = getComputedStyle(row);
      return style.display.includes("flex") && style.justifyContent === "center";
    };
    for (const which of ["first", "text"]) {
      const kinds = new Map();
      for (const each of things) {
        const thing = each[which];
        if (!thing || centered(each.row)) continue;
        const key = which === "first" ? thing.kind : each.first.kind;
        if (!kinds.has(key)) kinds.set(key, []);
        kinds.get(key).push({ ...each, thing });
      }
      for (const group of kinds.values()) {
        if (group.length < 3) continue;
        const [edge, count] = modeOf(group.map((each) => each.thing.x));
        if (count < 3 || count < group.length / 2) continue;
        counts.edgesMeasured += group.length;
        for (const each of group) {
          const offset = (each.thing.x - edge) / zoom;
          if (Math.abs(offset) < threshold || Math.abs(offset) > ${EDGE_LIMIT_PX}) continue;
          const rowBox = each.row.getBoundingClientRect();
          const neighbor = group.find((other) => other !== each && Math.abs(other.thing.x - edge) < 0.5);
          const neighborBox = neighbor.row.getBoundingClientRect();
          const left = Math.min(edge, each.thing.x);
          const crop = {
            left: left - 40 * zoom,
            top: Math.min(rowBox.top, neighborBox.top) - 6,
            right: Math.min(Math.max(rowBox.right, neighborBox.right), left + 260 * zoom),
            bottom: Math.max(rowBox.bottom, neighborBox.bottom) + 6,
          };
          findings.push({
            at: mark(each.thing.element),
            kind: which === "first" ? "edge" : "text edge",
            offset: round(offset),
            target: describe(each.thing.element),
            text: each.row.textContent.trim().slice(0, 60),
            textElement: describe(container),
            components: componentsOf(each.thing.element),
            crop,
            outline: null,
            lines: [
              { x1: edge, y1: crop.top, x2: edge, y2: crop.bottom, color: "rgb(37,99,235)" },
              { x1: each.thing.x, y1: rowBox.top, x2: each.thing.x, y2: rowBox.bottom, color: "rgb(220,38,38)" },
            ],
            move: { x: -offset, y: 0 },
          });
        }
      }
    }
  }
  return { counts, findings };
})()`;

/** The largest scroller on screen with more below it. */
const SCROLLER = `(() => {
  let best = null;
  for (const element of document.querySelectorAll("*")) {
    if (element.scrollHeight - element.clientHeight < 40 || element.clientHeight < 200) continue;
    // A tab behind the one up stays mounted, hidden and inert.
    if (!element.checkVisibility({ visibilityProperty: true }) || element.closest("[inert]")) continue;
    const overflow = getComputedStyle(element).overflowY;
    if (overflow !== "auto" && overflow !== "scroll") continue;
    if (!best || element.clientHeight * element.clientWidth > best.clientHeight * best.clientWidth) best = element;
  }
  return best;
})()`;
const MAX_PAGES = 6;
const SCROLLER_PAGES = `(() => { const s = ${SCROLLER}; return s ? Math.min(${MAX_PAGES}, Math.ceil(s.scrollHeight / (s.clientHeight * 0.8))) : 1; })()`;
const SCROLL_TO = `(at) => { const s = ${SCROLLER}; if (s) s.scrollTop = at * s.clientHeight * 0.8; return true; }`;

/**
 * What can be opened or revealed on the screen up: popup triggers by their
 * name, and rows that show more under the pointer by the kind of row, each
 * with the point to press or rest on.
 */
const OPENERS = `(() => {
  ${HELPERS}
  const nameOf = (element) => (element.getAttribute("aria-label") || element.textContent || element.getAttribute("title") || "").trim().replace(/\\s+/g, " ").slice(0, 40);
  const middle = (element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  };
  const popups = [...document.querySelectorAll('[aria-haspopup]:not([aria-haspopup="false"])')]
    .filter((element) => visible(element) && !element.disabled && !element.matches("input,textarea,[contenteditable]"))
    .map((element) => ({ name: nameOf(element), ...middle(element) }))
    .filter((each) => each.name);
  const hovers = [...document.querySelectorAll('[class~="group"],[class*="group/"]')]
    .filter((element) => visible(element) && element.getBoundingClientRect().height <= 120)
    .map((element) => ({ kind: describe(element).split(".").filter((token) => token === "group" || token.startsWith("group/")).join(".") + " " + describe(element).slice(0, 80), ...middle(element) }));
  return { hovers, popups };
})()`;

export default async (app, args = {}) => {
  const out = args.out;
  if (!out) {
    throw new Error('Pass --args \'{"out":"<dir>"}\' for the crops and findings.json.');
  }
  mkdirSync(out, { recursive: true });
  const threshold = args.threshold ?? THRESHOLD_PX;
  const { words } = app;
  const groups = new Map();
  const places = [];
  const opened = new Set();
  const counts = { centeredOnBlock: 0, edgesMeasured: 0, iconsMeasured: 0, wrapped: 0 };
  let shotCount = 0;

  if (args.zoom) {
    await setZoom(app, args.zoom);
  }
  const zoom = await app.eval(APP_ZOOM);

  const crop = async (file, rect) => {
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const { data } = await app.cdp.send("Page.captureScreenshot", {
      captureBeyondViewport: true,
      clip: { height: rect.bottom - top, scale: 3, width: rect.right - left, x: left, y: top },
      format: "png",
      fromSurface: true,
    });
    writeFileSync(path.join(out, file), Buffer.from(data, "base64"));
  };

  const drawLines = (finding) =>
    app.eval(`(() => {
      const f = ${JSON.stringify({ lines: finding.lines, outline: finding.outline })};
      const layer = document.createElement("div");
      layer.id = "__alignAudit";
      layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
      for (const line of f.lines) {
        const element = document.createElement("div");
        const across = line.y1 === line.y2;
        element.style.cssText = "position:absolute;left:" + Math.min(line.x1, line.x2) + "px;top:" + Math.min(line.y1, line.y2) + "px;" +
          (across ? "height:0;width:" + Math.abs(line.x2 - line.x1) + "px;border-top:1px " : "width:0;height:" + Math.abs(line.y2 - line.y1) + "px;border-left:1px ") +
          (line.dashed ? "dashed " : "solid ") + line.color;
        layer.append(element);
      }
      if (f.outline) {
        const b = f.outline;
        const element = document.createElement("div");
        element.style.cssText = "position:absolute;left:" + b.left + "px;top:" + b.top + "px;width:" + (b.right - b.left) + "px;height:" + (b.bottom - b.top) + "px;outline:1px solid rgba(220,38,38,.45)";
        layer.append(element);
      }
      document.body.append(layer);
      return true;
    })()`);

  const moveTarget = (finding, back) =>
    app.eval(`(() => {
      const target = document.querySelector('[data-align-audit="${finding.at}"]');
      if (target) target.style.translate = ${back ? '""' : `"${finding.move.x}px ${finding.move.y}px"`};
      return true;
    })()`);

  const measure = async (place, screen) => {
    const result = await app.eval(MEASURE({ threshold, zoom }));
    for (const [key, value] of Object.entries(result.counts)) {
      counts[key] += value;
    }
    places.push({ found: result.findings.length, place });
    for (const finding of result.findings) {
      const key = `${finding.kind} | ${finding.target} | ${finding.textElement} | ${Math.round(finding.offset * 2) / 2}`;
      const known = groups.get(key);
      if (known) {
        known.count += 1;
        if (!known.screens.includes(screen)) known.screens.push(screen);
        continue;
      }
      const n = ++shotCount;
      groups.set(key, { ...finding, count: 1, n, screens: [screen] });
      await crop(`${n}.png`, finding.crop);
      await drawLines(finding);
      await crop(`${n}-lines.png`, finding.crop);
      await app.eval(`document.getElementById("__alignAudit")?.remove()`);
      await moveTarget(finding, false);
      await sleep(50);
      await crop(`${n}-moved.png`, finding.crop);
      await moveTarget(finding, true);
    }
  };

  // Each screen is measured a page at a time down its main scroller, since
  // only what is in the window has a place to measure and crop.
  const sweepPages = async (screen) => {
    await sleep(args.settleMs ?? SETTLE_MS);
    const pages = await app.eval(SCROLLER_PAGES);
    for (let at = 0; at < pages; at++) {
      if (at > 0) {
        await app.eval(`(${SCROLL_TO})(${at})`);
        await sleep(300);
      }
      await measure(pages > 1 ? `${screen} (page ${at + 1})` : screen, screen);
    }
    if (pages > 1) {
      await app.eval(`(${SCROLL_TO})(0)`);
    }
  };

  const pointer = async (type, x, y) =>
    app.cdp.send("Input.dispatchMouseEvent", { button: type === "mouseMoved" ? "none" : "left", clickCount: 1, type, x, y });

  const closeWhatOpened = async () => {
    await words.press("Escape").catch(() => {});
    await words.menu.close().catch(() => {});
    await sleep(250);
  };

  // What the screen shows only on a press or under the pointer.
  const sweepOpeners = async (screen) => {
    const where = await app.eval("window.__studioDrive.look().path ?? null").catch(() => null);
    const { hovers, popups } = await app.eval(OPENERS);
    let opens = 0;
    for (const popup of popups) {
      if (opened.has(`popup ${popup.name}`) || opens >= OPENS_PER_SCREEN) continue;
      opened.add(`popup ${popup.name}`);
      opens++;
      await pointer("mouseMoved", popup.x, popup.y);
      await pointer("mousePressed", popup.x, popup.y);
      await pointer("mouseReleased", popup.x, popup.y);
      await sleep(450);
      await measure(`${screen} › ${popup.name} popup`, `${screen} › ${popup.name}`);
      await closeWhatOpened();
      const now = await app.eval("window.__studioDrive.look().path ?? null").catch(() => null);
      if (where && now !== where) {
        await app.goto(where);
        await sleep(SETTLE_MS);
      }
    }
    for (const hover of hovers) {
      if (opened.has(`hover ${hover.kind}`) || opens >= OPENS_PER_SCREEN * 2) continue;
      opened.add(`hover ${hover.kind}`);
      opens++;
      await pointer("mouseMoved", hover.x, hover.y);
      await sleep(250);
      await measure(`${screen} › hover ${hover.kind}`, `${screen} › hover`);
    }
    await pointer("mouseMoved", 1, 1);
  };

  const sweep = async (screen) => {
    await sweepPages(screen);
    if (!args.here) {
      await sweepOpeners(screen);
    }
  };

  try {
    if (args.here) {
      await sweep("(screen up)");
    } else {
      // A chat already in the workspace (`chat`, its id, or the first on
      // disk), for a transcript with its tool rows, and one of its tasks.
      const chat = args.chat ? { id: args.chat } : await firstChat(app);
      const tasks = chat ? await app.rpc("workspace.chats.tasks", { id: chat.id }) : [];
      const routes = [
        newTabHref(),
        chat && chatHref(chat.id),
        tasks[0] && taskHref(tasks[0].id, chat.id),
        filesHref({}),
        browserHref(),
        appsHref(),
        releaseNotesHref(),
      ].filter(Boolean);
      for (const route of routes) {
        await app.goto(route);
        await sweep(route);
      }
      await askingChat(words);
      await sweep("chat with a question card");
      await words.commandMenu.open();
      await sweepPages("command menu");
      await words.commandMenu.close();
      await words.settings.open();
      const nav = words.find("navigation", "Settings");
      for (const section of await settingsSections(app)) {
        await nav.button(section).click();
        await sweep(`Settings › ${section}`);
      }
    }
  } finally {
    if (args.zoom) {
      await setZoom(app, 1);
    }
  }

  const findings = [...groups.values()].toSorted(
    (a, b) => Math.abs(b.offset) - Math.abs(a.offset),
  );
  const report = { counts, findings, places, threshold, zoom };
  writeFileSync(path.join(out, "findings.json"), JSON.stringify(report, null, 2));
  return { ...counts, findings: findings.length, opened: opened.size, out, places: places.length, zoom };
};

/** Sets the app's UI zoom with its own zoom chords, to a rung of its ladder. */
async function setZoom(app, zoom) {
  for (let step = 0; step < 12; step++) {
    const now = await app.eval(APP_ZOOM);
    if (Math.abs(now - zoom) < 0.01) {
      await sleep(500);
      return;
    }
    await app.words.press(now < zoom ? "Meta+=" : "Meta+-");
    await sleep(400);
  }
  throw new Error(`UI zoom stopped at ${await app.eval(APP_ZOOM)}: ${zoom} is not a rung of the app's ladder`);
}

/**
 * A new chat whose stand-in model answers with a question card of three
 * choices, the second with a line under it, so the card's rows are measured.
 */
async function askingChat(words) {
  await words.model.replies([
    {
      input: {
        questions: [
          {
            choices: [
              { label: "Keep the current layout" },
              { description: "Wider rows, fewer columns", label: "Try the roomier one" },
              { label: "Decide later" },
            ],
            header: "Layout",
            question: "Which layout should the report use?",
          },
        ],
      },
      tool: "choose",
    },
  ]);
  await words.press("Meta+t");
  await words.composer.send("Help me pick a layout");
  await words.until(`Boolean(document.querySelector("[data-choice]"))`, { timeout: 30_000 });
}

/** The Settings sections, by the names their buttons carry in its sidebar. */
async function settingsSections(app) {
  return app.eval(`(() => {
    const nav = document.querySelector('nav[aria-label="Settings"]');
    return [...(nav?.querySelectorAll('li > button') ?? [])]
      .map((each) => (each.getAttribute('aria-label') || each.textContent || '').trim())
      .filter((name) => name && name.length < 30);
  })()`);
}
