// Times how the app window answers what a person does, one interaction at a
// time, against the budgets in app-feel-budgets.json: a key typed into the
// composer, a new tab, ⌘W, ⌘1 and ⌘2, a tab switch, a tab group switch to a
// chat, to a group of a task beside its chat and to a page hidden over 5 s,
// the side panel, the command menu opened and typed into, a reply streaming
// in with keys typed while it does, a send to its reply's first word with
// the chat alone and with a page beside it, and dragging a tab, the split's
// divider and the sidebar's edge. Each step is
// repeated (`reps`, 10, or APP_FEEL_REPS), once at full speed and once with
// the app's renderers and helpers kept on the efficiency cores
// (`taskpolicy -b` on each process under the one listening on this
// instance's debugging port, put back with `-B` after; main keeps its
// speed), and a third time under the perf probe for what each renders. It
// boots nothing: it drives a running instance on a fixture, and finds or
// builds its scene there (a chat with a second tab, a task with its chat in a
// second tab, a local page, Settings).
//
//   scripts/studio-drive boot --purpose "app feel" --workspace documents
//   scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/app-feel.mjs --allow-reload --quiet --workspace documents
//   scripts/studio-drive stop --workspace documents
//
// Per step and cores it gives p50, p95 and max of:
//
//   latency      input to the frame that showed its handling, from Chromium's
//                own EventLatency trace events (measured). A step with none
//                falls back to the window's Event Timing entries, which
//                round to 8 ms and report nothing under 16 ms, and says so.
//                A click's is its press or release, whichever was slower.
//   press        a click's press to the frame after it (EventLatency).
//   first, settled
//                input to the first and the last picture of the window that
//                differs from the one before by more than `changeShare` of
//                its pixels (CDP screencast at `pictureWidth` px, its frames'
//                own swap times, so to about a frame). Nothing changing
//                within `windowMs` leaves them out. `settledBoxes` says where
//                on screen each rep's last change was, as shares of the
//                window, which is where to look when settled runs long.
//                Encoding the pictures costs the window some time of its own.
//   dropped      frames Chromium dropped out of those it began with
//                something to draw, in the app window's renderer from the
//                input to `settled` (PipelineReporter states, measured).
//                `droppedRun` is the most dropped in a row, frames with
//                nothing to draw passed over.
//   components   components rendered, from the third pass under
//                perf-probe-page.js (the same count as render-count.ts).
//
// A chord the window takes in main (⌘T, ⌘W, ⌘1, the side panel) never
// reaches the page, so nothing in the trace marks its input: those rows are
// timed from a mark the page puts down in the same evaluation that asks main
// to press it (`debug.drive.pressKey`, the window's sendInputEvent), so the
// key goes through main's `before-input-event` chords as a person's does, and
// have no latency. The row fails when main did not take the chord there.
//
// A drag row's latency is every pointer move's, pooled over the reps: from
// the move to the frame that showed it (EventLatency), with frames dropped
// from the press to the release.
//
// A send row times one prompt sent with Return, from the key's own timestamp:
// `request` to the stand-in model receiving the turn's request, `word` to
// the reply's first word in the page, `drawn` to the animation frame after
// it, and `out` to each RPC request the page sent on the way (by procedure,
// first of each), which is where reading the page beside it shows: the
// request for its words leaves first and the message's own after the read.
// The stand-in streams a piece every 15 ms, so about 30 ms of `word` after
// `request` is its pace.
//
// Input goes the way the drive words send it: keys and clicks over CDP's
// Input domain, chords through the window's own sendInputEvent from main.
// Neither passes through the system's event queue, so a stall in the OS or
// in main before the key reaches Chromium is not in any number here.
//
// Args: `reps`, `countReps` (3), `cores` (["full", "efficiency"]), `counts`
// (true; needs --allow-reload), `only` (step names), `out` (a folder for
// rows.jsonl, with each rep's times, table.md and the traces), `pictureWidth` (320), `changeShare`
// (0.001), `windowMs` (1500), `chat` (the fixture's red-and-blue-squares),
// `keepTraces` (false), `keepPictures` (step names whose first rep's
// pictures, input to settled, go in `out` as PNG files).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  browserHref,
  chatHref,
  releaseNotesHref,
  settingsHref,
  taskHref,
} from "../../../../apps/studio/scripts/drive-routes.ts";
import { parseChord } from "./drive/keys.mjs";
import { installProbe } from "./perf-screens.mjs";
import { sleep } from "./studio-app.mjs";
import { decodePng } from "./tab-feel.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUDGETS = JSON.parse(
  readFileSync(path.join(HERE, "app-feel-budgets.json"), "utf8"),
);
// The local page's port, or a free one when another run holds it.
const SERVER_PORT = 48_913;
const CATEGORIES = [
  "__metadata",
  "blink.user_timing",
  // EventLatency is in cc, benchmark, input and input.scrolling; this one
  // alone brings it with the least else.
  "input.scrolling",
  // PipelineReporter, one per frame begun, with whether it was presented,
  // dropped or had nothing to draw.
  "disabled-by-default-devtools.timeline.frame",
];
const PARAGRAPHS = Array.from(
  { length: 12 },
  (_, index) =>
    `Paragraph ${index + 1}: lighthouses stood on headlands and reefs, each with its own pattern of light, so a sailor could tell one coast from another by night and steer clear of the rocks below.`,
).join("\n\n");
/** The stand-in's nth reply, opening on a word that says which it is, so the page can tell its first word from an older reply's. */
const replyOf = (index) => `Turn${index + 1}reply ${PARAGRAPHS}`;

const round = (value) => Math.round(value * 10) / 10;

/** p50, p95 and max of the readings that have a value. */
export function spread(values) {
  const sorted = values
    .filter((value) => typeof value === "number" && !Number.isNaN(value))
    .sort((a, b) => a - b);
  if (sorted.length === 0) {
    return null;
  }
  const at = (share) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
  return {
    max: round(sorted.at(-1)),
    n: sorted.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
  };
}

/** The begin and end of Chromium's nestable async events, paired by process and id. */
function pairs(events, name) {
  const open = new Map();
  const done = [];
  for (const event of events) {
    if (event.name !== name) {
      continue;
    }
    const key = `${event.pid}:${event.id2?.local ?? event.id2?.global ?? event.id}`;
    if (event.ph === "b") {
      open.set(key, event);
    } else if (event.ph === "e" && open.has(key)) {
      const begin = open.get(key);
      open.delete(key);
      done.push({ args: begin.args, end: event.ts, pid: event.pid, start: begin.ts });
    }
  }
  return done.sort((a, b) => a.start - b.start);
}

