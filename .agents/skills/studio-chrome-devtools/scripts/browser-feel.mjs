#!/usr/bin/env node
// Measures how a web page feels in a browser, from what a person does in it:
// opening a page, scrolling, typing, going back. It drives one tab over CDP,
// so the same script times Chrome and the app's in-app browser, and its
// numbers are comparable between the two on one computer.
//
//   node browser-feel.mjs run --cdp <port> --label chrome --open [--rounds 5] [--out chrome.json]
//   node browser-feel.mjs run --cdp <port> --label instrument --take   # the web page the app has up
//   node browser-feel.mjs report chrome.json instrument.json
//
// `run` serves its own test pages on 127.0.0.1 and waits for a tab showing
// its start page: `--open` makes one (Chrome), `--take` uses the web page the
// app already shows, and with neither the caller opens the address in the app
// (`omnibar.go`). Everything after that is the
// page's own navigation, input sent as the browser's own events, and timings
// the page takes of itself.
//
// What each number is:
//   load        ms from the navigation's start to first paint (fcp), largest
//               paint (lcp) and the load event, and how many requests it made
//   many        the same for a local page of 300 small uncached files, where
//               the cost of each request shows and the network does not
//   scroll      frames the page drew during 120 wheel turns of 50 px: how many
//               took over 1.5 frames (late), and the longest
//   type        ms from a key sent to the frame that shows it, per key
//   back        ms from Back to the earlier page drawn again, and whether the
//               browser kept the page (bfcache) or loaded it again
import http from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";

const SERVER_PORT = 48911;
const ORIGIN = `http://127.0.0.1:${SERVER_PORT}`;
const MANY_FILES = 300;
/** How long a command waits for the browser's answer before the run fails. */
const ANSWER_MS = 20_000;
const SITES = [
  "https://en.wikipedia.org/wiki/Web_browser",
  "https://www.theverge.com/",
  "https://github.com/electron/electron",
];

const page = (title, body) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:16px system-ui;margin:24px}</style>${body}`;

const filler = (count) =>
  Array.from(
    { length: count },
    (_, index) =>
      `<section style="margin:12px 0;padding:16px;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.2);background:linear-gradient(90deg,hsl(${index % 360} 70% 92%),white)"><h3>Row ${index}</h3><p>${"The quick brown fox jumps over the lazy dog. ".repeat(4)}</p></section>`,
  ).join("");

function serve() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", ORIGIN);
    const send = (contentType, body) => {
      response.writeHead(200, {
        "cache-control": "no-store",
        "content-type": contentType,
      });
      response.end(body);
    };
    if (url.pathname.startsWith("/r/")) {
      const name = url.pathname.slice(3);
      if (name.endsWith(".css")) {
        send("text/css", `.c${parseInt(name)}{color:#123}`);
      } else if (name.endsWith(".js")) {
        send("text/javascript", `window.__n=(window.__n||0)+1`);
      } else {
        send(
          "image/svg+xml",
          `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#${(parseInt(name) * 9973).toString(16).padStart(6, "0").slice(0, 6)}"/></svg>`,
        );
      }
      return;
    }
    switch (url.pathname) {
      case "/start":
        return send("text/html", page("browser-feel start", "<p>Ready.</p>"));
      case "/many": {
        const files = Array.from({ length: MANY_FILES }, (_, index) =>
          index % 3 === 0
            ? `<link rel="stylesheet" href="/r/${index}.css">`
            : index % 3 === 1
              ? `<script src="/r/${index}.js"></script>`
              : `<img src="/r/${index}.svg" width="8" height="8">`,
        ).join("");
        return send("text/html", page("many", `<h1>Many files</h1>${files}`));
      }
      case "/long":
        return send("text/html", page("long", filler(600)));
      case "/type":
        return send(
          "text/html",
          page(
            "type",
            `<textarea id="box" rows="4" cols="60" autofocus></textarea>${filler(150)}`,
          ),
        );
      case "/a":
      case "/b":
        return send(
          "text/html",
          page(url.pathname, `<h1>${url.pathname}</h1>${filler(150)}`),
        );
      default:
        response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => {
    server.listen(SERVER_PORT, "127.0.0.1", () => resolve(server));
  });
}

