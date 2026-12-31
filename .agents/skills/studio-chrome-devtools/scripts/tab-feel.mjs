// Times what a person feels moving between tabs that show web pages: a switch
// to a page tab, a switch to another tab group, a new page tab opened at an
// address, a page opened beside a chat as a second side, and a resize with
// a page up, each with 5, 20 and 50 page tabs open across tab groups. It
// boots nothing: it drives a running instance.
//
//   node studio-drive.mjs run tab-feel.mjs --allow-reload --quiet --clean-room tab-feel
//   node studio-drive.mjs run tab-feel.mjs --quiet --clean-room tab-feel --args '{"tabs":[20],"counts":false,"out":"normal.json"}'
//   node tab-feel.mjs report normal.json background.json
//
// The pages are its own, served on 127.0.0.1, each one flat color, so a
// picture of the window says which page the pane shows. Every timing runs
// from the input event of the person's action (a tab or a tab group's row
// pressed, Return in a new tab's box), by the event's own timestamp, to:
//
//   handler   the window's main thread taking the input
//   parked    the pool taking the page left off its slot; one taken off
//             before `placed` leaves the pane bare until then
//   placed    the pool putting the page's guest over its slot (its container
//             restyled to take input), which is the app's own work: the
//             handler, React, the slot measured
//   mount     a new guest's element added to the window (a discarded page, a
//             new tab)
//   request   the page's request reaching the local server, so what comes
//             before it is the app's setup and not the network
//   navigate  the guest's did-navigate
//   paint     the page's own first contentful paint, by its clock
//   shown     the first picture of the window (CDP screencast, about 160 px
//             wide) whose pane is the page's color. This is the frame that
//             shows the result, whatever the page was: parked, asleep or
//             gone. It is the compositor's frame time, to one frame, and
//             leaves out the display's own scan-out
//   blank     how long before `shown` the pane was neither the page left nor
//             the page asked for
//
// A page is awake while parked under 5 s, asleep once its guest is hidden
// (`visibility: hidden` on its container), and discarded once its guest is
// gone, which `debug.drive.discardPage` does as the app does it. With a
// `memoryLevelFile` (the file the instance was booted with as
// `INSTRUMENT_MEMORY_LEVEL_FILE`) the run waits 10 minutes and lets a critical
// memory level choose the pages, by the app's own clocks.
//
// Resizes sample every frame of the window, after its layout, for whether the
// guest's box is its slot's box: frames, frames in disagreement, the largest
// gap in px, and how many times the page up and the parked pages were resized.
// A window held off screen takes a new size about once a second and draws no
// frame between, so the window resize's frames say little there: read it on
// an instance booted `--visible`.
//
// With `counts` (the default, which needs --allow-reload) each action is then
// repeated under perf-probe-page.js for what does not move with load: React
// commits and fibers, RPC messages, and guest restyles. Timings from that
// pass are not reported.
//
// Args: `tabs` ([5, 20, 50]), `rounds` (7) of each quick action, `slowRounds`
// (5) of each that waits on sleep or a load, `counts` (true), `pictures`
// (true; false leaves the screencast off and `shown` out), `label` ("normal")
// for the record, `out` (a file for the record), `memoryLevelFile`, `only`
// (the actions to run, by the names the table gives them, with no resize),
// `openGapMs` (0; a wait before each page tab is opened, for a window's spare
// guest to be standing), `trace` (a folder).
//
// With `trace`, each action is run under the CPU profiler, which slows it,
// and the folder gets `readings-<tabs>.json`: every reading with a
// `timeline` of its inputs, each guest's restyles and each picture of the
// pane, in ms from the input, and the name of its `.cpuprofile` beside it.
// A page that loads in the action adds its own marks to the timeline: its
// navigation's start, request and response, its load, its first two
// animation frames and its size.
//
// The window keeps the tab groups of a run until the next run closes them.
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

import { installProbe } from "./perf-screens.mjs";
import { callRpc, evaluate, sleep } from "./studio-app.mjs";

const SERVER_PORT = 48_912;
const ORIGIN = `http://127.0.0.1:${SERVER_PORT}`;
/** How long a command waits for the app's answer before the run fails, naming it. */
const ANSWER_MS = 20_000;
/** How long a page may take to load from the local server. */
const LOAD_MS = 30_000;
/** `MEMORY_PROTECTION_MS` in page-lifetime.ts, and a little over. */
const MEMORY_WAIT_MS = 10.5 * 60_000;
const COLORS = [
  [220, 40, 40],
  [40, 160, 60],
  [40, 80, 220],
  [230, 200, 40],
  [40, 200, 210],
  [200, 60, 200],
];

const pageUrl = (index, open) =>
  `${ORIGIN}/p/${index}${open === undefined ? "" : `?open=${open}`}`;
const colorOf = (url) => {
  const index = Number(/\/p\/(\d+)/.exec(url ?? "")?.[1] ?? Number.NaN);
  return Number.isNaN(index) ? -1 : index % COLORS.length;
};

/** Fails by name when `promise` has not settled in `ms`. */
export function answer(name, promise, ms = ANSWER_MS) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`${name}: no answer in ${ms / 1000} s`));
      }, ms);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