/**
 * Reads one rep from the trace: `mark` is the user timing mark put down just
 * before its input, `types` the EventLatency types its input makes.
 */
export function readRep(trace, { mark, nextMark, types }) {
  const renderer = mark.pid;
  const latencies = trace.latencies.filter(
    (each) =>
      each.pid === renderer &&
      each.start > mark.ts &&
      (nextMark === undefined || each.start < nextMark.ts),
  );
  const first = latencies.find((each) =>
    types.includes(each.args?.event_latency?.event_type),
  );
  if (!first) {
    return { inputTs: undefined };
  }
  // The input's own events: its press and release, or its key down and up.
  const own = latencies.filter(
    (each) =>
      each.start >= first.start &&
      each.start < first.start + 500_000 &&
      types.includes(each.args?.event_latency?.event_type),
  );
  const ms = (each) => (each.end - each.start) / 1000;
  const pressed = own.find(
    (each) => each.args.event_latency.event_type === "MOUSE_PRESSED",
  );
  return {
    inputTs: first.start,
    latency: Math.max(...own.map(ms)),
    press: pressed ? ms(pressed) : undefined,
  };
}

/** Frames begun in `pid` between two trace times, by what became of them. */
export function framesBetween(trace, pid, from, to) {
  const states = {};
  for (const frame of trace.frames) {
    if (frame.pid === pid && frame.start >= from && frame.start <= to) {
      const state = frame.args?.frame_reporter?.state ?? "unknown";
      states[state] = (states[state] ?? 0) + 1;
    }
  }
  const presented =
    (states.STATE_PRESENTED_ALL ?? 0) + (states.STATE_PRESENTED_PARTIAL ?? 0);
  const dropped = states.STATE_DROPPED ?? 0;
  // The most dropped in a row, passing over frames with nothing to draw.
  let droppedRun = 0;
  let run = 0;
  for (const frame of trace.frames) {
    if (frame.pid !== pid || frame.start < from || frame.start > to) {
      continue;
    }
    const state = frame.args?.frame_reporter?.state;
    if (state === "STATE_DROPPED") {
      run += 1;
      droppedRun = Math.max(droppedRun, run);
    } else if (state === "STATE_PRESENTED_ALL" || state === "STATE_PRESENTED_PARTIAL") {
      run = 0;
    }
  }
  return {
    dropped,
    droppedRun,
    droppedPct:
      presented + dropped === 0 ? undefined : (100 * dropped) / (presented + dropped),
    presented,
  };
}

/**
 * The share of pixels that differ by more than a little between two
 * pictures, and the box around them as shares of the window's width and
 * height.
 */
function changed(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    return { box: [0, 0, 1, 1], share: 1 };
  }
  let differ = 0;
  let [left, top, right, bottom] = [a.width, a.height, -1, -1];
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const [r1, g1, b1] = a.at(x, y);
      const [r2, g2, b2] = b.at(x, y);
      if (Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2) > 48) {
        differ += 1;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
  }
  const share = (value, of) => Math.round((100 * value) / of) / 100;
  return {
    box: [
      share(left, a.width),
      share(top, a.height),
      share(right + 1, a.width),
      share(bottom + 1, a.height),
    ],
    share: differ / (a.width * a.height),
  };
}

/**
 * When the window first and last looked different after an input, in ms from
 * it, and where the last change was: `before` is the last picture before the
 * input, `after` the pictures from it on, each `{ at, data }` with `at` in
 * epoch ms.
 */
export function visibleChanges(before, after, { at, changeShare, windowMs }) {
  let last = before && decodePng(before.data);
  let first;
  let settled;
  let settledBox;
  for (const frame of after) {
    if (frame.at < at || frame.at > at + windowMs) {
      continue;
    }
    const picture = decodePng(frame.data);
    const change = last ? changed(last, picture) : { box: [0, 0, 1, 1], share: 1 };
    if (change.share > changeShare) {
      first ??= frame.at - at;
      settled = frame.at - at;
      settledBox = change.box;
    }
    last = picture;
  }
  return { first, settled, settledBox };
}

/** Every process under `root`, from `ps`, by pid. */
function descendants(root) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = new Set();
  let frontier = [root];
  while (frontier.length > 0) {
    const next = rows
      .filter(([, parent]) => frontier.includes(parent))
      .map(([pid]) => pid)
      .filter((pid) => !found.has(pid));
    for (const pid of next) {
      found.add(pid);
    }
    frontier = next;
  }
  return [...found];
}

/** A long article's worth of words, about 100 KB of text, for the page a send reads. */
const ARTICLE = Array.from(
  { length: 300 },
  (_, index) =>
    `<h2>Section ${index + 1}</h2><p>${PARAGRAPHS.split("\n\n")[index % 12]} The keepers wrote the weather, the ships that passed and the oil burned each night into a log that the next keeper read before the lamp was lit again.</p>`,
).join("");

async function serve() {
  const server = http.createServer((request, response) => {
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-type": "text/html",
    });
    const isArticle = request.url?.startsWith("/article");
    response.end(`<!doctype html><meta charset="utf-8"><title>${isArticle ? "Feel article" : "Feel page"}</title>
<body style="margin:0;font:16px system-ui;background:#f4efe6"><main style="padding:32px;max-width:640px">${
      isArticle
        ? ARTICLE
        : Array.from(
            { length: 30 },
            (_, index) => `<p>Line ${index + 1} of a plain page.</p>`,
          ).join("")
    }</main></body>`);
  });
  const listen = (port) =>
    new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve(server);
      });
    });
  try {
    return await listen(SERVER_PORT);
  } catch (error) {
    if (error?.code !== "EADDRINUSE") {
      throw error;
    }
    return await listen(0);
  }
}

/** Which budgets a step is held to, and how it is read when not as a switch or a key is (`kind`). */
const STEPS = [
  { budgets: ["keystroke"], name: "composer keystroke" },
  { budgets: ["switch"], name: "⌘T new tab" },
  { budgets: ["switch"], name: "⌘W close tab" },
  { budgets: ["switch"], name: "⌘1 and ⌘2 tab switch" },
  { budgets: ["switch", "press"], name: "tab switch" },
  { budgets: ["switch", "press"], name: "group switch to a chat" },
  { budgets: ["switch", "press"], name: "group switch to a task and its chat" },
  { budgets: ["switch", "press"], name: "group switch to a page hidden 5 s" },
  { budgets: ["transition"], name: "side panel open" },
  { budgets: ["switch", "transition"], name: "⌘K open" },
  { budgets: ["keystroke"], name: "⌘K keystroke" },
  { budgets: ["transition"], name: "reply streaming" },
  { budgets: ["keystroke"], name: "keystroke while a reply streams" },
  { budgets: [], kind: "send", name: "send to first word, chat alone" },
  { budgets: [], kind: "send", name: "send to first word, a page beside" },
  { budgets: ["drag", "transition"], kind: "drag", name: "drag a tab" },
  { budgets: ["drag", "transition"], kind: "drag", name: "drag the split's divider" },
  { budgets: ["drag", "transition"], kind: "drag", name: "drag the sidebar's edge" },
];

