// Find icons and marks that sit off the text beside them: each icon (an
// `svg`, or a small ringed or filled box with a number or letter in it, such
// as a choice's number) paired with the first line of the text next to it in
// the same row, its middle measured against the middle of that line's capital
// letters, which is where the eye judges an icon beside a label.
//
//   node studio-drive.mjs run <this file> --workspace documents --args '{"out":"<dir>","chat":"red-and-blue-squares"}'
//   node studio-drive.mjs run <this file> --args '{"out":"<dir>","here":true}'   # the screen up now only
//
// `threshold` (px, default 1) sets the smallest offset reported.
//
// Without `here` it walks the app's screens, each Settings section, a chat
// whose stand-in model asks a question card, and the command menu. Each
// finding is written to `<out>` as three crops of the same place: `<n>.png` as
// the app draws it, `<n>-lines.png` with the measurement drawn beside it (red
// through the icon's middle, blue through the capitals' middle, gray on the
// baseline) and `<n>-moved.png` with the icon moved by its offset, which is
// what a fix has to do. `findings.json` lists them, worst first. Rows that repeat
// (a list of the same row) count as one finding.
//
// The icon's middle is its box's middle: Phosphor draws its glyphs centered in
// their box, and a mark centers its own text. A label that wraps to several
// lines in a row that centers it is left out, since the icon is meant to sit
// beside the block rather than its first line.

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
const SETTLE_MS = 900;
/** How much of the label a crop takes in past the icon. */
const TEXT_CROP_PX = 180;
const CROP_PAD_PX = 16;