/** The test pages, and when each address was last asked for. */
function serve() {
  const hits = new Map();
  const server = http.createServer((request, response) => {
    const url = `${ORIGIN}${request.url}`;
    hits.set(url, Date.now());
    const color = colorOf(url);
    if (color === -1) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-type": "text/html",
    });
    response.end(`<!doctype html><meta charset="utf-8"><title>tab-feel ${request.url}</title>
<body style="margin:0;background:rgb(${COLORS[color].join(",")});font:16px system-ui"><p style="margin:16px">${request.url}</p>
<script>
window.__feel = { paint: null, resizes: 0, marks: [] };
{
  const skew = Date.now() - (performance.timeOrigin + performance.now());
  const mark = (what, at = performance.now()) => window.__feel.marks.push({ at: performance.timeOrigin + at + skew, what });
  mark("navigation start", 0);
  mark("script runs, " + document.visibilityState);
  document.addEventListener("visibilitychange", () => mark("visibility " + document.visibilityState));
  requestAnimationFrame((time) => { mark("first animation frame"); requestAnimationFrame(() => mark("second animation frame")); });
  addEventListener("DOMContentLoaded", () => mark("DOMContentLoaded"));
  addEventListener("load", () => { mark("load"); const [n] = performance.getEntriesByType("navigation"); for (const key of ["fetchStart", "requestStart", "responseStart", "responseEnd"]) mark(key, n[key]); });
  addEventListener("resize", () => mark("resize " + innerWidth + "x" + innerHeight));
  mark("size " + innerWidth + "x" + innerHeight);
}
addEventListener("resize", () => { window.__feel.resizes += 1; });
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    if (entry.name === "first-contentful-paint") {
      window.__feel.paint = performance.timeOrigin + entry.startTime + (Date.now() - (performance.timeOrigin + performance.now()));
    }
  }
}).observe({ buffered: true, type: "paint" });
</script>`);
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error) => {
      reject(
        new Error(
          `The test pages could not be served on ${ORIGIN}: ${error.message}`,
        ),
      );
    });
    server.listen(SERVER_PORT, "127.0.0.1", () => {
      resolve({
        hits,
        stop: () => {
          // A browser keeps its connections to the test pages open.
          server.closeAllConnections();
          server.close();
        },
      });
    });
  });
}

// What the window's page records while a run drives it: each input by its own
// timestamp and when a listener first ran, each guest container's mounts and
// restyles, each guest's load events, and, during a resize, the slot's box
// against the guest's at every frame. A run takes the place of the record an
// earlier run left in the window.
const IN_WINDOW = `(() => {
  window.__tabFeel?.stop();
  const feel = { events: [], inputs: [], sampling: null };
  window.__tabFeel = feel;
  const stopping = new AbortController();
  const observers = [];
  const observe = (target, options, heard) => {
    const observer = new MutationObserver(heard);
    observer.observe(target, options);
    observers.push(observer);
  };
  feel.stop = () => {
    stopping.abort();
    observers.forEach((observer) => observer.disconnect());
    feel.sampling?.();
  };
  const targetOf = (webview) => decodeURIComponent((webview.getAttribute("partition") ?? "").split(":").pop());
  // A guest goes by its tab's visit, which is the tab's own id only on its first.
  const tabOf = (webview) => {
    const target = targetOf(webview);
    const tab = window.__studioDrive.windowTabs().tabs.tabs.find((each) => (each.visitId ?? each.id) === target);
    return tab?.id ?? target;
  };
  const isGuest = (node) =>
    node instanceof HTMLElement && !("spare" in node.dataset) && node.firstElementChild?.tagName === "WEBVIEW" && targetOf(node.firstElementChild).startsWith("tab_");
  const containers = () => [...document.querySelectorAll("body > div")].filter(isGuest);
  const styleOf = (container) => ({
    opacity: container.style.opacity,
    shown: container.style.pointerEvents === "auto",
    visibility: container.style.visibility,
  });
  const watch = (container) => {
    const webview = container.firstElementChild;
    const tab = tabOf(webview);
    const note = (kind, more) => feel.events.push({ at: performance.now(), kind, tab, ...more });
    note("mount", styleOf(container));
    observe(container, { attributeFilter: ["style"], attributes: true }, () => note("restyle", styleOf(container)));
    for (const kind of ["did-start-loading", "did-navigate", "dom-ready", "did-stop-loading"]) {
      webview.addEventListener(kind, (event) => note(kind, { url: event.url }), { signal: stopping.signal });
    }
  };
  observe(document.body, { childList: true }, (records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (isGuest(node)) watch(node);
      }
      for (const node of record.removedNodes) {
        if (isGuest(node)) feel.events.push({ at: performance.now(), kind: "unmount", tab: tabOf(node.firstElementChild) });
      }
    }
  });
  containers().forEach(watch);
  for (const type of ["pointerdown", "pointerup", "click", "keydown"]) {
    addEventListener(type, (event) => feel.inputs.push({ at: event.timeStamp, handled: performance.now(), key: event.key, type }), { capture: true, signal: stopping.signal });
  }
  feel.take = () => {
    const taken = {
      events: feel.events,
      inputs: feel.inputs,
      origin: performance.timeOrigin,
      skew: Date.now() - (performance.timeOrigin + performance.now()),
    };
    feel.events = [];
    feel.inputs = [];
    return taken;
  };
  feel.guests = () => containers().map((container) => {
    const webview = container.firstElementChild;
    let url = "";
    let loading = true;
    try {
      url = webview.getURL();
      loading = webview.isLoading();
    } catch {}
    const box = container.getBoundingClientRect();
    return {
      asleep: container.style.visibility === "hidden",
      box: { height: box.height, width: box.width, x: box.x, y: box.y },
      loading,
      shown: container.style.pointerEvents === "auto",
      tab: tabOf(webview),
      target: targetOf(webview),
      url,
    };
  });
  feel.inPage = (tab, code) => {
    const container = containers().find((each) => tabOf(each.firstElementChild) === tab);
    return container ? container.firstElementChild.executeJavaScript(code) : null;
  };
  const middle = (element) => {
    const box = element?.getBoundingClientRect();
    return box && box.width > 0 ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
  };
  feel.point = (selector) => middle(document.querySelector(selector));
  feel.tabPoint = (index) => middle([...document.querySelectorAll("[data-group-up] [role=tab]")][index]);
  feel.startSampling = () => {
    const shown = containers().find((container) => container.style.pointerEvents === "auto");
    if (!shown) {
      return "no page is shown";
    }
    const gap = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
    const guest = shown.getBoundingClientRect();
    // The slot has no name of its own: it is the innermost element of the
    // pane whose box is the guest's while the window is at rest.
    let slot = null;
    for (const element of document.querySelectorAll("[data-group-up] [data-side-page] *")) {
      if (gap(element.getBoundingClientRect(), guest) < 0.5) slot = element;
    }
    if (!slot) {
      return "no element of the pane has the shown page's box";
    }
    const samples = [];
    const sample = () => {
      const box = slot.getBoundingClientRect();
      samples.push({ at: performance.now(), gap: gap(box, shown.getBoundingClientRect()), height: box.height, width: box.width, x: box.x });
    };
    // A frame is read after its layout and before any task that follows it:
    // from a resize observer made after the app's own when the slot resized,
    // which runs last before paint, and otherwise from a message posted in
    // the frame's animation callback, which is queued ahead of the
    // intersection observer the slot is followed with.
    let resizedInFrame = false;
    const resized = new ResizeObserver(() => {
      resizedInFrame = true;
      sample();
    });
    resized.observe(slot);
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      if (!resizedInFrame) sample();
      resizedInFrame = false;
    };
    let frame = requestAnimationFrame(function loop() {
      channel.port2.postMessage(0);
      frame = requestAnimationFrame(loop);
    });
    feel.sampling = () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      channel.port1.close();
      return { samples, tab: tabOf(shown.firstElementChild) };
    };
    return null;
  };
  feel.stopSampling = () => {
    const stopped = feel.sampling?.() ?? { samples: [], tab: null };
    feel.sampling = null;
    return stopped;
  };
  return true;
})()`;