export default async (app, args = {}) => {
  const server = await serve();
  try {
    return await measure(app, args, `http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    server.closeAllConnections();
  }
};

async function measure(app, args, origin) {
  const pageUrl = `${origin}/feel`;
  const { cdp, words: w } = app;
  const reps = Number(args.reps ?? process.env.APP_FEEL_REPS ?? 10);
  const countReps = args.countReps ?? 3;
  const coresList = args.cores ?? ["full", "efficiency"];
  const only = args.only && new Set(args.only);
  const windowMs = args.windowMs ?? 1500;
  const changeShare = args.changeShare ?? 0.001;
  const out =
    args.out ??
    path.join(
      os.tmpdir(),
      `app-feel-${new Date().toISOString().replace(/[:.]/g, "-")}`,
    );
  mkdirSync(out, { recursive: true });
  const say = (line) => console.error(`app-feel: ${line}`);
  const wanted = (name) => !only || only.has(name);

  const look = () => app.eval("window.__studioDrive.look()");
  const mouse = (type, point, more = {}) =>
    cdp.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, ...more });
  const pointOf = async (selector, index = 0) => {
    const point = await app.eval(`(() => {
      const found = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      found?.scrollIntoView({ block: "nearest", inline: "nearest" });
      const box = found?.getBoundingClientRect();
      return box && box.width > 0 ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    })()`);
    if (!point) {
      throw new Error(`Nothing on screen at ${selector}`);
    }
    return point;
  };
  /** A press as a person makes one: the pointer rests, goes down and comes up 50 ms later. */
  const click = async (selector, index = 0) => {
    const point = await pointOf(selector, index);
    await mouse("mouseMoved", point);
    await sleep(120);
    await mouse("mousePressed", point, { button: "left", clickCount: 1 });
    await sleep(50);
    await mouse("mouseReleased", point, { button: "left", clickCount: 1 });
  };
  const key = async (text) => {
    const code = `Key${text.toUpperCase()}`;
    const keyCode = text.toUpperCase().codePointAt(0);
    await cdp.send("Input.dispatchKeyEvent", {
      code,
      key: text,
      text,
      type: "keyDown",
      windowsVirtualKeyCode: keyCode,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      code,
      key: text,
      type: "keyUp",
      windowsVirtualKeyCode: keyCode,
    });
  };
  const clearField = async () => {
    await cdp.send("Input.dispatchKeyEvent", {
      code: "KeyA",
      commands: ["selectAll"],
      key: "a",
      modifiers: 4,
      type: "rawKeyDown",
      windowsVirtualKeyCode: 65,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      code: "KeyA",
      key: "a",
      modifiers: 4,
      type: "keyUp",
      windowsVirtualKeyCode: 65,
    });
    for (const type of ["rawKeyDown", "keyUp"]) {
      await cdp.send("Input.dispatchKeyEvent", {
        code: "Backspace",
        key: "Backspace",
        type,
        windowsVirtualKeyCode: 8,
      });
    }
  };
  const groupUp = async () => (await look()).groups.find((group) => group.isUp);
  const openGroup = async (id) => {
    if ((await groupUp())?.id !== id) {
      await click(`[data-group-row="${id}"]`);
      await app.waitFor(
        `window.__studioDrive.look().groups.find((group) => group.isUp)?.id === ${JSON.stringify(id)}`,
        { timeout: 5000 },
      );
    }
  };
  const focusComposer = async () => {
    await click("[data-group-up] [contenteditable=true]");
    await sleep(100);
  };

  // --- the scene: a chat with a second tab, a page, and a group of screens ---
  const chat = args.chat ?? "red-and-blue-squares";
  const newGroup = async () => {
    const before = (await look()).groups.length;
    await w.press("Meta+n");
    await app
      .waitFor(`window.__studioDrive.look().groups.length > ${before}`, {
        timeout: 3000,
      })
      .catch(() => undefined);
    await sleep(400);
    return (await groupUp()).id;
  };
  const sceneNow = async () =>
    (await look()).groups.map((group) => ({
      id: group.id,
      tabs: group.sides.flatMap((side) => side.tabs.map((tab) => tab.address)),
    }));
  // A chat opens in the group it last had up, which need not be a new one,
  // so each group is found by what it shows. A second run in one instance
  // finds the first's. The fixture's window opens with the chat's group.
  const holding = async (prefix, { without } = {}) =>
    (await sceneNow()).find(
      (group) =>
        group.tabs.some((tab) => tab.startsWith(prefix)) &&
        !(without && group.tabs.some((tab) => tab.startsWith(without))),
    )?.id;
  const groups = {};
  groups.chat = await holding(chatHref(chat), { without: "/tasks/" });
  if (!groups.chat) {
    await newGroup();
    await app.goto(chatHref(chat));
    await sleep(800);
    groups.chat = await holding(chatHref(chat), { without: "/tasks/" });
  }
  if (groups.chat && !(await holding(releaseNotesHref()))) {
    await openGroup(groups.chat);
    await w.goto(releaseNotesHref(), { newTab: true });
    await sleep(800);
  }
  // The task first, since a chat already open in a group is shown there
  // rather than opened again; its chat then goes in a second tab, and the
  // task is put back up.
  groups.task = await holding("/tasks/");
  const task = (await app.rpc("workspace.chats.tasks", { id: chat }))[0]?.id;
  if (!groups.task && task) {
    await newGroup();
    await app.goto(taskHref(task, chat));
    await sleep(800);
    await w.goto(chatHref(chat), { newTab: true });
    await sleep(800);
    await click("[data-group-up] [role=tab]", 0);
    await sleep(500);
    groups.task = await holding("/tasks/");
  }
  groups.page = await holding(pageUrl);
  if (!groups.page) {
    await newGroup();
    await app.goto(browserHref());
    await sleep(500);
    await w.omnibar.go(pageUrl);
    await sleep(1500);
    groups.page = await holding(pageUrl);
  }
  groups.screens = await holding("/settings");
  if (!groups.screens) {
    await newGroup();
    await app.goto(settingsHref());
    await sleep(1500);
    groups.screens = await holding("/settings");
  }
  const scene = await sceneNow();
  say(`scene ${JSON.stringify(scene)}`);
  if (!groups.chat || !groups.task || !groups.page || !groups.screens) {
    throw new Error(`The scene came out short: ${JSON.stringify(scene)}`);
  }
  // The drive words keep the accessibility tree; a person's window has none.
  await cdp.send("Accessibility.disable").catch(() => undefined);
  const stub = await w.model.replies(
    Array.from({ length: 400 }, (_, index) => replyOf(index)),
    { paceMs: 15 },
  );
  // The stand-in is the default model from here, but a chat an earlier run
  // sent in keeps that run's model, which is gone.
  await app.rpc("workspace.chats.setModel", { id: chat, modelURI: stub.uri });

  // --- tracing, pictures and marks ---
  const trace = async (body) => {
    let resolveDone;
    const done = new Promise((resolve) => {
      resolveDone = resolve;
    });
    const stop = cdp.on((message) => {
      if (message.method === "Tracing.tracingComplete") {
        resolveDone(message.params.stream);
      }
    });
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: CATEGORIES,
        recordMode: "recordContinuously",
      },
      transferMode: "ReturnAsStream",
    });
    try {
      await body();
    } finally {
      await cdp.send("Tracing.end");
    }
    const stream = await done;
    stop?.();
    let text = "";
    for (;;) {
      const chunk = await cdp.send("IO.read", { handle: stream, size: 1 << 20 });
      text += chunk.base64Encoded
        ? Buffer.from(chunk.data, "base64").toString("utf8")
        : chunk.data;
      if (chunk.eof) {
        break;
      }
    }
    await cdp.send("IO.close", { handle: stream });
    const parsed = JSON.parse(text);
    const events = Array.isArray(parsed) ? parsed : parsed.traceEvents;
    return {
      events,
      frames: pairs(events, "PipelineReporter"),
      latencies: pairs(events, "EventLatency"),
    };
  };
  const pictures = { all: [], on: false };
  const stopPictures = cdp.on((message) => {
    if (message.method !== "Page.screencastFrame") {
      return;
    }
    const { data, metadata, sessionId } = message.params;
    if (pictures.on) {
      pictures.all.push({ at: metadata.timestamp * 1000, data });
    }
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
  });
  const setPictures = async (on) => {
    pictures.on = on;
    if (on) {
      pictures.all = [];
      await cdp.send("Page.startScreencast", {
        everyNthFrame: 1,
        format: "png",
        maxHeight: Math.round(((args.pictureWidth ?? 320) * 3) / 4),
        maxWidth: args.pictureWidth ?? 320,
      });
    } else {
      await cdp.send("Page.stopScreencast");
    }
  };
  // Marks go in the trace and the in-page Event Timing buffer, the fallback.
  await app.eval(`(() => {
    window.__appFeel?.stop();
    const entries = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.interactionId > 0) entries.push({ duration: entry.duration, name: entry.name, startTime: entry.startTime });
      }
    });
    observer.observe({ type: "event", durationThreshold: 16 });
    window.__appFeel = { entries, stop: () => observer.disconnect() };
  })()`);
  let markCount = 0;
  const putMark = async () => {
    markCount += 1;
    const name = `app-feel-${markCount}`;
    const { epoch, now } = await app.eval(
      `(() => { const now = performance.now(); performance.mark(${JSON.stringify(name)}); return { epoch: Date.now(), now }; })()`,
    );
    return { epoch, name, now };
  };
  /**
   * A chord pressed through main as a person's reaches it, with the mark put
   * down in the same evaluation that asks main to press it.
   */
  const pressChord = async (chord) => {
    markCount += 1;
    const name = `app-feel-${markCount}`;
    const { keyCode, modifiers } = parseChord(chord);
    const { epoch, now, taken } = await app.eval(`(async () => {
      const now = performance.now();
      performance.mark(${JSON.stringify(name)});
      const epoch = Date.now();
      const { taken } = await window.__studioDebug.rpc("debug.drive.pressKey", ${JSON.stringify({ keyCode, modifiers })});
      return { epoch, now, taken };
    })()`);
    if (!taken) {
      throw new Error(`${chord} was not taken by the window's chords in main.`);
    }
    return { epoch, name, now };
  };

  // --- pinning to the efficiency cores ---
  const pinned = new Set();
  let browserPid;
  const pin = () => {
    if (!(browserPid > 0)) {
      throw new Error("No process listens on the debugging port, so nothing can be pinned.");
    }
    const before = pinned.size;
    for (const pid of descendants(browserPid)) {
      if (!pinned.has(pid)) {
        execFileSync("taskpolicy", ["-b", "-p", String(pid)]);
        pinned.add(pid);
      }
    }
    if (pinned.size > before) {
      say(`${pinned.size} processes under browser ${browserPid} on the efficiency cores`);
    }
  };
  const unpin = () => {
    for (const pid of pinned) {
      try {
        execFileSync("taskpolicy", ["-B", "-p", String(pid)]);
      } catch {
        // Gone since.
      }
    }
    pinned.clear();
  };

  // --- the steps: each is set up, then `reps` times put a mark, act, wait ---
  const runStep = async (step, cores) => {
    const plan = PLANS[step.name];
    await plan.before?.();
    const marks = [];
    const pictured = step.budgets.includes("switch") || step.budgets.includes("transition");
    const traced = await trace(async () => {
      if (pictured) {
        await setPictures(true);
        // The screencast's first picture, the window before the first rep's
        // input, which would otherwise read as that rep's first change.
        await sleep(300);
      }
      for (let rep = 0; rep < reps; rep += 1) {
        if (cores === "efficiency") {
          pin();
        }
        await plan.each?.(rep);
        const picturesBefore = pictures.all.length;
        let mark;
        if (plan.chord) {
          mark = await pressChord(plan.chord(rep));
        } else {
          mark = await putMark();
          await plan.act(rep);
        }
        await sleep(plan.watchMs ?? (pictured ? windowMs : 200));
        marks.push({ ...mark, picturesBefore });
        await plan.after?.(rep);
      }
      if (pictured) {
        await setPictures(false);
      }
    });
    await plan.done?.();
    const entries = await app.eval("window.__appFeel.entries.splice(0)");
    if (args.keepTraces) {
      writeFileSync(
        path.join(out, `${step.name.replace(/\W+/g, "-")}-${cores}.json`),
        JSON.stringify(traced.events),
      );
    }
    const traceMarks = new Map(
      traced.events
        .filter((event) => event.name.startsWith("app-feel-") && event.ph !== "e")
        .map((event) => [event.name, event]),
    );
    return marks.map((mark, index) => {
      const inTrace = traceMarks.get(mark.name);
      const next = traceMarks.get(marks[index + 1]?.name);
      const reading = inTrace
        ? readRep(traced, { mark: inTrace, nextMark: next, types: plan.types })
        : { inputTs: undefined };
      let source = "EventLatency";
      if (reading.latency === undefined) {
        // Fallback: the window's own Event Timing entry after the mark.
        const entry = entries.find(
          (each) =>
            each.startTime > mark.now &&
            (marks[index + 1] === undefined || each.startTime < marks[index + 1].now),
        );
        source = entry ? "EventTiming" : "none";
        reading.latency = entry?.duration;
      }
      // A chord the window takes in main never reaches the page, so nothing
      // in the trace marks its input: time it from the mark put down just
      // before main was asked to press it.
      if (reading.inputTs === undefined && plan.fromMark && inTrace) {
        reading.inputTs = inTrace.ts;
        source = "mark";
      }
      const result = { latency: reading.latency, press: reading.press, source };
      if (reading.inputTs !== undefined && pictured) {
        const at = mark.epoch + (reading.inputTs - inTrace.ts) / 1000;
        // The window as it was at the input, a hover's change included.
        const before = pictures.all.findLast((frame) => frame.at < at);
        const after = pictures.all.slice(mark.picturesBefore);
        Object.assign(result, visibleChanges(before, after, { at, changeShare, windowMs }));
        if (index === 0 && args.keepPictures?.includes(step.name)) {
          const folder = path.join(out, `${step.name.replace(/\W+/g, "-")}-${cores}-pictures`);
          mkdirSync(folder, { recursive: true });
          for (const frame of [before, ...after]) {
            if (frame && frame.at <= at + (result.settled ?? windowMs) + 100) {
              const name =
                frame === before ? "before" : `${String(Math.round(frame.at - at)).padStart(4, "0")}ms`;
              writeFileSync(
                path.join(folder, `${name}.png`),
                Buffer.from(frame.data, "base64"),
              );
            }
          }
        }
      }
      if (reading.inputTs !== undefined) {
        const to =
          reading.inputTs +
          1000 * (plan.framesMs ?? result.settled ?? plan.watchMs ?? windowMs);
        Object.assign(result, framesBetween(traced, inTrace.pid, reading.inputTs, to));
      }
      return result;
    });
  };

  const KEY = ["KEY_PRESSED", "KEY_RELEASED"];
  const MOUSE = ["MOUSE_PRESSED", "MOUSE_RELEASED"];
  const letters = "abcdefghijklmnopqrstuvwxyz";
  /** The chat's group up, with the chat's tab up in it. */
  const showChatTab = async () => {
    await openGroup(groups.chat);
    const index = (await groupUp()).sides[0].tabs.findIndex((tab) =>
      tab.address.startsWith("/chats/"),
    );
    const isUp = await app.eval(
      `document.querySelectorAll("[data-group-up] [role=tab]")[${index}]?.getAttribute("aria-selected") === "true"`,
    );
    // A group with one tab shows no strip, and its tab is up.
    const hasStrip = await app.eval(
      `document.querySelectorAll("[data-group-up] [role=tab]").length > 0`,
    );
    if (hasStrip && !isUp) {
      await click("[data-group-up] [role=tab]", index);
    }
    await sleep(500);
  };
  const waitIdle = async () => {
    for (let tries = 0; tries < 300; tries += 1) {
      const info = await app.rpc("workspace.chats.byId", { id: chat });
      if (!info?.working) {
        return;
      }
      await sleep(200);
    }
  };

  const PLANS = {
    "composer keystroke": {
      act: (rep) => key(letters[rep % letters.length]),
      before: async () => {
        await showChatTab();
        await focusComposer();
      },
      done: clearField,
      types: KEY,
    },
    "⌘T new tab": {
      act: () => w.press("Meta+t"),
      chord: () => "Meta+t",
      fromMark: true,
      after: async () => {
        await w.press("Meta+w");
        await sleep(400);
      },
      before: () => openGroup(groups.screens),
      types: KEY,
    },
    "⌘W close tab": {
      act: () => w.press("Meta+w"),
      before: () => openGroup(groups.screens),
      chord: () => "Meta+w",
      // A new tab to close, over the Settings tab.
      each: async () => {
        await w.press("Meta+t");
        await sleep(600);
      },
      fromMark: true,
      types: KEY,
    },
    "⌘1 and ⌘2 tab switch": {
      act: (rep) => w.press(rep % 2 === 0 ? "Meta+2" : "Meta+1"),
      after: () => sleep(300),
      // The chat's tab up, so the first press shows the release notes.
      before: showChatTab,
      chord: (rep) => (rep % 2 === 0 ? "Meta+2" : "Meta+1"),
      fromMark: true,
      types: KEY,
    },
    "tab switch": {
      act: () => click(`[data-group-up] [role=tab][aria-selected="false"]`),
      after: () => sleep(300),
      before: showChatTab,
      types: MOUSE,
    },
    "group switch to a chat": {
      act: () => click(`[data-group-row="${groups.chat}"]`),
      before: showChatTab,
      each: async () => {
        await openGroup(groups.screens);
        await sleep(800);
      },
      types: MOUSE,
    },
    "group switch to a task and its chat": {
      act: () => click(`[data-group-row="${groups.task}"]`),
      each: async () => {
        await openGroup(groups.screens);
        await sleep(800);
      },
      types: MOUSE,
    },
    "group switch to a page hidden 5 s": {
      act: () => click(`[data-group-row="${groups.page}"]`),
      each: async () => {
        await openGroup(groups.screens);
        await sleep(6000);
      },
      types: MOUSE,
    },
    "side panel open": {
      act: () => w.press("Shift+Meta+b"),
      chord: () => "Shift+Meta+b",
      fromMark: true,
      after: async () => {
        await w.press("Shift+Meta+b");
        await sleep(800);
      },
      before: showChatTab,
      types: KEY,
    },
    "⌘K open": {
      act: () => w.press("Meta+k"),
      after: async () => {
        await w.press("Escape");
        await sleep(400);
      },
      before: showChatTab,
      types: KEY,
    },
    "⌘K keystroke": {
      act: (rep) => key(letters[rep % letters.length]),
      before: async () => {
        await showChatTab();
        await w.press("Meta+k");
        await sleep(600);
      },
      done: () => w.press("Escape"),
      types: KEY,
    },
    "reply streaming": {
      // Each rep sends a prompt and reads the reply's first seconds, typing
      // a few keys into the composer as it streams; those keys are the next
      // step's readings.
      act: async () => {
        await cdp.send("Input.insertText", { text: "Tell me about lighthouses." });
        for (const type of ["rawKeyDown", "char", "keyUp"]) {
          await cdp.send("Input.dispatchKeyEvent", {
            code: "Enter",
            key: "Enter",
            type,
            windowsVirtualKeyCode: 13,
            ...(type === "char" && { text: "\r" }),
          });
        }
      },
      after: async () => {
        await waitIdle();
        await sleep(500);
      },
      before: async () => {
        await showChatTab();
        await focusComposer();
      },
      each: () => focusComposer(),
      framesMs: 3000,
      types: KEY,
      watchMs: 3000,
    },
  };
  // Keys typed while the reply streams: a step of its own, run inside the
  // streaming one's reps so each lands mid-reply.
  PLANS["keystroke while a reply streams"] = {
    act: async (rep) => {
      await sleep(1000);
      await key(letters[rep % letters.length]);
    },
    after: async () => {
      await clearField();
      await waitIdle();
      await sleep(500);
    },
    before: async () => {
      await showChatTab();
      await focusComposer();
    },
    each: async () => {
      await focusComposer();
      await PLANS["reply streaming"].act();
    },
    types: KEY,
    watchMs: 400,
  };

  // --- sends: a chat alone, and with an article up in a split beside it ---
  /** The chat's group split, the article up on the right and a small page behind it. */
  const ensureSplit = async () => {
    await showChatTab();
    if ((await groupUp()).sides.length > 1) {
      return;
    }
    await w.menu("New Tab in Split");
    await sleep(500);
    await w.omnibar.go(`${origin}/feel?behind`);
    await sleep(1200);
    await w.press("Meta+t");
    await sleep(500);
    await w.omnibar.go(`${origin}/article`);
    await sleep(1500);
    const up = await groupUp();
    if (!up.sides[1]?.tabs.some((tab) => tab.address.startsWith(`${origin}/article`))) {
      throw new Error(`The split came out short: ${JSON.stringify(up.sides)}`);
    }
  };
  const dropSplit = async () => {
    await showChatTab();
    if ((await groupUp()).sides.length < 2) {
      return;
    }
    await w.menu("Focus Right Side");
    await w.menu("Close Split");
    await sleep(500);
  };
  // In the page: when Return went down, the first RPC request of each
  // procedure after it, and when each stand-in reply's first word showed.
  const SEND_WATCH = `(() => {
    window.__appFeelSend?.stop();
    const origin = performance.timeOrigin;
    const state = { enterAt: undefined, outs: new Map(), raf: new Map(), seen: new Map() };
    const onKey = (event) => {
      if (event.key === "Enter" && state.enterAt === undefined) state.enterAt = origin + event.timeStamp;
    };
    addEventListener("keydown", onKey, true);
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (data, ...rest) {
      if (state.enterAt !== undefined && typeof data === "string") {
        const path = /"u":"([^"]+)"/.exec(data)?.[1]?.replace(/^orpc:\\/+/, "/");
        if (path && !state.outs.has(path)) state.outs.set(path, origin + performance.now());
      }
      return post.call(this, data, ...rest);
    };
    const observer = new MutationObserver((list) => {
      const at = origin + performance.now();
      for (const mutation of list) {
        const nodes = mutation.type === "characterData" ? [mutation.target] : mutation.addedNodes;
        for (const node of nodes) {
          const text = node.textContent;
          if (!text || !text.includes("reply")) continue;
          for (const match of text.matchAll(/Turn(\\d+)reply/g)) {
            const turn = Number(match[1]);
            if (state.seen.has(turn)) continue;
            state.seen.set(turn, at);
            requestAnimationFrame(() => state.raf.set(turn, origin + performance.now()));
          }
        }
      }
    });
    observer.observe(document.body, { characterData: true, childList: true, subtree: true });
    window.__appFeelSend = {
      arm: () => { state.enterAt = undefined; state.outs = new Map(); },
      read: (turn) => ({
        drawn: state.raf.get(turn),
        enterAt: state.enterAt,
        outs: [...state.outs].map(([path, at]) => ({ at, path })),
        word: state.seen.get(turn),
      }),
      stop: () => {
        observer.disconnect();
        removeEventListener("keydown", onKey, true);
        MessagePort.prototype.postMessage = post;
      },
    };
  })()`;
  let sends = 0;
  const sendPrompt = async () => {
    sends += 1;
    await cdp.send("Input.insertText", { text: `Feel send ${sends}: one more thing about lighthouses.` });
    for (const type of ["rawKeyDown", "char", "keyUp"]) {
      await cdp.send("Input.dispatchKeyEvent", {
        code: "Enter",
        key: "Enter",
        type,
        windowsVirtualKeyCode: 13,
        ...(type === "char" && { text: "\r" }),
      });
    }
  };
  const until = async (check, what, timeout = 20_000) => {
    for (const deadline = Date.now() + timeout; Date.now() < deadline; ) {
      const value = await check();
      if (value) {
        return value;
      }
      await sleep(25);
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  const sendPlan = (setup) => ({
    act: sendPrompt,
    after: async () => {
      await waitIdle();
      await sleep(500);
    },
    before: async () => {
      await setup();
      await showChatTab();
      await focusComposer();
    },
    each: async () => {
      await waitIdle();
      await focusComposer();
    },
    watchMs: 3000,
  });
  PLANS["send to first word, chat alone"] = sendPlan(dropSplit);
  PLANS["send to first word, a page beside"] = sendPlan(ensureSplit);
  const runSend = async (step) => {
    const plan = PLANS[step.name];
    await plan.before();
    await app.eval(SEND_WATCH);
    const list = [];
    try {
      for (let rep = 0; rep < reps; rep += 1) {
        await plan.each();
        await app.eval("window.__appFeelSend.arm()");
        const asked = stub.requests.length;
        await plan.act();
        const request = await until(
          () => stub.requests.slice(asked).find((each) => each.kind === "turn"),
          "the stand-in to be asked",
        );
        const turn = Number(/Turn(\d+)reply/.exec(request.reply)?.[1]);
        const seen = await until(async () => {
          const read = await app.eval(`window.__appFeelSend.read(${turn})`);
          return read.drawn ? read : undefined;
        }, `reply ${turn}'s first word`);
        const from = seen.enterAt;
        list.push({
          drawn: seen.drawn - from,
          outs: Object.fromEntries(seen.outs.map(({ at, path: procedure }) => [procedure, at - from])),
          request: request.at - from,
          word: seen.word - from,
        });
        await plan.after();
      }
    } finally {
      await app.eval("window.__appFeelSend?.stop()");
    }
    return list;
  };

  // --- drags: a tab along its strip, the split's divider, the sidebar's edge ---
  /** Presses the nth match of `selector`, moves `dx` px in `steps` moves a frame apart, comes back the same way and lets go. */
  const dragAlong = async (selector, index, dx, steps) => {
    const from = await pointOf(selector, index);
    const held = { button: "left", buttons: 1 };
    await mouse("mouseMoved", from);
    await sleep(150);
    await mouse("mousePressed", from, { ...held, clickCount: 1 });
    const moves = [
      ...Array.from({ length: steps }, (_, at) => (dx * (at + 1)) / steps),
      ...Array.from({ length: steps }, (_, at) => dx - (dx * (at + 1)) / steps),
    ];
    for (const offset of moves) {
      await mouse("mouseMoved", { x: from.x + offset, y: from.y }, held);
      await sleep(16);
    }
    await mouse("mouseReleased", from, { button: "left", buttons: 0, clickCount: 1 });
  };
  PLANS["drag a tab"] = {
    // The release notes' tab, after the chat's in the left side's strip,
    // carried past the chat's and back.
    act: () => dragAlong("[data-group-up] [data-group-side] [role=tab]", 1, -160, 30),
    after: () => sleep(400),
    before: ensureSplit,
  };
  PLANS["drag the split's divider"] = {
    act: () => dragAlong('[data-group-up] [role=separator][aria-label="Resize sides"]', 0, -120, 30),
    after: () => sleep(400),
    before: ensureSplit,
  };
  PLANS["drag the sidebar's edge"] = {
    // Narrower first: a fixture's sidebar opens at its widest.
    act: () => dragAlong('[role=separator][aria-label="Resize the sidebar"]', 0, -120, 30),
    after: () => sleep(400),
    before: ensureSplit,
    done: dropSplit,
  };
  const PRESS_TYPES = new Set(["MOUSE_PRESSED", "MOUSE_RELEASED"]);
  const runDrag = async (step, cores) => {
    const plan = PLANS[step.name];
    await plan.before?.();
    const marks = [];
    const traced = await trace(async () => {
      for (let rep = 0; rep < reps; rep += 1) {
        if (cores === "efficiency") {
          pin();
        }
        marks.push(await putMark());
        await plan.act(rep);
        await plan.after?.(rep);
      }
    });
    await plan.done?.();
    const traceMarks = new Map(
      traced.events
        .filter((event) => event.name.startsWith("app-feel-") && event.ph !== "e")
        .map((event) => [event.name, event]),
    );
    return marks.map((mark, index) => {
      const inTrace = traceMarks.get(mark.name);
      const next = traceMarks.get(marks[index + 1]?.name);
      const own = traced.latencies.filter(
        (each) =>
          each.pid === inTrace?.pid &&
          each.start > inTrace.ts &&
          (next === undefined || each.start < next.ts),
      );
      const typeOf = (each) => each.args?.event_latency?.event_type;
      const press = own.find((each) => typeOf(each) === "MOUSE_PRESSED");
      const release = own.find(
        (each) => typeOf(each) === "MOUSE_RELEASED" && each.start > (press?.start ?? 0),
      );
      if (!press || !release) {
        return { source: "none" };
      }
      const moves = own.filter(
        (each) =>
          each.start > press.start && each.start < release.start && !PRESS_TYPES.has(typeOf(each)),
      );
      return {
        // When each dropped frame began, in ms from the press: where in the drag the drops were.
        droppedAt: traced.frames
          .filter(
            (frame) =>
              frame.pid === inTrace.pid &&
              frame.start >= press.start &&
              frame.start <= release.end &&
              frame.args?.frame_reporter?.state === "STATE_DROPPED",
          )
          .map((frame) => Math.round((frame.start - press.start) / 1000)),
        moveTypes: [...new Set(moves.map(typeOf))],
        moves: moves.map((each) => (each.end - each.start) / 1000),
        source: "EventLatency",
        ...framesBetween(traced, inTrace.pid, press.start, release.end),
      };
    });
  };

  // The browser process, whose children the efficiency pass pins: the one
  // listening on this instance's debugging port.
  browserPid = Number(
    execFileSync("lsof", ["-nP", `-iTCP:${app.port}`, "-sTCP:LISTEN", "-t"], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")[0],
  );
  const readings = {};
  try {
    for (const cores of coresList) {
      for (const step of STEPS) {
        if (!wanted(step.name)) {
          continue;
        }
        say(`${cores}: ${step.name}`);
        readings[`${step.name}|${cores}`] =
          step.kind === "send"
            ? await runSend(step)
            : step.kind === "drag"
              ? await runDrag(step, cores)
              : await runStep(step, cores);
        if (cores === "efficiency") {
          unpin();
        }
      }
    }
  } finally {
    unpin();
    stopPictures?.();
  }

  // --- render counts, under the probe ---
  const counts = {};
  if (args.counts !== false) {
    await installProbe(app);
    await app.waitFor("window.__studioDrive && window.__perfProbe", { timeout: 60_000 });
    await sleep(3000);
    await cdp.send("Accessibility.disable").catch(() => undefined);
    for (const step of STEPS) {
      if (!wanted(step.name)) {
        continue;
      }
      const plan = PLANS[step.name];
      await plan.before?.();
      const each = [];
      for (let rep = 0; rep < countReps; rep += 1) {
        await plan.each?.(rep);
        await app.eval("window.__perfProbe.reset()");
        await plan.act(rep);
        await sleep(plan.watchMs ?? windowMs);
        each.push(await app.eval("window.__perfProbe.snapshot({ components: 5, rpc: 0 })"));
        await plan.after?.(rep);
      }
      await plan.done?.();
      counts[step.name] = {
        commits: spread(each.map((snap) => snap.commits)),
        components: spread(each.map((snap) => snap.fibersRendered)),
        top: each.at(-1)?.topComponents?.slice(0, 5),
      };
    }
  }

  // --- rows and the table ---
  const rows = [];
  for (const [stepAndCores, list] of Object.entries(readings)) {
    const [name, cores] = stepAndCores.split("|");
    const step = STEPS.find((each) => each.name === name);
    const components = counts[name] && {
      components: counts[name].components,
      topComponents: counts[name].top,
    };
    if (step.kind === "send") {
      const procedures = [...new Set(list.flatMap((each) => Object.keys(each.outs)))];
      rows.push({
        cores,
        drawn: spread(list.map((each) => each.drawn)),
        // The first request of each procedure the page sent after Return, in
        // the order the first rep sent them.
        outs: Object.fromEntries(
          procedures.map((procedure) => [procedure, spread(list.map((each) => each.outs[procedure]))]),
        ),
        over: [],
        readings: list,
        reps: list.length,
        request: spread(list.map((each) => each.request)),
        step: name,
        word: spread(list.map((each) => each.word)),
        ...components,
      });
      continue;
    }
    if (step.kind === "drag") {
      const row = {
        cores,
        dropped: spread(list.map((each) => each.droppedPct)),
        droppedRun: spread(list.map((each) => each.droppedRun)),
        frames: {
          dropped: list.reduce((sum, each) => sum + (each.dropped ?? 0), 0),
          presented: list.reduce((sum, each) => sum + (each.presented ?? 0), 0),
        },
        // Every move's, pooled over the reps.
        latency: spread(list.flatMap((each) => each.moves ?? [])),
        latencySource: [...new Set(list.map((each) => each.source))].join("+"),
        moveTypes: [...new Set(list.flatMap((each) => each.moveTypes ?? []))],
        readings: list.map(({ dropped, droppedAt, droppedRun, moves, presented }) => ({
          dropped,
          droppedAt,
          droppedRun,
          moves,
          presented,
        })),
        reps: list.length,
        step: name,
        ...components,
      };
      row.over = judge(step.budgets, row);
      rows.push(row);
      continue;
    }
    const sources = [
      ...new Set(list.map((each) => (each.latency === undefined && each.source !== "mark" ? "none" : each.source))),
    ];
    const row = {
      cores,
      dropped: spread(list.map((each) => each.droppedPct)),
      droppedRun: spread(list.map((each) => each.droppedRun)),
      // Over every rep: frames begun with something to draw, and dropped.
      frames: {
        dropped: list.reduce((sum, each) => sum + (each.dropped ?? 0), 0),
        presented: list.reduce((sum, each) => sum + (each.presented ?? 0), 0),
      },
      first: spread(list.map((each) => each.first)),
      latency: spread(list.map((each) => each.latency)),
      latencySource: sources.join("+"),
      press: spread(list.map((each) => each.press)),
      reps: list.length,
      settled: spread(list.map((each) => each.settled)),
      // Where on screen each rep's last change was, as shares of the window.
      settledBoxes: list.map((each) => each.settledBox ?? null),
      // Each rep's own times, so runs taken apart can be pooled.
      readings: list.map(({ first, latency, press, settled }) => ({ first, latency, press, settled })),
      step: name,
      ...components,
    };
    row.over = judge(step.budgets, row);
    rows.push(row);
  }
  writeFileSync(path.join(out, "rows.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n"));
  const table = markdown(rows);
  writeFileSync(path.join(out, "table.md"), table);
  return { out, table };
}

/** Which of a step's budgets its readings are over, each as `what reading > budget`. */
export function judge(budgets, row) {
  const over = [];
  for (const name of budgets) {
    const budget = BUDGETS[name];
    if (name === "keystroke" && row.latency && row.latency.p95 > budget.latencyP95Ms) {
      over.push(`latency p95 ${row.latency.p95} > ${budget.latencyP95Ms}`);
    }
    if (name === "press" && row.press && row.press.p95 > budget.latencyP95Ms) {
      over.push(`press p95 ${row.press.p95} > ${budget.latencyP95Ms}`);
    }
    if (name === "switch") {
      if (row.first && row.first.p95 > budget.firstChangeP95Ms) {
        over.push(`first p95 ${row.first.p95} > ${budget.firstChangeP95Ms}`);
      }
      if (row.settled && row.settled.p95 > budget.settledP95Ms) {
        over.push(`settled p95 ${row.settled.p95} > ${budget.settledP95Ms}`);
      }
    }
    if (name === "transition" && row.dropped && row.dropped.p50 > budget.droppedPct) {
      over.push(`dropped p50 ${row.dropped.p50}% > ${budget.droppedPct}%`);
    }
    if (name === "transition" && row.droppedRun && row.droppedRun.p95 > budget.droppedRun) {
      over.push(`dropped in a row p95 ${row.droppedRun.p95} > ${budget.droppedRun}`);
    }
    if (name === "drag" && row.latency) {
      if (row.latency.p50 > budget.latencyP50Ms) {
        over.push(`move latency p50 ${row.latency.p50} > ${budget.latencyP50Ms}`);
      }
      if (row.latency.p95 > budget.latencyP95Ms) {
        over.push(`move latency p95 ${row.latency.p95} > ${budget.latencyP95Ms}`);
      }
    }
  }
  return over;
}

function markdown(rows) {
  const cell = (value, unit = "") =>
    value ? `${value.p50} / ${value.p95} / ${value.max}${unit}` : "-";
  const lines = [
    "Times in ms from the input, p50 / p95 / max over the reps. latency: EventLatency (trace) unless marked; first and settled: screencast; dropped: PipelineReporter (trace); components: perf probe, full speed.",
    "",
    "| step | cores | latency | press | first change | settled | dropped % | dropped in a row | components | over budget |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  const sendRows = rows.filter((row) => row.word);
  for (const row of rows.filter((each) => !each.word)) {
    lines.push(
      `| ${row.step} | ${row.cores} | ${row.latencySource === "mark" ? "not in page" : `${cell(row.latency)}${row.latencySource === "EventLatency" ? "" : ` (${row.latencySource})`}`} | ${cell(row.press)} | ${cell(row.first)} | ${cell(row.settled)} | ${cell(row.dropped)} | ${cell(row.droppedRun)} | ${row.components ? `${row.components.p50}` : "-"} | ${row.over.join("; ") || "within"} |`,
    );
  }
  if (sendRows.length > 0) {
    lines.push(
      "",
      "Sends, in ms from Return: to the stand-in receiving the request, the reply's first word in the page and the frame after; then to the first request of each procedure the page sent.",
      "",
      "| step | cores | request | first word | drawn | requests on the way |",
      "| --- | --- | ---: | ---: | ---: | --- |",
    );
    for (const row of sendRows) {
      const outs = Object.entries(row.outs)
        .map(([procedure, at]) => `${procedure} ${at.p50}/${at.p95}`)
        .join("; ");
      lines.push(
        `| ${row.step} | ${row.cores} | ${cell(row.request)} | ${cell(row.word)} | ${cell(row.drawn)} | ${outs} |`,
      );
    }
  }
  return lines.join("\n");
}