const MEASURE = (threshold) => `(() => {
  const threshold = ${threshold};
  const visible = (element) => {
    if (element.closest("[inert],[aria-hidden=true] [aria-hidden=true]")) return false;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) return false;
    for (let at = element; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const isMark = (element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 12 || box.width > 32 || box.height < 12 || box.height > 32) return false;
    if (Math.abs(box.width - box.height) > 3) return false;
    const text = element.textContent.trim();
    if (text.length === 0 || text.length > 3 || element.children.length > 1) return false;
    return filledOrRinged(getComputedStyle(element));
  };
  const filledOrRinged = (style) =>
    (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== "none") ||
    (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent") ||
    style.backgroundImage !== "none";
  // An icon drawn on a tile of its own sits on the tile, so the tile is what
  // lines up with the text.
  const tileOf = (svg) => {
    let at = svg.parentElement;
    for (let depth = 0; at && depth < 2; depth++, at = at.parentElement) {
      if (at.textContent.trim() || at.querySelectorAll("svg,img").length > 1) return null;
      const box = at.getBoundingClientRect();
      if (box.width > 56 || box.height > 56) return null;
      if (filledOrRinged(getComputedStyle(at))) return at;
    }
    return null;
  };
  const icons = [];
  for (const svg of document.querySelectorAll("svg")) {
    const box = svg.getBoundingClientRect();
    if (box.width < 8 || box.width > 40 || box.height < 8 || box.height > 40) continue;
    if (svg.parentElement?.closest("svg")) continue;
    icons.push(tileOf(svg) ?? svg);
  }
  for (const element of document.querySelectorAll("span,div,kbd,i")) {
    if (isMark(element)) icons.push(element);
  }
  const marks = new Set(icons.filter((icon) => icon.tagName !== "svg"));
  const unique = [...new Set(icons)];
  icons.length = 0;
  icons.push(...unique);
  const inIcon = (node) => {
    for (const icon of icons) if (icon.contains(node)) return true;
    return false;
  };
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
  const describe = (element) => {
    const classes = typeof element.className === "string" ? element.className : element.getAttribute("class") ?? "";
    return element.tagName.toLowerCase() + (classes ? "." + classes.trim().split(/\\s+/).slice(0, 8).join(".") : "");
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
        const range = document.createRange();
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
        if (rects.length === 0) continue;
        const first = rects[0];
        const gap = first.left >= iconBox.right ? first.left - iconBox.right : iconBox.left >= first.right ? iconBox.left - first.right : -1;
        if (gap < 0 || gap > 24) continue;
        if (first.bottom < iconBox.top || first.top > iconBox.bottom) continue;
        // Text something else is drawn over (a field's value under its
        // overlay) is not what the eye lines the icon up with.
        const hit = document.elementFromPoint(first.left + Math.min(4, first.width / 2), first.top + first.height / 2);
        if (hit && !hit.contains(parent) && !parent.contains(hit)) continue;
        if (!best || gap < best.gap) best = { gap, first, rects, node, parent };
      }
      if (best) return { ...best, row: ancestor };
    }
    return null;
  };
  const findings = [];
  let skippedWrapped = 0;
  let centeredOnBlock = 0;
  let measured = 0;
  for (const old of document.querySelectorAll("[data-align-audit]")) old.removeAttribute("data-align-audit");
  icons.forEach((icon) => {
    if (!visible(icon)) return;
    if (icon.tagName === "svg" && [...marks].some((mark) => mark.contains(icon))) return;
    const partner = partnerOf(icon);
    if (!partner) return;
    const style = getComputedStyle(partner.parent);
    const metrics = metricsFor(style);
    const contentHeight = metrics.ascent + metrics.descent;
    const scale = partner.first.height / contentHeight;
    const baseline = partner.first.top + metrics.ascent * scale;
    const capMiddle = baseline - (metrics.cap * scale) / 2;
    const xMiddle = baseline - (metrics.x * scale) / 2;
    const box = icon.getBoundingClientRect();
    const iconMiddle = box.top + box.height / 2;
    const lines = new Set(partner.rects.map((rect) => Math.round(rect.top))).size;
    const rowStyle = getComputedStyle(partner.row);
    if (lines > 1 && rowStyle.alignItems === "center") {
      skippedWrapped++;
      return;
    }
    // A label with a line under it (a title and its description) is a block;
    // an icon centered on the whole block is placed on purpose.
    let column = partner.parent;
    while (column.parentElement && column.parentElement !== partner.row) column = column.parentElement;
    const columnBox = column.getBoundingClientRect();
    const blockMiddle = columnBox.top + columnBox.height / 2;
    const isBlock = column !== icon && !column.contains(icon) && columnBox.height > partner.first.height * 1.6;
    if (isBlock && Math.abs(iconMiddle - blockMiddle) <= 1.5 * scale) {
      centeredOnBlock++;
      return;
    }
    measured++;
    const offset = (iconMiddle - capMiddle) / scale;
    if (Math.abs(offset) < threshold) return;
    // A crop takes in only the part of a long label next to the icon.
    const textRight = Math.min(partner.first.right, Math.max(box.right, partner.first.left) + ${TEXT_CROP_PX});
    const textLeft = Math.max(partner.first.left, Math.min(box.left, partner.first.right) - ${TEXT_CROP_PX});
    icon.setAttribute("data-align-audit", String(findings.length));
    findings.push({
      at: findings.length,
      offset: Math.round(offset * 100) / 100,
      offsetFromLowercase: Math.round(((iconMiddle - xMiddle) / scale) * 100) / 100,
      offsetFromBlock: isBlock ? Math.round(((iconMiddle - blockMiddle) / scale) * 100) / 100 : null,
      kind: icon.tagName === "svg" ? "icon" : "mark",
      icon: describe(icon),
      text: partner.node.textContent.trim().slice(0, 60),
      textElement: describe(partner.parent),
      font: style.fontWeight + " " + style.fontSize + "/" + style.lineHeight,
      components: componentsOf(icon),
      side: partner.first.left >= box.right ? "text after" : "text before",
      zoom: Math.round(scale * 100) / 100,
      box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
      line: { left: partner.first.left, right: partner.first.right, top: partner.first.top, bottom: partner.first.bottom, baseline, capMiddle, xMiddle, textLeft, textRight, cut: textRight < partner.first.right, cutLeft: textLeft > partner.first.left },
      iconMiddle,
    });
  });
  return { centeredOnBlock, findings, measured, skippedWrapped };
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

const OVERLAY = (finding) => `(() => {
  const f = ${JSON.stringify(finding)};
  const layer = document.createElement("div");
  layer.id = "__alignAudit";
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const left = Math.min(f.box.left, f.line.textLeft) - ${CROP_PAD_PX};
  const right = Math.max(f.box.right, f.side === "text after" ? f.line.textRight : 0) + ${CROP_PAD_PX};
  // Drawn only where there is no ink (each side of the icon and past the
  // label), so the lines never hide the letters they measure.
  const spans = f.side === "text after"
    ? [[left, f.box.left], [f.box.right, f.line.left], [f.line.textRight, right]]
    : [[left, f.line.textLeft], [f.line.right, f.box.left], [f.box.right, right]];
  const rule = (y, color, dashed) => {
    for (const [from, to] of spans) {
      if (to - from < 1) continue;
      if (f.line.cut && from === f.line.textRight) continue;
      if (f.line.cutLeft && to === f.line.textLeft) continue;
      const line = document.createElement("div");
      line.style.cssText = "position:absolute;height:0;left:" + from + "px;width:" + (to - from) + "px;top:" + y + "px;border-top:1px " + (dashed ? "dashed " : "solid ") + color;
      layer.append(line);
    }
  };
  const outline = (b, color) => {
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;left:" + b.left + "px;top:" + b.top + "px;width:" + (b.right - b.left) + "px;height:" + (b.bottom - b.top) + "px;outline:1px solid " + color;
    layer.append(box);
  };
  outline(f.box, "rgba(220,38,38,.45)");
  rule(f.line.baseline, "rgba(100,100,100,.7)", true);
  rule(f.line.capMiddle, "rgb(37,99,235)");
  rule(f.iconMiddle, "rgb(220,38,38)");
  document.body.append(layer);
  return true;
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
  const screens = [];
  let measured = 0;
  let skippedWrapped = 0;
  let centeredOnBlock = 0;
  let shotCount = 0;

  const crop = async (file, finding) => {
    const left = Math.max(0, Math.min(finding.box.left, finding.line.textLeft) - CROP_PAD_PX);
    const right = Math.max(finding.box.right, finding.side === "text after" ? finding.line.textRight : 0) + CROP_PAD_PX;
    const top = Math.max(0, Math.min(finding.box.top, finding.line.top) - CROP_PAD_PX);
    const bottom = Math.max(finding.box.bottom, finding.line.bottom) + CROP_PAD_PX;
    const { data } = await app.cdp.send("Page.captureScreenshot", {
      captureBeyondViewport: true,
      clip: { height: bottom - top, scale: 3, width: right - left, x: left, y: top },
      format: "png",
      fromSurface: true,
    });
    writeFileSync(path.join(out, file), Buffer.from(data, "base64"));
  };

  // Each screen is measured a page at a time down its main scroller, since
  // only what is in the window has a place to measure and crop.
  const sweep = async (screen) => {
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

  const measure = async (place, screen) => {
    const result = await app.eval(MEASURE(threshold));
    measured += result.measured;
    skippedWrapped += result.skippedWrapped;
    centeredOnBlock += result.centeredOnBlock;
    screens.push({ found: result.findings.length, measured: result.measured, screen: place });
    for (const finding of result.findings) {
      const key = `${finding.icon} | ${finding.textElement} | ${Math.round(finding.offset * 2) / 2}`;
      const known = groups.get(key);
      if (known) {
        known.count += 1;
        if (!known.screens.includes(screen)) known.screens.push(screen);
        continue;
      }
      const n = ++shotCount;
      const entry = { ...finding, count: 1, n, screens: [screen] };
      groups.set(key, entry);
      await crop(`${n}.png`, finding);
      await app.eval(OVERLAY(finding));
      await crop(`${n}-lines.png`, finding);
      await app.eval(`document.getElementById("__alignAudit")?.remove()`);
      // The same place with the icon moved by its offset, which is what a fix
      // has to do.
      await app.eval(`(() => {
        const icon = document.querySelector('[data-align-audit="${finding.at}"]');
        if (icon) icon.style.translate = "0 ${-finding.offset}px";
        return true;
      })()`);
      await sleep(50);
      await crop(`${n}-moved.png`, finding);
      await app.eval(`(() => {
        const icon = document.querySelector('[data-align-audit="${finding.at}"]');
        if (icon) icon.style.translate = "";
        return true;
      })()`);
    }
  };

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
    await sweep("command menu");
    await words.commandMenu.close();
    await words.settings.open();
    const nav = words.find("navigation", "Settings");
    for (const section of await settingsSections(app)) {
      await nav.button(section).click();
      await sweep(`Settings › ${section}`);
    }
  }

  const findings = [...groups.values()].toSorted(
    (a, b) => Math.abs(b.offset) - Math.abs(a.offset),
  );
  const report = { centeredOnBlock, findings, measured, screens, skippedWrapped, threshold };
  writeFileSync(path.join(out, "findings.json"), JSON.stringify(report, null, 2));
  return {
    findings: findings.length,
    measured,
    out,
    centeredOnBlock,
    screens: screens.length,
    skippedWrapped,
  };
};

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