/** A PNG's pixels, for the 8-bit RGB and RGBA pictures a screencast sends. */
export function decodePng(base64) {
  const png = Buffer.from(base64, "base64");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || channels === undefined || png[28] !== 0) {
    throw new Error("A window picture came as a PNG this reads no pixels of.");
  }
  const parts = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") {
      parts.push(png.subarray(at + 8, at + 8 + length));
    }
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft =
        x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      let predicted = 0;
      if (filter === 1) {
        predicted = left;
      } else if (filter === 2) {
        predicted = up;
      } else if (filter === 3) {
        predicted = (left + up) >> 1;
      } else if (filter === 4) {
        const estimate = left + up - upLeft;
        const [toLeft, toUp, toUpLeft] = [left, up, upLeft].map((each) =>
          Math.abs(estimate - each),
        );
        predicted =
          toLeft <= toUp && toLeft <= toUpLeft
            ? left
            : toUp <= toUpLeft
              ? up
              : upLeft;
      }
      pixels[y * stride + x] =
        (raw[y * (stride + 1) + 1 + x] + predicted) & 255;
    }
  }
  return {
    at: (x, y) => {
      const from = y * stride + x * channels;
      return [pixels[from], pixels[from + 1], pixels[from + 2]];
    },
    height,
    width,
  };
}

/** Which test page's color a pixel is, or -1 for none of them. */
function colorAt([red, green, blue]) {
  let best = -1;
  let nearest = 80;
  COLORS.forEach(([r, g, b], index) => {
    const distance = Math.hypot(red - r, green - g, blue - b);
    if (distance < nearest) {
      nearest = distance;
      best = index;
    }
  });
  return best;
}

const round = (value) => Math.round(value * 10) / 10;

/** Median and worst of the readings that have a value, and how many do. */
function spread(values) {
  const sorted = values
    .filter((value) => typeof value === "number" && !Number.isNaN(value))
    .sort((a, b) => a - b);
  return sorted.length === 0
    ? null
    : {
        median: round(sorted[Math.floor(sorted.length / 2)]),
        n: sorted.length,
        worst: round(sorted.at(-1)),
      };
}

const TIMINGS = [
  "handler",
  "parked",
  "placed",
  "mount",
  "request",
  "navigate",
  "paint",
  "shown",
  "blank",
];
const COUNTS = ["commits", "fibers", "rpcOut", "rpcIn", "restyles"];

