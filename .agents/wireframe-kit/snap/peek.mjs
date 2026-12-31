// node .agents/wireframe-kit/snap/peek.mjs <state> [<target> …] [--depth n]
// Shows elements of a library state as compact HTML, found by the wireframe skill's
// own snap() in a headless Chromium (chrome.mjs), so a part can clone one, restyle it or
// write new markup in its classes without reading the whole snapshot. A <target> is the
// element's words ("What's new") or a JSON target ('{"role":"button","text":"Send"}');
// with none, the page's body. One that matches several prints each with its nth, and one
// that matches nothing prints the names close to it. Pictures and icons print as stubs;
// children past --depth (3, or 1 for several) as a count.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { launch } from "../chrome.mjs";
import { SKILL } from "../kit.mjs";
import { LIBRARY, loadState, stateNames } from "./lib.mjs";

const USAGE = `usage: node peek.mjs <state> [<words or JSON target> …] [--depth n]`;
const fail = (/** @type {string} */ message) => {
  console.error(message);
  process.exit(1);
};
const { positionals, values } = parseArgs({ allowPositionals: true, options: { depth: { type: "string" }, help: { type: "boolean", short: "h" } } });
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const [state, ...targetArgs] = positionals;
if (!state) fail(USAGE);
if (!stateNames().includes(state)) fail(`no state named "${state}" in ${LIBRARY}: ${stateNames().length ? `pick one from ${LIBRARY}/INDEX.md` : "it has none yet (SNAPSHOTS.md says how to fill it)"}`);
const targets = targetArgs.map((arg) => {
  if (!arg.trim().startsWith("{")) return arg;
  try {
    return JSON.parse(arg);
  } catch (error) {
    return fail(`${arg} is not JSON: ${error instanceof Error ? error.message : error}`);
  }
});
const pages = { [state]: loadState(state) };
const runtime = fs.readFileSync(path.join(SKILL, "snapshot-frames.js"), "utf8");

/** How many of a target's matches print when it has several. */
const SEVERAL = 8;
/** Runs in the page: what snap()'s $ finds for each target, printed, or why it finds nothing. */
const SHOW = `(() => {
  const SKIP = new Set(["style", "data-snapshot-scroll", "data-tid", "tabindex", "aria-hidden", "data-state", "dir"]);
  const show = (node, level, pad, depth) => {
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/\\s+/g, " ").trim();
      return t ? pad + (t.length > 120 ? t.slice(0, 120) + "…" : t) + "\\n" : "";
    }
    if (node.nodeType !== 1) return "";
    const tag = node.tagName.toLowerCase();
    const attrs = [...node.attributes]
      .filter((a) => !SKIP.has(a.name) && !a.name.startsWith("data-radix"))
      .map((a) => " " + a.name + '="' + (a.value.startsWith("data:") ? "data:…" : a.value.length > 400 ? a.value.slice(0, 400) + "…" : a.value) + '"')
      .join("");
    if (tag === "svg") return pad + "<svg" + attrs.replace(/ (xmlns|viewBox|fill|width|height)="[^"]*"/g, "") + ">…</svg>\\n";
    const kids = [...node.childNodes].filter((c) => c.nodeType === 1 || (c.nodeType === 3 && c.nodeValue.trim()));
    if (kids.length === 0) return pad + "<" + tag + attrs + "></" + tag + ">\\n";
    if (level >= depth) return pad + "<" + tag + attrs + ">…" + kids.length + " inside…</" + tag + ">\\n";
    return pad + "<" + tag + attrs + ">\\n" + kids.map((k) => show(k, level + 1, pad + "  ", depth)).join("") + pad + "</" + tag + ">\\n";
  };
  const depth = ${JSON.stringify(values.depth === undefined ? undefined : Number(values.depth))};
  const out = [];
  snap(${JSON.stringify(state)}, ($) => {
    const targets = ${JSON.stringify(targets)};
    if (targets.length === 0) out.push({ found: show($.root.el, 0, "", depth ?? 3) });
    for (const target of targets) {
      const asked = typeof target === "string" ? { text: target } : target;
      try {
        out.push({ found: show($(target).el, 0, "", depth ?? 3) });
      } catch (error) {
        const several = [];
        if (asked.nth === undefined)
          try {
            for (;;) several.push($({ ...asked, nth: several.length + 1 }).el);
          } catch {}
        if (several.length > 1)
          out.push({ found: several.slice(0, ${SEVERAL}).map((el, i) => "nth " + (i + 1) + " of " + several.length + "\\n" + show(el, 0, "", depth ?? 1)).join("") });
        else out.push({ failed: error.message });
      }
    }
  });
  return out;
})()`;

const { page, close } = await launch();
try {
  const data = JSON.stringify({ sheets: {}, pages }).replace(/</g, "\\u003c");
  await page.evaluate(`(() => {
    const s = document.createElement("script");
    s.type = "application/json";
    s.id = "wireframe-snapshots";
    s.textContent = ${JSON.stringify(data)};
    document.head.append(s);
  })()`);
  await page.evaluate(runtime);
  /** @type {{ found?: string, failed?: string }[]} */
  const shown = await page.evaluate(SHOW);
  for (const [i, { found, failed }] of shown.entries()) {
    if (shown.length > 1) console.log(`${i ? "\n" : ""}== ${targetArgs[i]}`);
    if (found !== undefined) process.stdout.write(found);
    else {
      console.log(failed);
      process.exitCode = 1;
    }
  }
} finally {
  close();
}