/** One CDP connection to one tab. */
async function connect(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const waiting = new Map();
  const listeners = new Set();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== undefined) {
      const call = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) {
        call?.reject(new Error(`${call.method}: ${message.error.message}`));
      } else {
        call?.resolve(message.result);
      }
      return;
    }
    for (const listener of listeners) {
      listener(message);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      const id = nextId;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`${method}: no answer in ${ANSWER_MS / 1000} s`));
      }, ANSWER_MS);
      waiting.set(id, {
        method,
        reject,
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  /** Resolves with the next event of that name, or null after `timeout` ms. */
  const next = (method, timeout) =>
    new Promise((resolve) => {
      const listener = (message) => {
        if (message.method === method) {
          listeners.delete(listener);
          clearTimeout(timer);
          resolve(message.params);
        }
      };
      const timer = setTimeout(() => {
        listeners.delete(listener);
        resolve(null);
      }, timeout);
      listeners.add(listener);
    });
  const evaluate = async (expression) => {
    const { exceptionDetails, result } = await send("Runtime.evaluate", {
      awaitPromise: true,
      expression,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(
        `page script failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`,
      );
    }
    return result.value;
  };
  return { close: () => socket.close(), evaluate, next, send };
}

async function findTab(cdpPort, { open, take }) {
  const base = `http://127.0.0.1:${cdpPort}`;
  const start = `${ORIGIN}/start`;
  if (take) {
    const targets = await (await fetch(`${base}/json/list`)).json();
    const guests = targets.filter((target) => target.type === "webview");
    // The page of an earlier run rather than one an agent opened for itself.
    const guest =
      guests.find((target) => target.url.startsWith(ORIGIN)) ?? guests[0];
    if (!guest) {
      throw new Error("The app shows no web page to take.");
    }
    return guest.webSocketDebuggerUrl;
  }
  if (open) {
    await fetch(`${base}/json/new?${encodeURIComponent(start)}`, {
      method: "PUT",
    });
  } else {
    console.error(`Open ${start} in a tab of the app.`);
  }
  for (let waited = 0; waited < 120_000; waited += 500) {
    const targets = await (await fetch(`${base}/json/list`)).json();
    const tab = targets.find((target) => target.url.startsWith(start));
    if (tab) {
      return tab.webSocketDebuggerUrl;
    }
    await sleep(500);
  }
  throw new Error(`No tab showing ${start} after two minutes.`);
}

const READ_LOAD = `new Promise((resolve) => {
  const nav = performance.getEntriesByType("navigation")[0];
  const fcp = performance.getEntriesByName("first-contentful-paint")[0];
  let lcp = null;
  try {
    new PerformanceObserver((list) => {
      lcp = list.getEntries().at(-1)?.startTime ?? lcp;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
  setTimeout(() => resolve({
    fcp: fcp ? Math.round(fcp.startTime) : null,
    lcp: lcp === null ? null : Math.round(lcp),
    load: nav && nav.loadEventEnd > 0 ? Math.round(nav.loadEventEnd) : null,
    requests: performance.getEntriesByType("resource").length,
  }), 0);
})`;

async function load(tab, url, { reload = false, timeout = 30_000 } = {}) {
  const loaded = tab.next("Page.loadEventFired", timeout);
  if (reload) {
    // The page reloads itself with the cache off: `Page.reload` sent to a
    // `<webview>` over the app's debugging port reloads the app's window.
    await tab.send("Network.setCacheDisabled", { cacheDisabled: true });
    await tab.evaluate("void setTimeout(() => location.reload())");
  } else {
    await tab.send("Page.navigate", { url });
  }
  const fired = await loaded;
  if (reload) {
    await tab.send("Network.setCacheDisabled", { cacheDisabled: false });
  }
  await sleep(fired ? 700 : 0);
  return { ...(await tab.evaluate(READ_LOAD)), timedOut: fired === null };
}

async function scroll(tab) {
  await load(tab, `${ORIGIN}/long`);
  await tab.evaluate(`(() => {
    window.__frames = [];
    let last = performance.now();
    const tick = (now) => { window.__frames.push(now - last); last = now; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  })()`);
  await sleep(300);
  await tab.evaluate(`window.__frames.length = 0`);
  const began = performance.now();
  // Wheel turns one at a time, a frame apart: `Input.synthesizeScrollGesture`
  // answers for a `<webview>` and scrolls nothing.
  for (let turn = 0; turn < 120; turn += 1) {
    await tab.send("Input.dispatchMouseEvent", {
      deltaX: 0,
      deltaY: 50,
      type: "mouseWheel",
      x: 300,
      y: 300,
    });
    await sleep(16);
  }
  await sleep(200);
  const took = performance.now() - began;
  const { frames, scrolled } = await tab.evaluate(
    `({ frames: window.__frames.slice(), scrolled: Math.round(scrollY) })`,
  );
  const sorted = [...frames].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return {
    frame: Math.round(median * 10) / 10,
    frames: frames.length,
    late: frames.filter((frame) => frame > median * 1.5).length,
    longest: Math.round(sorted.at(-1) ?? 0),
    scrolled,
    took: Math.round(took),
  };
}

async function type(tab, keys = 40) {
  await load(tab, `${ORIGIN}/type`);
  await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await tab.evaluate(`(() => {
    const box = document.getElementById("box");
    box.focus();
    window.__shown = [];
    box.addEventListener("input", () => {
      requestAnimationFrame(() => window.__shown.push(Date.now()));
    });
  })()`);
  // A click in the box, so the keys go to this page whatever had the keyboard.
  const middle = await tab.evaluate(`(() => {
    const box = document.getElementById("box").getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
  for (const press of ["mousePressed", "mouseReleased"]) {
    await tab.send("Input.dispatchMouseEvent", {
      ...middle,
      button: "left",
      clickCount: 1,
      type: press,
    });
  }
  const sent = [];
  for (let index = 0; index < keys; index += 1) {
    const key = { code: "KeyA", key: "a", windowsVirtualKeyCode: 65 };
    sent.push(Date.now());
    await tab.send("Input.dispatchKeyEvent", {
      ...key,
      text: "a",
      type: "keyDown",
    });
    await tab.send("Input.dispatchKeyEvent", { ...key, type: "keyUp" });
    await sleep(60);
  }
  await sleep(200);
  const { shown, typed } = await tab.evaluate(
    `({ shown: window.__shown, typed: document.getElementById("box").value.length })`,
  );
  const waits = shown
    .map((at, index) => at - sent[index])
    .sort((a, b) => a - b);
  return {
    keyMax: waits.at(-1) ?? null,
    keyMedian: waits[Math.floor(waits.length / 2)] ?? null,
    keyP95: waits[Math.floor(waits.length * 0.95)] ?? null,
    typed,
  };
}

async function back(tab, first, second) {
  await load(tab, first);
  await load(tab, second);
  const began = Date.now();
  await tab.evaluate(`void history.back()`);
  for (let waited = 0; waited < 20_000; waited += 20) {
    const shown = await tab
      .evaluate(
        `(window.__shownAgain && window.__shownAgain.at >= ${began} && location.href.split("#")[0] === ${JSON.stringify(first)}) ? window.__shownAgain : null`,
      )
      .catch(() => null);
    if (shown) {
      return { back: shown.at - began, kept: shown.persisted };
    }
    await sleep(20);
  }
  return { back: null, kept: null };
}

async function run({ cdp, label, open, out, rounds, sites, take }) {
  const server = await serve();
  const tab = await connect(await findTab(cdp, { open, take }));
  await tab.send("Page.enable");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `performance.setResourceTimingBufferSize(2000);
    addEventListener("pageshow", (event) => {
      requestAnimationFrame(() => { window.__shownAgain = { at: Date.now(), persisted: event.persisted }; });
    });`,
  });
  const userAgent = await tab.evaluate("navigator.userAgent");
  const viewport = await tab.evaluate(
    "({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio })",
  );
  const results = [];
  for (let round = 0; round < rounds; round += 1) {
    const result = {
      many: await load(tab, `${ORIGIN}/many`),
      scroll: await scroll(tab),
      type: await type(tab),
      "back local": await back(tab, `${ORIGIN}/a`, `${ORIGIN}/b`),
    };
    for (const site of sites) {
      const name = new URL(site).hostname.replace(/^www\./, "");
      // The first visit fills the cache; the reload fetches everything again.
      const visit = await load(tab, site);
      result[`${name} visit`] = visit;
      result[`${name} reload`] = await load(tab, site, { reload: true });
    }
    if (sites.length > 0) {
      result["back site"] = await back(tab, sites[0], `${ORIGIN}/b`);
    }
    results.push(result);
    console.error(`round ${round + 1} of ${rounds} done`);
  }
  await load(tab, `${ORIGIN}/start`);
  tab.close();
  // A browser keeps its connections to the test pages open.
  server.closeAllConnections();
  server.close();
  const record = { label, results, userAgent, viewport };
  if (out) {
    writeFileSync(out, JSON.stringify(record, null, 2));
  }
  console.log(table([record]));
}

const median = (values) => {
  const sorted = values
    .filter((value) => typeof value === "number")
    .sort((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
};

/** Each scenario's metrics as the median over a record's rounds, one column per record. */
function table(records) {
  const rows = new Map();
  for (const record of records) {
    for (const result of record.results) {
      for (const [scenario, metrics] of Object.entries(result)) {
        for (const [metric, value] of Object.entries(metrics)) {
          const key = `${scenario} · ${metric}`;
          const row = rows.get(key) ?? new Map();
          row.set(record.label, [...(row.get(record.label) ?? []), value]);
          rows.set(key, row);
        }
      }
    }
  }
  const labels = records.map((record) => record.label);
  const lines = [
    `| what | ${labels.join(" | ")} |`,
    `| --- | ${labels.map(() => "---:").join(" | ")} |`,
  ];
  for (const [key, row] of rows) {
    const cells = labels.map((label) => {
      const values = row.get(label) ?? [];
      if (values.some((value) => typeof value === "boolean")) {
        return `${values.filter(Boolean).length} of ${values.length}`;
      }
      const middle = median(values);
      return middle === null ? "none" : String(middle);
    });
    lines.push(`| ${key} | ${cells.join(" | ")} |`);
  }
  return [
    ...records.map(
      (record) =>
        `${record.label}: ${record.results.length} rounds, ${record.viewport.width}x${record.viewport.height} at ${record.viewport.ratio}x, ${record.userAgent}`,
    ),
    "",
    ...lines,
  ].join("\n");
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    cdp: { type: "string" },
    label: { type: "string" },
    "no-sites": { type: "boolean" },
    open: { type: "boolean" },
    take: { type: "boolean" },
    out: { type: "string" },
    rounds: { default: "5", type: "string" },
  },
});
const [command, ...files] = positionals;
if (command === "run" && values.cdp && values.label) {
  await run({
    cdp: Number(values.cdp),
    label: values.label,
    open: values.open === true,
    out: values.out,
    rounds: Number(values.rounds),
    sites: values["no-sites"] ? [] : SITES,
    take: values.take === true,
  });
} else if (command === "report" && files.length > 0) {
  console.log(
    table(files.map((file) => JSON.parse(readFileSync(file, "utf8")))),
  );
} else {
  console.error(
    "browser-feel.mjs run --cdp <port> --label <name> [--open | --take] [--rounds 5] [--no-sites] [--out file.json]\nbrowser-feel.mjs report <file.json>...",
  );
  process.exit(1);
}