export default async (app, args = {}) => {
  const { cdp, words } = app;
  const rounds = args.rounds ?? 7;
  const slowRounds = args.slowRounds ?? 5;
  const withPictures = args.pictures !== false;
  const say = (line) => {
    console.error(`tab-feel: ${line}`);
  };

  const inWindow = (name, expression, ms) =>
    answer(name, evaluate(cdp, expression), ms);
  const feel = (name, call, ms) =>
    inWindow(name, `window.__tabFeel.${call}`, ms);
  const rpc = (route, input) =>
    answer(`rpc ${route}`, callRpc(cdp, route, input));
  const send = (method, params) =>
    answer(`CDP ${method}`, cdp.send(method, params));
  const press = (chord) => answer(`press ${chord}`, words.press(chord));
  const look = () => inWindow("look", "window.__studioDrive.look()");
  const guests = () => feel("guests", "guests()");
  const guestOf = async (tab) =>
    (await guests()).find((guest) => guest.tab === tab);
  const until = async (name, check, ms = ANSWER_MS) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) {
        return value;
      }
      if (Date.now() > deadline) {
        throw new Error(`${name}: not so after ${ms / 1000} s`);
      }
      await sleep(100);
    }
  };
  const upGroup = async () => (await look()).groups.find((each) => each.isUp);
  const pageTabs = (group) =>
    group.sides[0].tabs.filter((tab) => tab.kind === "page");
  const upTab = (group) => group.sides[0].tabs.find((tab) => tab.isUp);

  const mouse = (type, point, more = {}) =>
    send("Input.dispatchMouseEvent", {
      type,
      x: point.x,
      y: point.y,
      ...more,
    });
  /** A press as a person makes one: the pointer rests there, then goes down and up. */
  const click = async (name, where, { holdMs = 50 } = {}) => {
    const point = await feel(name, where);
    if (!point) {
      throw new Error(`${name}: nothing on screen at ${where}`);
    }
    await mouse("mouseMoved", point);
    await sleep(120);
    await mouse("mousePressed", point, { button: "left", clickCount: 1 });
    await sleep(holdMs);
    await mouse("mouseReleased", point, { button: "left", clickCount: 1 });
  };
  /** Where a tab of the group up is in its strip, which lists them in the group's order. */
  const tabPlace = async (tab) => {
    const index = (await upGroup()).sides[0].tabs.findIndex(
      (each) => each.id === tab,
    );
    return `tabPoint(${index})`;
  };
  const rowPlace = (group) =>
    `point(${JSON.stringify(`[data-group-row="${group}"]`)})`;

  // --- window pictures ---
  const pictures = { frames: [], isKept: false };
  const stopHearing = cdp.on((message) => {
    if (message.method !== "Page.screencastFrame") {
      return;
    }
    const { data, metadata, sessionId } = message.params;
    if (pictures.isKept) {
      pictures.frames.push({ at: metadata.timestamp * 1000, data });
    }
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const setPictures = async (on) => {
    if (!withPictures) {
      return;
    }
    await (on
      ? send("Page.startScreencast", {
          everyNthFrame: 1,
          format: "png",
          maxHeight: 110,
          maxWidth: 160,
        })
      : send("Page.stopScreencast"));
  };

  const hasProbe = () =>
    inWindow("the probe", "Boolean(window.__perfProbe)");
  let counting = false;

  /**
   * One action, from its input to the page it asks for being shown: `act`
   * makes the input, `target` is the tab whose page it brings up, and
   * `settle` returns once that page is up.
   */
  const measure = async ({
    act,
    hasBlank = true,
    input,
    settle,
    target,
    url,
  }) => {
    const before = (await guests()).find((guest) => guest.shown);
    const size = (await look()).window;
    if (counting) {
      await inWindow("probe reset", "window.__perfProbe.reset()");
    }
    await feel("take", "take()");
    pictures.frames = [];
    pictures.isKept = true;
    if (args.trace) {
      await send("Profiler.enable");
      await send("Profiler.setSamplingInterval", { interval: 200 });
      await send("Profiler.start");
    }
    await act();
    await settle();
    const profile = args.trace
      ? (await send("Profiler.stop")).profile
      : undefined;
    if (counting) {
      await sleep(1000);
    }
    pictures.isKept = false;
    const taken = await feel("take", "take()");
    const acted = taken.inputs.findLast(
      (each) => each.type === input.type && (!input.key || each.key === input.key),
    );
    if (!acted) {
      throw new Error(
        `The window heard no ${input.key ?? input.type} from the action.`,
      );
    }
    const epoch = (at) => taken.origin + at + taken.skew;
    const of = taken.events.filter(
      (event) => event.tab === target() && event.at >= acted.at,
    );
    const first = (matches) => {
      const event = of.find(matches);
      return event ? event.at - acted.at : null;
    };
    const parked = taken.events.find(
      (event) =>
        event.tab === before?.tab &&
        event.tab !== target() &&
        event.at >= acted.at &&
        event.shown === false,
    );
    const reading = {
      handler: acted.handled - acted.at,
      mount: first((event) => event.kind === "mount"),
      navigate: first(
        (event) => event.kind === "did-navigate" && event.url !== "about:blank",
      ),
      parked: parked ? parked.at - acted.at : null,
      placed: first((event) => event.shown === true),
      restyles: taken.events.filter((event) => event.kind === "restyle").length,
    };
    const hit = url === undefined ? undefined : serverHits.get(url);
    if (hit !== undefined && hit >= epoch(acted.at) - 5) {
      reading.request = hit - epoch(acted.at);
      const paint = await feel(
        "the page's first paint",
        `inPage(${JSON.stringify(target())}, "window.__feel?.paint ?? null")`,
      );
      reading.paint = paint === null ? null : paint - epoch(acted.at);
    }
    const shown = await guestOf(target());
    const wanted = colorOf(shown?.url);
    const left = colorOf(before?.url);
    if (withPictures && !counting && shown && wanted !== left) {
      const middle = {
        x: (shown.box.x + shown.box.width / 2) / size.width,
        y: (shown.box.y + shown.box.height / 2) / size.height,
      };
      let blankFrom;
      for (const frame of pictures.frames) {
        if (frame.at < epoch(acted.at)) {
          continue;
        }
        const picture = decodePng(frame.data);
        const color = colorAt(
          picture.at(
            Math.round(middle.x * picture.width),
            Math.round(middle.y * picture.height),
          ),
        );
        if (color === wanted) {
          reading.shown = frame.at - epoch(acted.at);
          if (hasBlank) {
            reading.blank = blankFrom === undefined ? 0 : frame.at - blankFrom;
          }
          break;
        }
        if (color !== left) {
          blankFrom ??= frame.at;
        }
      }
      reading.shown ??= null;
    }
    let marks = [];
    if (args.trace && hit !== undefined && hit >= epoch(acted.at) - 5) {
      marks =
        (await feel(
          "the page's marks",
          `inPage(${JSON.stringify(target())}, "window.__feel?.marks ?? []")`,
        )) ?? [];
    }
    if (args.trace) {
      const side = (tab) =>
        tab === target() ? "asked" : tab === before?.tab ? "left" : "other";
      const lines = [
        ...taken.inputs
          .filter((each) => each.at >= acted.at - 200)
          .map((each) => ({
            at: each.at - acted.at,
            what: `input ${each.type}, handled ${round(each.handled - each.at)} later`,
          })),
        ...taken.events
          .filter((event) => event.at >= acted.at)
          .map((event) => ({
            at: event.at - acted.at,
            what: `${side(event.tab)} ${event.kind} ${event.url ?? `shown=${event.shown} opacity=${event.opacity} visibility=${event.visibility}`}`,
          })),
      ];
      lines.push(
        ...marks.map((mark) => ({
          at: mark.at - epoch(acted.at),
          what: `page: ${mark.what}`,
        })),
      );
      if (hit !== undefined) {
        lines.push({ at: hit - epoch(acted.at), what: "request reaches the server" });
      }
      if (shown) {
        const middle = {
          x: (shown.box.x + shown.box.width / 2) / size.width,
          y: (shown.box.y + shown.box.height / 2) / size.height,
        };
        for (const frame of pictures.frames) {
          const picture = decodePng(frame.data);
          const color = colorAt(
            picture.at(
              Math.round(middle.x * picture.width),
              Math.round(middle.y * picture.height),
            ),
          );
          lines.push({
            at: frame.at - epoch(acted.at),
            what: `picture: ${color === wanted ? "asked" : color === left ? "left" : "neither"}`,
          });
        }
      }
      reading.timeline = lines
        .filter((line) => line.at > -50 && line.at < 400)
        .toSorted((a, b) => a.at - b.at)
        .map((line) => `${round(line.at)} ${line.what}`);
      traces += 1;
      writeFileSync(
        `${args.trace}/${traces}.cpuprofile`,
        JSON.stringify(profile),
      );
      reading.profile = `${traces}.cpuprofile`;
    }
    pictures.frames = [];
    if (counting) {
      const snapshot = await inWindow(
        "probe snapshot",
        "window.__perfProbe.snapshot({ components: 0, rpc: 8 })",
      );
      Object.assign(reading, {
        commits: snapshot.commits,
        fibers: snapshot.fibersRendered,
        rpcIn: snapshot.rpcIn.messages,
        rpcOut: snapshot.rpcOut.messages,
        rpcOutTop: snapshot.rpcOut.top.map((row) => `${row.n} ${row.path}`),
      });
    }
    return reading;
  };

  /** Until the tab's page is up in its slot and loaded, then a moment more. */
  const loaded = (tab) => async () => {
    await sleep(300);
    await until(
      "the page coming up",
      async () => {
        const guest = await guestOf(tab());
        return guest?.shown && !guest.loading && colorOf(guest.url) !== -1;
      },
      LOAD_MS,
    );
    await sleep(400);
  };
  const quiet = (ms) => () => sleep(ms);

  /** Whether a control acts on the press or on the click that ends it, read from a long press. */
  const actsOn = async (name, where) => {
    await feel("take", "take()");
    await click(name, where, { holdMs: 400 });
    await sleep(500);
    const taken = await feel("take", "take()");
    const up = taken.inputs.find((each) => each.type === "pointerup");
    return taken.events.some(
      (event) => event.kind === "restyle" && up && event.at < up.at,
    )
      ? "pointerdown"
      : "click";
  };

  /** Discards the pages of the tabs, each of which stays in its strip. */
  const discard = async (tabs) => {
    if (args.memoryLevelFile) {
      writeFileSync(args.memoryLevelFile, "critical");
    } else {
      for (const { tab, target } of await guests()) {
        if (tabs.includes(tab)) {
          await rpc("debug.drive.discardPage", { targetId: target });
        }
      }
    }
    // A normal level is read each minute, then each reading closes one page
    // of any tab group, the one out of sight longest first.
    const memoryMs = 90_000 + (await guests()).length * 6000;
    try {
      await until(
        "the pages being discarded",
        async () => {
          const live = new Set((await guests()).map((guest) => guest.tab));
          return tabs.every((tab) => !live.has(tab));
        },
        args.memoryLevelFile ? memoryMs : ANSWER_MS,
      );
    } finally {
      if (args.memoryLevelFile) {
        writeFileSync(args.memoryLevelFile, "normal");
      }
    }
    await sleep(300);
  };

  // --- the scene ---
  const build = async (count) => {
    if (count < 4) {
      throw new Error("A scene needs at least 4 page tabs, for two tab groups of two.");
    }
    await press("Meta+n");
    const start = await look();
    const keep = start.groups.find((each) => each.isUp).id;
    const others = start.groups
      .filter((each) => each.id !== keep)
      .map((each) => each.id);
    if (others.length > 0) {
      await inWindow(
        "close the earlier tab groups",
        `window.__studioDrive.closeGroups(${JSON.stringify(others)}, ${JSON.stringify(keep)})`,
      );
    }
    await until(
      "the earlier pages closing",
      async () => (await guests()).length === 0,
    );
    const groupCount = Math.max(2, Math.ceil(count / 5));
    let made = 0;
    for (let group = 0; group < groupCount; group += 1) {
      const size =
        Math.floor(count / groupCount) + (group < count % groupCount ? 1 : 0);
      if (group > 0) {
        const had = (await look()).groups.length;
        await press("Meta+n");
        await until(
          "a new tab group",
          async () => (await look()).groups.length > had,
        );
      }
      for (let tab = 0; tab < size; tab += 1) {
        if (tab > 0) {
          await press("Meta+t");
          await until(
            "a new tab",
            async () => upTab(await upGroup())?.kind === "screen",
          );
        }
        const url = pageUrl(made);
        made += 1;
        await inWindow(
          "open a page",
          `window.__studioDrive.openPage(${JSON.stringify(url)})`,
        );
        await until(
          `${url} loading`,
          async () =>
            (await guests()).some((guest) => guest.url === url && !guest.loading),
          LOAD_MS,
        );
      }
    }
    await sleep(1000);
    // A word that read the accessibility tree leaves it on, and the window
    // then keeps it up to date at every change.
    await send("Accessibility.disable").catch(() => {});
  };

  // --- the actions ---
  const switchTab = (tab, settle) =>
    measure({
      act: async () => click("switch tab", await tabPlace(tab)),
      input: { type: acts.tab },
      settle,
      target: () => tab,
    });
  const switchGroup = (group, tab, settle) =>
    measure({
      act: () => click("switch tab group", rowPlace(group)),
      input: { type: acts.row },
      settle,
      target: () => tab,
    });
  const waitAsleep = (tabs) =>
    until(
      "the pages out of sight going to sleep",
      async () => {
        const all = await guests();
        return tabs.every(
          (tab) => all.find((guest) => guest.tab === tab)?.asleep,
        );
      },
      40_000,
    );
  const acts = { row: "click", tab: "pointerdown" };
  let traces = 0;
  let opens = 0;

  const tabReadings = async (kind, reps) => {
    const readings = [];
    const tabs = pageTabs(await upGroup()).map((tab) => tab.id);
    const hidden = async () => {
      const up = upTab(await upGroup()).id;
      return tabs.filter((tab) => tab !== up);
    };
    while (readings.length < reps) {
      if (kind === "awake") {
        const [tab] = await hidden();
        const guest = await guestOf(tab);
        if (!guest || guest.asleep) {
          // Bring it up once, so the next switch to it finds it parked.
          await click("switch tab", await tabPlace(tab));
          await sleep(600);
          continue;
        }
        readings.push(await switchTab(tab, quiet(600)));
      } else if (kind === "asleep") {
        const waiting = await hidden();
        await waitAsleep(waiting);
        for (const tab of waiting.slice(0, reps - readings.length)) {
          readings.push(await switchTab(tab, quiet(900)));
        }
      } else {
        // A memory level discards every page old enough at once, so all of
        // the group's are read from one wait.
        const waiting = (await hidden()).slice(
          0,
          args.memoryLevelFile ? reps - readings.length : 1,
        );
        if (args.memoryLevelFile) {
          say(
            `waiting ${MEMORY_WAIT_MS / 60_000} minutes, until a critical memory level may discard the pages`,
          );
          await sleep(MEMORY_WAIT_MS);
        }
        await discard(waiting);
        for (const tab of waiting) {
          const reading = await measure({
            act: async () => click("switch tab", await tabPlace(tab)),
            input: { type: acts.tab },
            settle: loaded(() => tab),
            target: () => tab,
            url: (await look()).groups
              .flatMap((group) => group.sides[0].tabs)
              .find((each) => each.id === tab)?.address,
          });
          readings.push(reading);
        }
        if (args.memoryLevelFile) {
          break;
        }
      }
    }
    return readings;
  };

  const groupReadings = async (kind, reps) => {
    const readings = [];
    let turn = 0;
    while (readings.length < reps) {
      const groups = (await look()).groups;
      const others = groups.filter(
        (group) => !group.isUp && upTab(group)?.kind === "page",
      );
      // The last two groups in turn while their pages should be awake, every
      // group in turn otherwise, so each has been out of sight the longest.
      const group =
        kind === "awake"
          ? (others.find((each) => each.id === groups.at(-1).id) ??
            others.find((each) => each.id === groups.at(-2).id))
          : others[turn % others.length];
      turn += 1;
      const tab = upTab(group).id;
      const guest = await guestOf(tab);
      if (kind === "awake") {
        if (!guest || guest.asleep) {
          await click("switch tab group", rowPlace(group.id));
          await sleep(600);
          continue;
        }
        readings.push(await switchGroup(group.id, tab, quiet(600)));
      } else if (kind === "asleep") {
        await waitAsleep([tab]);
        readings.push(await switchGroup(group.id, tab, quiet(900)));
      } else {
        await discard([tab]);
        readings.push(
          await measure({
            act: () => click("switch tab group", rowPlace(group.id)),
            input: { type: acts.row },
            settle: loaded(() => tab),
            target: () => tab,
            url: upTab(group).address,
          }),
        );
      }
    }
    return readings;
  };

  const openReadings = async (reps) => {
    const readings = [];
    for (let rep = 0; rep < reps; rep += 1) {
      const group = await upGroup();
      const had = group.sides[0].tabs.length;
      // A color the page up does not have, so a picture tells them apart.
      const up = colorOf(upTab(group).address);
      opens += 1;
      const url = pageUrl((up + 3) % COLORS.length, opens);
      await new Promise((resolve) => setTimeout(resolve, args.openGapMs ?? 0));
      await press("Meta+t");
      await until(
        "a new tab",
        async () => upTab(await upGroup())?.kind === "screen",
      );
      await sleep(300);
      await send("Input.insertText", { text: url });
      await sleep(200);
      let tab;
      const opened = async () => {
        tab ??= (await guests()).find((guest) => guest.url === url)?.tab;
        return tab;
      };
      readings.push(
        await measure({
          act: () => press("Enter"),
          input: { key: "Enter", type: "keydown" },
          settle: async () => {
            await until("the new page's guest", opened, LOAD_MS);
            await loaded(() => tab)();
          },
          target: () => tab,
          url,
        }),
      );
      await press("Meta+w");
      await until(
        "the new tab closing",
        async () => (await upGroup()).sides[0].tabs.length === had,
      );
      await sleep(400);
    }
    return readings;
  };

  // A page opened beside a chat: a new tab group whose new chat is written
  // in, so a pick in the command menu opens across from it as a second
  // side, as a link pressed in a chat does. The side comes up as an empty
  // card and slides in, so `blank` says nothing here.
  const splitReadings = async (reps) => {
    const readings = [];
    for (let rep = 0; rep < reps; rep += 1) {
      const before = await look();
      const had = before.groups.length;
      await press("Meta+n");
      await until(
        "a new tab group",
        async () => (await look()).groups.length > had,
      );
      await sleep(400);
      await send("Input.insertText", { text: "beside" });
      await sleep(400);
      opens += 1;
      const url = pageUrl(rep % COLORS.length, `split${opens}`);
      await press("Meta+k");
      await sleep(400);
      await send("Input.insertText", { text: url });
      await sleep(400);
      let tab;
      const opened = async () => {
        tab ??= (await guests()).find((guest) => guest.url === url)?.tab;
        return tab;
      };
      readings.push(
        await measure({
          act: () => press("Enter"),
          hasBlank: false,
          input: { key: "Enter", type: "keydown" },
          settle: async () => {
            await until("the page beside the chat", opened, LOAD_MS);
            await loaded(() => tab)();
            const sides = (await upGroup()).sides.length;
            if (sides !== 2) {
              throw new Error(
                `The page opened in a group of ${sides} side, not beside the chat.`,
              );
            }
          },
          target: () => tab,
          url,
        }),
      );
      const made = (await upGroup()).id;
      const keep = before.groups.find((each) => each.isUp).id;
      await inWindow(
        "close the split's tab group",
        `window.__studioDrive.closeGroups(${JSON.stringify([made])}, ${JSON.stringify(keep)})`,
      );
      await until(
        "the split's tab group closing",
        async () => (await look()).groups.length === had,
      );
      await sleep(400);
    }
    return readings;
  };

  /** Every frame of a resize: whether the guest's box was its slot's. */
  const resize = async (name, drive) => {
    const refused = await feel("start sampling", "startSampling()");
    if (refused) {
      throw new Error(`${name}: ${refused}`);
    }
    const up = (await guests()).find((guest) => guest.shown).tab;
    await feel(
      "the page's resizes",
      `inPage(${JSON.stringify(up)}, "window.__feel.resizes = 0")`,
    );
    await feel("take", "take()");
    if (counting) {
      await inWindow("probe reset", "window.__perfProbe.reset()");
    }
    let ended;
    let stopped;
    try {
      await drive();
      ended = await inWindow("the resize's end", "performance.now()");
      await sleep(700);
    } finally {
      stopped = await feel("stop sampling", "stopSampling()");
    }
    const { samples, tab } = stopped;
    const taken = await feel("take", "take()");
    const off = samples.filter((sample) => sample.gap > 0.5);
    const moved = samples.filter(
      (sample, index) =>
        index > 0 &&
        (sample.x !== samples[index - 1].x ||
          sample.width !== samples[index - 1].width ||
          sample.height !== samples[index - 1].height),
    );
    const reading = {
      frames: samples.length,
      framesOff: off.length,
      framesSlotMoved: moved.length,
      maxGapPx: round(Math.max(0, ...samples.map((sample) => sample.gap))),
      offAfterEndMs:
        off.length > 0 && off.at(-1).at > ended
          ? round(off.at(-1).at - ended)
          : 0,
      pageResizes: await feel(
        "the page's resizes",
        `inPage(${JSON.stringify(tab)}, "(() => { const n = window.__feel.resizes; window.__feel.resizes = 0; return n; })()")`,
      ),
      parkedRestyles: taken.events.filter(
        (event) => event.kind === "restyle" && event.tab !== tab,
      ).length,
      shownRestyles: taken.events.filter(
        (event) => event.kind === "restyle" && event.tab === tab,
      ).length,
    };
    if (counting) {
      const snapshot = await inWindow(
        "probe snapshot",
        "window.__perfProbe.snapshot({ components: 0, rpc: 8 })",
      );
      Object.assign(reading, {
        commits: snapshot.commits,
        fibers: snapshot.fibersRendered,
        rpcOut: snapshot.rpcOut.messages,
        rpcOutTop: snapshot.rpcOut.top.map((row) => `${row.n} ${row.path}`),
      });
    }
    return reading;
  };
  const dragSidebar = () =>
    resize("drag the sidebar's edge", async () => {
      const from = await feel(
        "the sidebar's edge",
        `point('[role=separator][aria-label="Resize the sidebar"]')`,
      );
      if (!from) {
        throw new Error("The sidebar has no edge to drag: is it open?");
      }
      const held = { button: "left", buttons: 1 };
      await mouse("mouseMoved", from);
      await sleep(120);
      await mouse("mousePressed", from, { ...held, clickCount: 1 });
      // Narrower and back, 2 px a frame, so the pointer never leaves the
      // edge for the page: a move sent over CDP that lands on a guest is
      // lost, where a real drag holds the pointer.
      const steps = [...Array(40).keys()].map((step) => step + 1);
      for (const step of [...steps, ...steps.toReversed().slice(1), 0]) {
        await mouse("mouseMoved", { x: from.x - step * 2, y: from.y }, held);
        await sleep(16);
      }
      await mouse("mouseReleased", from, { button: "left", clickCount: 1 });
    });
  const resizeWindow = (size) =>
    resize("resize the window", async () => {
      const steps = [...Array(20).keys()].map((step) => step + 1);
      for (const step of [...steps, ...steps.toReversed().slice(1), 0]) {
        await rpc("debug.drive.resize", {
          height: size.height - step * 7,
          width: size.width - step * 10,
        });
        await sleep(16);
      }
    });

  const pass = async (count, { quick, slow }) => {
    say(`${count} tabs: opening them`);
    await build(count);
    const size = (await look()).window;
    const shape = {
      groups: (await look()).groups.length,
      guests: (await guests()).length,
      window: `${size.width}x${size.height}`,
    };
    const results = {};
    const kinds = ["awake", "asleep", "discarded"];
    acts.tab = await actsOn(
      "switch tab",
      await tabPlace(pageTabs(await upGroup()).find((tab) => !tab.isUp).id),
    );
    for (const kind of kinds) {
      if (args.only && !args.only.includes(`switch tab, page ${kind}`)) {
        continue;
      }
      say(`${count} tabs: switch tab, page ${kind}`);
      results[`switch tab, page ${kind}`] = await tabReadings(
        kind,
        kind === "awake" ? quick : slow,
      );
    }
    acts.row = await actsOn(
      "switch tab group",
      rowPlace((await look()).groups.find((group) => !group.isUp).id),
    );
    // A memory level has nothing old enough left to discard by now.
    for (const kind of args.memoryLevelFile ? kinds.slice(0, 2) : kinds) {
      if (args.only && !args.only.includes(`switch tab group, page ${kind}`)) {
        continue;
      }
      say(`${count} tabs: switch tab group, page ${kind}`);
      results[`switch tab group, page ${kind}`] = await groupReadings(
        kind,
        kind === "awake" ? quick : slow,
      );
    }
    if (!args.only || args.only.includes("open a page tab")) {
      say(`${count} tabs: open a page tab`);
      results["open a page tab"] = await openReadings(quick);
    }
    if (!args.only || args.only.includes("open a page beside a chat")) {
      say(`${count} tabs: open a page beside a chat`);
      results["open a page beside a chat"] = await splitReadings(quick);
    }
    const resizes = {};
    if (!args.only) {
      say(`${count} tabs: resize`);
      resizes["drag the sidebar's edge"] = await dragSidebar();
      try {
        resizes["resize the window"] = await resizeWindow(size);
      } finally {
        await rpc("debug.drive.resize", size).catch(() => {});
      }
    }
    if (args.trace) {
      writeFileSync(
        `${args.trace}/readings-${count}.json`,
        JSON.stringify(results, null, 2),
      );
    }
    return { acts: { ...acts }, resizes, results, shape };
  };

  const summarize = (taken, names) =>
    Object.fromEntries(
      Object.entries(taken.results).map(([action, readings]) => [
        action,
        Object.fromEntries(
          names.flatMap((name) => {
            const stats = spread(readings.map((reading) => reading[name]));
            return stats ? [[name, stats]] : [];
          }),
        ),
      ]),
    );

  const server = await serve();
  const serverHits = server.hits;
  const record = {
    args,
    at: new Date().toISOString(),
    label: args.label ?? "normal",
    machine: `${os.cpus()[0]?.model ?? "unknown"}, ${os.cpus().length} cores`,
    pictures: withPictures,
    rounds: { quick: rounds, slow: slowRounds },
    tabs: {},
  };
  try {
    await inWindow("the window's record", IN_WINDOW);
    await setPictures(true);
    for (const count of args.tabs ?? [5, 20, 50]) {
      const timed = await pass(count, { quick: rounds, slow: slowRounds });
      record.tabs[count] = {
        acts: timed.acts,
        resizes: timed.resizes,
        shape: timed.shape,
        timings: summarize(timed, TIMINGS),
      };
    }
    await setPictures(false);
    if (args.counts !== false) {
      say("counting: reloading the window with the probe");
      await answer("install the probe", installProbe(app));
      await answer(
        "the window coming back with the probe",
        app.waitFor("window.__studioDrive && window.__perfProbe", {
          timeout: 60_000,
        }),
        70_000,
      );
      await sleep(4000);
      await inWindow("the window's record", IN_WINDOW);
      if (!(await hasProbe())) {
        throw new Error("The window reloaded without the probe.");
      }
      counting = true;
      for (const count of args.tabs ?? [5, 20, 50]) {
        const counted = await pass(count, { quick: 3, slow: 2 });
        const kept = record.tabs[count];
        kept.counts = summarize(counted, COUNTS);
        kept.rpcOutTop = Object.fromEntries(
          Object.entries(counted.results).map(([action, readings]) => [
            action,
            readings.at(-1)?.rpcOutTop,
          ]),
        );
        kept.resizeCounts = counted.resizes;
      }
    }
  } finally {
    stopHearing();
    if (withPictures) {
      await cdp.send("Page.stopScreencast").catch(() => {});
    }
    server.stop();
  }
  record.table = table(record);
  if (args.out) {
    writeFileSync(args.out, JSON.stringify(record, null, 2));
  }
  return { label: record.label, machine: record.machine, table: record.table };
};

/** A record as lines: for each tab count, its timings, resizes and counts. */
function table(record) {
  const cell = (stats) =>
    stats ? `${stats.median} (${stats.worst})` : "-";
  const lines = [
    `${record.label}: ${record.machine}, ${record.rounds.quick} rounds of each quick action and ${record.rounds.slow} of each slow one, ms as median (worst)`,
  ];
  for (const [count, kept] of Object.entries(record.tabs)) {
    lines.push(
      "",
      `${count} page tabs in ${kept.shape.groups} tab groups, window ${kept.shape.window}; a tab acts on ${kept.acts.tab}, a tab group's row on ${kept.acts.row}`,
      `| action | n | ${TIMINGS.join(" | ")} |`,
      `| --- | ---: | ${TIMINGS.map(() => "---:").join(" | ")} |`,
    );
    for (const [action, stats] of Object.entries(kept.timings)) {
      lines.push(
        `| ${action} | ${stats.handler?.n ?? 0} | ${TIMINGS.map((name) => cell(stats[name])).join(" | ")} |`,
      );
    }
    const resized = Object.keys(Object.values(kept.resizes)[0] ?? {});
    if (resized.length > 0) {
      lines.push(
        "",
        `| resize | ${resized.join(" | ")} |`,
        `| --- | ${resized.map(() => "---:").join(" | ")} |`,
      );
    }
    for (const [action, reading] of Object.entries(kept.resizes)) {
      lines.push(
        `| ${action} | ${resized.map((name) => reading[name]).join(" | ")} |`,
      );
    }
    if (kept.counts) {
      lines.push(
        "",
        `| counts per action | ${COUNTS.join(" | ")} |`,
        `| --- | ${COUNTS.map(() => "---:").join(" | ")} |`,
      );
      for (const [action, stats] of Object.entries(kept.counts)) {
        lines.push(
          `| ${action} | ${COUNTS.map((name) => cell(stats[name])).join(" | ")} |`,
        );
      }
      for (const [action, reading] of Object.entries(kept.resizeCounts)) {
        lines.push(
          `| ${action} | ${reading.commits} | ${reading.fibers} | ${reading.rpcOut} | - | ${reading.parkedRestyles + reading.shownRestyles} |`,
        );
      }
    }
  }
  return lines;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, ...files] = process.argv.slice(2);
  if (command !== "report" || files.length === 0) {
    console.error(
      "tab-feel.mjs report <record.json>...\nA record is what a run writes to its `out`; the run itself goes through studio-drive.mjs run.",
    );
    process.exit(1);
  }
  for (const file of files) {
    console.log(table(JSON.parse(readFileSync(file, "utf8"))).join("\n"));
    console.log("");
  }
}
