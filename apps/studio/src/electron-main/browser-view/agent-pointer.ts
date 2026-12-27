import type { WebContents } from "electron";

import { isPageWork } from "@instrument-org/workspace/electron";
import { getAppZoom } from "@/electron-main/stores/workspace/window-state";
import { osConventionsFor } from "@/shared/os-conventions";
import { noop } from "radashi";

import type { BrowserEntry } from "./entry";

import { emulationScaleOf } from "./device-emulation";
import { isDrivenByWorkingAgent } from "./workspace-browser";

/**
 * The agent's pointer: a dart drawn in the page where an agent works, so the
 * person watching the tab sees where it moves, clicks, types and scrolls. It
 * comes in when an agent starts working in the page, stays at the last place
 * it acted for as long as an agent with a turn running has driven the tab,
 * floating with a light passing through it while the agent thinks, and goes
 * once none has. It ripples where it presses, gives way to a caret where the
 * agent's typing goes, and names the shortcuts it presses.
 *
 * It is drawn the way a browser extension's content script draws over a page:
 * from a world of its own, so the page's scripts cannot reach its state, into
 * a closed shadow root the page's styles cannot reach, hidden from assistive
 * technology and from hit testing, and put in the top layer so a page's dialog
 * or full-screen element does not cover it. Being part of the page, it is in
 * every picture taken of the page except the agent's own screenshots and
 * PDFs, which hide it while they are taken, and no printed copy of the page
 * has it.
 *
 * A page's own zoom scales everything drawn in it, so each act carries the
 * size to draw the pointer at (`pointerSize`), which keeps it one size on
 * screen whatever the page's zoom: the app's size for it, as the app's own
 * chrome is.
 */

/** The isolated world the pointer runs in, one no other script of the app uses. */
const POINTER_WORLD = 1077;

/** How long the page is given to apply a change before it is given up on: a page held by a dialog or a busy script answers late or never. */
const PAGE_TIMEOUT_MS = 1000;

/**
 * The longest an agent's mouse move waits for the pointer to arrive before it
 * is sent, so the page sees the move, and the press after it, as the pointer
 * lands. Longer than the longest glide.
 */
const GLIDE_WAIT_MS = 450;

/** How often a showing pointer asks whether an agent at work still drives the tab. */
const PRESENCE_CHECK_MS = 1000;

type Point = { x: number; y: number };

/** What the page is told to show. */
type Act =
  | ({ kind: "move" | "press" | "release" } & Point)
  | ({ kind: "restore" } & Point)
  | ({ kind: "scroll"; dy: number } & Partial<Point>)
  | { kind: "key"; words: string }
  | { kind: "here" | "hide" | "leave" | "size" | "type" | "unhide" };

type Queued = { act: Act; done: () => void };

type PointerState = {
  /** Where the agent last moved, pressed, released or scrolled, for a document the tab loads next. */
  at: Point | undefined;
  /** How many captures want the page without it; a document given the pointer meanwhile gets it hidden. */
  hides: number;
  /** Whether the pointer is showing: from an agent's first command in the tab until no agent at work drives it. */
  present: boolean;
  /** What is still to go to the page, oldest first; a move replaces a move waiting before it. */
  queue: Queued[];
  /** Whether an act is on its way to the page, so the next waits rather than racing it. */
  sending: boolean;
  /** The size the page last drew the pointer at; undefined until an act has gone to it. */
  size: number | undefined;
  watch: ReturnType<typeof setInterval> | undefined;
};

const pointers = new WeakMap<BrowserEntry, PointerState>();

function stateOf(entry: BrowserEntry): PointerState {
  let state = pointers.get(entry);
  if (!state) {
    state = {
      at: undefined,
      hides: 0,
      present: false,
      queue: [],
      sending: false,
      size: undefined,
      watch: undefined,
    };
    pointers.set(entry, state);
  }
  return state;
}

/**
 * Shows an agent's command to a tab's page before it is sent. In a tab a slot
 * shows, a mouse move resolves once the pointer has glided to its point, or
 * after `GLIDE_WAIT_MS`, so the move and the press after it reach the page as
 * the pointer lands, and everything else once the page has it. In a tab no
 * slot shows, nothing waits: the acts still go to the page in order, so the
 * pointer is where the agent last acted when the tab is shown. Only the page's own
 * commands place it: one to a frame in a process of its own is in the
 * frame's coordinates, and only says the agent is at work. Never throws, so
 * it cannot fail the command it shows.
 */
export function showAgentCommand(
  entry: BrowserEntry,
  method: string,
  params: unknown,
  frameSession: string | undefined,
): Promise<void> {
  const act = actOf(method, params, frameSession);
  if (!act) {
    return Promise.resolve();
  }
  const state = stateOf(entry);
  if ("x" in act && act.x !== undefined && act.y !== undefined) {
    state.at = { x: act.x, y: act.y };
  }
  if (act.kind === "here" && state.present) {
    return Promise.resolve();
  }
  arrive(entry, state);
  const sent = send(entry, state, act);
  return entry.shown ? sent : Promise.resolve();
}

function actOf(
  method: string,
  params: unknown,
  frameSession: string | undefined,
): Act | undefined {
  // agent-browser's bookkeeping (attaching, switching domains on, checking
  // that a page answers) reaches every tab it can see, so only work in a page
  // says the agent is in it.
  if (!isPageWork(method, params)) {
    return undefined;
  }
  if (frameSession !== undefined) {
    return { kind: "here" };
  }
  const p = (params ?? {}) as {
    deltaY?: unknown;
    key?: unknown;
    modifiers?: unknown;
    type?: unknown;
    x?: unknown;
    y?: unknown;
  };
  if (method === "Input.dispatchMouseEvent") {
    const { type, x, y } = p;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      return { kind: "here" };
    }
    switch (type) {
      case "mouseMoved":
        return { kind: "move", x, y };
      case "mousePressed":
        return { kind: "press", x, y };
      case "mouseReleased":
        return { kind: "release", x, y };
      case "mouseWheel": {
        const dy = typeof p.deltaY === "number" ? p.deltaY : 0;
        // agent-browser sends a wheel where its own mouse last was, and
        // that starts at the page's corner until it first moves the mouse:
        // a wheel there has no point of its own and scrolls where the
        // pointer is.
        return x === 0 && y === 0
          ? { dy, kind: "scroll" }
          : { dy, kind: "scroll", x, y };
      }
      default:
        return { kind: "here" };
    }
  }
  if (
    method === "Input.dispatchKeyEvent" &&
    (p.type === "keyDown" || p.type === "rawKeyDown")
  ) {
    const words = keyWords(p.key, p.modifiers, process.platform);
    return words ? { kind: "key", words } : { kind: "type" };
  }
  if (method === "Input.insertText") {
    return { kind: "type" };
  }
  return { kind: "here" };
}

/** CDP's `modifiers` bits, in the order a shortcut writes them. */
const MODIFIER_BITS = [
  [2, "control"],
  [1, "alt"],
  [8, "shift"],
  [4, "command"],
] as const;
const ALT_CONTROL_META = 1 | 2 | 4;

const KEY_NAMES: Record<string, string> = {
  " ": "Space",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  Escape: "Esc",
};

/**
 * What the pointer's tag shows for a key the agent presses: the shortcut as
 * the system the app runs on writes it (⌘A on a Mac, Ctrl+A elsewhere), or a
 * named key such as Return or Tab. Undefined for a key that only types its
 * character, which the caret shows, and for a modifier pressed on its own,
 * which leads the key that names the shortcut.
 */
export function keyWords(
  key: unknown,
  modifiers: unknown,
  platform: string,
): string | undefined {
  if (
    typeof key !== "string" ||
    !key ||
    ["Alt", "Control", "Meta", "Shift"].includes(key)
  ) {
    return undefined;
  }
  const bits = typeof modifiers === "number" ? modifiers : 0;
  const named = key.length > 1 || key === " ";
  if (!named && !(bits & ALT_CONTROL_META)) {
    return undefined;
  }
  const os = osConventionsFor(platform);
  const name =
    key === "Enter"
      ? os.returnKey
      : (KEY_NAMES[key] ?? (named ? key : key.toUpperCase()));
  return [
    ...MODIFIER_BITS.filter(([bit]) => bits & bit).map(
      ([, modifier]) => os.modifierKeys[modifier],
    ),
    name,
  ].join(os.keyJoiner);
}

/** Marks the pointer showing and starts asking whether an agent at work still drives the tab. */
function arrive(entry: BrowserEntry, state: PointerState) {
  if (state.present) {
    return;
  }
  state.present = true;
  clearInterval(state.watch);
  state.watch = setInterval(() => {
    void stillDriven(entry, state);
  }, PRESENCE_CHECK_MS);
}

async function stillDriven(entry: BrowserEntry, state: PointerState) {
  const wc = entry.webContents;
  const driven =
    !!wc &&
    !wc.isDestroyed() &&
    // A tab whose drivers cannot be read keeps its pointer until they can.
    (await isDrivenByWorkingAgent(entry.targetId).catch(() => true));
  if (driven && state.present && pointerSizeIn(entry, wc) !== state.size) {
    // The page's zoom or the app's changed under a pointer at rest, which no
    // act of the agent's would resize until its next.
    void send(entry, state, { kind: "size" });
  }
  if (driven || !state.present) {
    return;
  }
  state.present = false;
  clearInterval(state.watch);
  state.watch = undefined;
  if (wc && !wc.isDestroyed()) {
    void send(entry, state, { kind: "leave" });
  }
}

/**
 * Puts the pointer back on a document the page just loaded, where it last
 * was: a click that follows a link takes the old document, and the pointer
 * drawn in it, with it the moment the new one commits.
 */
export function carryAgentPointer(entry: BrowserEntry): void {
  const state = pointers.get(entry);
  if (!state?.present) {
    return;
  }
  void send(
    entry,
    state,
    state.at ? { kind: "restore", ...state.at } : { kind: "here" },
  );
}

/**
 * Runs `take` with the pointer hidden, for a screenshot the agent asked for:
 * the pointer is there for the person, and in the agent's own picture of the
 * page it would only cover what it is looking at.
 */
export async function withoutAgentPointer<T>(
  entry: BrowserEntry,
  take: () => Promise<T>,
): Promise<T> {
  const unhide = await hideAgentPointer(entry);
  try {
    return await take();
  } finally {
    unhide();
  }
}

/**
 * Hides the pointer, for a capture taken over several commands
 * (`holdCapture`), resolving once the page has; answers what shows it again.
 */
export async function hideAgentPointer(
  entry: BrowserEntry,
): Promise<() => void> {
  const state = stateOf(entry);
  state.hides += 1;
  if (state.present) {
    await send(entry, state, { kind: "hide" });
  }
  return () => {
    state.hides -= 1;
    if (state.hides === 0 && state.present) {
      void send(entry, state, { kind: "unhide" });
    }
  };
}

/** Queues an act for the page; resolves once the page has done it, or given up on. */
function send(
  entry: BrowserEntry,
  state: PointerState,
  act: Act,
): Promise<void> {
  return new Promise((done) => {
    const last = state.queue.at(-1);
    if (act.kind === "move" && last?.act.kind === "move") {
      // A drag's moves never queue up behind a slow page: the newest is the
      // one worth drawing, and the move it replaces is sent on at once.
      state.queue.pop();
      last.done();
    }
    state.queue.push({ act, done });
    void drain(entry, state);
  });
}

async function drain(entry: BrowserEntry, state: PointerState) {
  if (state.sending) {
    return;
  }
  state.sending = true;
  try {
    for (;;) {
      const next = state.queue.shift();
      if (!next) {
        return;
      }
      const wc = entry.webContents;
      if (wc && !wc.isDestroyed()) {
        state.size = pointerSizeIn(entry, wc);
        await applyInPage(wc, next.act, state.size, state.hides > 0);
      }
      next.done();
    }
  } finally {
    state.sending = false;
  }
}

/**
 * How many of a page's px one px of the pointer takes, for a pointer that is
 * the same size on screen whatever scales its page. The page's zoom and the
 * scale a device preview draws it at both shrink or grow what is drawn in
 * it, so the pointer is drawn at their inverse; the app's UI zoom scales it
 * with the app's own chrome. 1 for a factor that is not a scale.
 */
export function pointerSize({
  appZoom,
  emulationScale,
  pageZoom,
}: {
  appZoom: number;
  emulationScale: number;
  pageZoom: number;
}): number {
  const size = appZoom / (pageZoom * emulationScale);
  return Number.isFinite(size) && size > 0 ? Math.round(size * 1e4) / 1e4 : 1;
}

function pointerSizeIn(entry: BrowserEntry, wc: WebContents): number {
  return pointerSize({
    appZoom: getAppZoom(),
    emulationScale: emulationScaleOf(entry),
    pageZoom: wc.getZoomFactor(),
  });
}

/** Applies an act in the page at a pointer size, installing the pointer first in a document that has none, `hidden` while a capture wants the page without it. */
async function applyInPage(
  wc: WebContents,
  act: Act,
  size: number,
  hidden: boolean,
): Promise<void> {
  const payload = `${JSON.stringify(act)}, ${size}`;
  const timeoutMs = act.kind === "move" ? GLIDE_WAIT_MS : PAGE_TIMEOUT_MS;
  const answer = await runInPage(
    wc,
    `globalThis.__instrumentAgentPointer ? globalThis.__instrumentAgentPointer.apply(${payload}) : "${MISSING}"`,
    timeoutMs,
  );
  // A document with no pointer has nothing to take away or hide.
  if (
    answer === MISSING &&
    act.kind !== "leave" &&
    act.kind !== "hide" &&
    act.kind !== "size" &&
    act.kind !== "unhide"
  ) {
    await runInPage(
      wc,
      `(${POINTER_SOURCE})(${JSON.stringify({ ...POINTER_CONFIG, hidden })}).apply(${payload})`,
      timeoutMs,
    );
  }
}

const MISSING = "__missing__";

async function runInPage(
  wc: WebContents,
  code: string,
  timeoutMs: number,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return await Promise.race([
    // Called inside the chain so a contents torn down meanwhile rejects
    // rather than throws.
    Promise.resolve()
      .then(
        // Cast: Electron types the script's answer as `any`.
        () =>
          wc.executeJavaScriptInIsolatedWorld(POINTER_WORLD, [
            { code },
          ]) as Promise<unknown>,
      )
      .catch(noop),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
      }, timeoutMs);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

const POINTER_CONFIG = {
  /** The brand teal of the app, so the pointer reads as the app's agent rather than the page's own cursor. */
  color: "#0e7869",
  /** The light that crosses it, a paler `--shimmer-glint` of the chat's working line. */
  glint: "#a5ffe2",
};

// Runs in the page's document, in the pointer's own world, once per document:
// it builds the pointer and returns what main drives it through, kept on that
// world's global. Everything is styled through the CSSOM rather than a
// <style> element or markup, which a page's Content-Security-Policy or Trusted
// Types could refuse, and with !important on the host, which the page's own
// rules can reach. The tag's words are drawn by a constructed stylesheet's
// `content`, so the page's find-in-page and `window.find` never match them.
const POINTER_SOURCE = String.raw`function (config) {
  const COLOR = config.color;
  const GLINT = config.glint;
  const SVG = "http://www.w3.org/2000/svg";
  // Where the dart's tip is in its box; the tag sits in its notch.
  const TIP = 2.78;
  const TAG_X = 16.9;
  const TAG_Y = 12.4;
  // How long a key's name stays on the tag after the press.
  const KEY_NAME_MS = 1400;
  // How long after an act the dart starts to idle: exactly still until then,
  // so the act lands on its point, then floating with light crossing it.
  const IDLE_AFTER_MS = 550;
  // The float: the dart sways, bobs and tilts on one slow loop, easing in, and
  // back to its point by the time the shortest glide lands. Lengths are in the
  // pointer's px, tilt in deg.
  const FLOAT_MS = 4000;
  const SWAY = 1.65;
  const BOB = 1.95;
  const LIFT = 1.65;
  const TILT = 2.5;
  const FLOAT_IN_MS = 800;
  const FLOAT_OUT_MS = 140;
  const FLOAT_FRAME_MS = 100;
  // The glint: a band of light crosses the dart, as it crosses the chat's
  // working line, once each GLINT_MS, in as many steps as draw it at 30 fps.
  const GLINT_MS = 1700;
  const GLINT_PASS = 0.72;
  const GLINT_STEPS = 36;
  // A glide shorter than this goes straight, upright and stops where it lands;
  // a longer one swoops, leans and overshoots. In the pointer's px.
  const SHORT_HOP = 320;
  // On a long glide the dart turns its tip toward where it is going, at most this
  // far (less in a drag), and is upright again as it lands.
  const LEAN_DEG = 30;
  const LEAN_DRAG_DEG = 15;
  // The longest step the springs take at once: one frame at 60 a second.
  const SPRING_STEP_MS = 17;
  // The direction from the dart's body to its tip, which points up and left.
  const TIP_AXIS = Math.atan2(-1, -1);
  // How long after typing or a key the caret keeps finding where the page
  // put the text, which it does once the input reaches it.
  const CARET_FOLLOW_MS = 400;
  // The field styles the caret's measuring copy of an input takes.
  const MIRRORED = ["box-sizing", "width", "height", "padding-top", "padding-right", "padding-bottom", "padding-left", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "border-style", "font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-variant", "font-feature-settings", "letter-spacing", "word-spacing", "line-height", "text-indent", "text-transform", "text-align", "tab-size", "direction"];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const smooth = (e0, e1, v) => {
    const t = clamp((v - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const set = (element, styles, priority) => {
    for (const [name, value] of Object.entries(styles)) {
      element.style.setProperty(name, value, priority);
    }
  };

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.setAttribute("popover", "manual");
  set(host, {
    position: "fixed",
    inset: "0 auto auto 0",
    width: "0",
    height: "0",
    margin: "0",
    padding: "0",
    border: "0",
    overflow: "visible",
    background: "transparent",
    "pointer-events": "none",
    "z-index": "2147483647",
    display: "block",
    visibility: config.hidden ? "hidden" : "visible",
  }, "important");
  const root = host.attachShadow({ mode: "closed" });
  let say = (element, words) => {
    element.textContent = words;
  };
  try {
    const sheet = new CSSStyleSheet();
    // Printing leaves it out: the person's own print, the page's
    // window.print() and the agent's PDF of the page all print the document.
    sheet.replaceSync(
      ".words::after { content: attr(data-words); } @media print { * { display: none !important; } }",
    );
    root.adoptedStyleSheets = [sheet];
    say = (element, words) => {
      element.setAttribute("data-words", words);
    };
  } catch {}

  const ring = document.createElement("div");
  set(ring, {
    position: "absolute",
    left: "0",
    top: "0",
    width: "30px",
    height: "30px",
    margin: "-15px 0 0 -15px",
    "border-radius": "50%",
    border: "2px solid " + COLOR,
    "box-sizing": "border-box",
    opacity: "0",
  });
  // The agent's own caret, where its typing goes, in the page's px.
  const caret = document.createElement("div");
  set(caret, {
    position: "absolute",
    left: "0",
    top: "0",
    width: "2px",
    height: "0",
    "border-radius": "1px",
    "background-color": COLOR,
    opacity: "0",
  });
  // A hidden copy of a text field's text up to its caret, which says where
  // the caret is, since a field's text has no range to measure.
  const mirror = document.createElement("div");
  set(mirror, {
    position: "absolute",
    left: "0",
    top: "0",
    visibility: "hidden",
    overflow: "hidden",
  });
  // The body sits on the point and fades; the pose turns and scales the dart
  // about its tip.
  const body = document.createElement("div");
  set(body, {
    position: "absolute",
    left: "0",
    top: "0",
    opacity: "0",
    "will-change": "transform, opacity",
  });
  // The sized box scales the dart and its tag about the tip, to the size main
  // asks for: s.size page px to each px of the pointer's own, which its
  // lengths and the distances its motion goes by are in.
  const sized = document.createElement("div");
  set(sized, { position: "absolute", left: "0", top: "0", "transform-origin": "0 0" });
  const pose = document.createElement("div");
  set(pose, { position: "absolute", left: "0", top: "0", "transform-origin": "0 0", transition: "opacity 140ms ease" });
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("width", "26");
  svg.setAttribute("height", "26");
  svg.setAttribute("viewBox", "0 0 26 26");
  set(svg, {
    display: "block",
    overflow: "visible",
    transform: "translate(-" + TIP + "px, -" + TIP + "px)",
    filter: "drop-shadow(0 1px 2px rgb(0 0 0 / 0.3))",
  });
  const dart = document.createElementNS(SVG, "path");
  dart.setAttribute("d", "M2.08 5.88A2.97 2.97 0 0 1 5.88 2.08L21.25 7.53A2.86 2.86 0 0 1 21.01 13L15.08 14.52A0.77 0.77 0 0 0 14.52 15.08L13 21.01A2.86 2.86 0 0 1 7.53 21.25Z");
  dart.setAttribute("fill", COLOR);
  dart.setAttribute("stroke", "white");
  dart.setAttribute("stroke-width", "1.5");
  dart.setAttribute("stroke-linejoin", "round");
  svg.append(dart);
  // The glint: a bar of light at 45 degrees, cut to the dart, with the dart's
  // outline over it so the bar stays inside the white edge.
  const part = (name, attributes, ...children) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    element.append(...children);
    return element;
  };
  const DART = dart.getAttribute("d");
  const bar = part("rect", { x: "-7", y: "-14", width: "14", height: "54", fill: "url(#glint)" });
  const glint = part(
    "g",
    { opacity: "0" },
    part(
      "linearGradient",
      { id: "glint" },
      part("stop", { offset: "0", "stop-color": GLINT, "stop-opacity": "0" }),
      part("stop", { offset: "0.5", "stop-color": GLINT }),
      part("stop", { offset: "1", "stop-color": GLINT, "stop-opacity": "0" }),
    ),
    part("clipPath", { id: "dart" }, part("path", { d: DART })),
    part("g", { "clip-path": "url(#dart)" }, part("g", { transform: "rotate(45 13 13)" }, bar)),
    part("path", { d: DART, fill: "none", stroke: "white", "stroke-width": "1.5", "stroke-linejoin": "round" }),
  );
  svg.append(glint);
  pose.append(svg);
  // Every inherited property is set, since the shadow tree inherits the
  // page's text styles through the host.
  const tag = document.createElement("div");
  tag.className = "words";
  set(tag, {
    position: "absolute",
    left: TAG_X + "px",
    top: TAG_Y + "px",
    width: "max-content",
    padding: "1px 7px",
    "border-radius": "99px",
    "background-color": COLOR,
    color: "white",
    font: "500 11px/16px Inter, system-ui, sans-serif",
    "font-feature-settings": "normal",
    "letter-spacing": "normal",
    "word-spacing": "normal",
    "text-transform": "none",
    "text-shadow": "none",
    "text-align": "left",
    "text-indent": "0",
    "white-space": "nowrap",
    direction: "ltr",
    "writing-mode": "horizontal-tb",
    "user-select": "none",
    "box-shadow": "0 0 0 1px white, 0 1px 3px rgb(0 0 0 / 0.25)",
    opacity: "0",
    transition: "opacity 320ms ease",
  });
  sized.append(pose, tag);
  body.append(sized);
  root.append(mirror, caret, ring, body);
  document.documentElement.append(host);

  const s = {
    shown: false,
    leaving: false,
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    flight: null,
    side: 1,
    size: 1,
    scale: 1,
    scaleV: 0,
    pressed: false,
    nudge: 0,
    nudgeV: 0,
    raf: 0,
    last: 0,
    // The wait before the dart idles, and the glint and float once they run.
    rest: 0,
    glint: null,
    floats: [],
    caretOn: false,
    caretUntil: 0,
    blink: null,
    words: "",
    unname: 0,
    tagW: 0,
    tagH: 0,
    flip: "",
  };

  const raise = () => {
    try {
      if (host.matches(":popover-open")) host.hidePopover();
      host.showPopover();
    } catch {}
  };

  // The tag shows only while it names a key; it fades out with its last words
  // still on it, and the dart alone stays.
  const label = (words) => {
    tag.style.opacity = words ? "1" : "0";
    if (!words || s.words === words) return;
    s.words = words;
    say(tag, words);
    s.tagW = tag.offsetWidth;
    s.tagH = tag.offsetHeight;
    s.flip = "";
  };
  const nameKey = (words) => {
    label(words);
    clearTimeout(s.unname);
    s.unname = setTimeout(() => label(""), KEY_NAME_MS);
  };

  // Near the page's right or bottom edge the tag goes to the other side of
  // the tip, where it is not cut off.
  const placeTag = () => {
    const view = document.documentElement;
    const right = s.x + (TAG_X + s.tagW + 2) * s.size > (view.clientWidth || innerWidth);
    const below = s.y + (TAG_Y + s.tagH + 2) * s.size > (view.clientHeight || innerHeight);
    const flip = (right ? "r" : "") + (below ? "b" : "");
    if (flip === s.flip) return;
    s.flip = flip;
    tag.style.left = (right ? -s.tagW - 4 : TAG_X) + "px";
    tag.style.top = (below ? -s.tagH - 4 : TAG_Y) + "px";
  };

  // The float's keyframes from one time on its loop to another, at a strength
  // from 0 to 1 for each time.
  const floatFrames = (from, to, strength) => {
    const frames = [];
    for (let ms = from; ms <= to; ms += FLOAT_FRAME_MS) {
      const phase = (ms / FLOAT_MS) * Math.PI * 2;
      const by = strength(ms);
      const x = SWAY * Math.sin(phase) * by;
      const y = (BOB * Math.cos(phase) - LIFT) * by;
      frames.push({ translate: x + "px " + y + "px", rotate: TILT * Math.cos(phase) * by + "deg" });
    }
    return frames;
  };
  // The tag floats with the dart but stays level.
  const animateFloat = (frames, timing) => [
    pose.animate(frames, timing),
    tag.animate(frames.map(({ translate }) => ({ translate })), timing),
  ];
  const startFloat = () => {
    s.floats = [
      ...animateFloat(
        floatFrames(0, FLOAT_IN_MS, (ms) => smooth(0, FLOAT_IN_MS, ms)),
        { duration: FLOAT_IN_MS },
      ),
      ...animateFloat(
        floatFrames(FLOAT_IN_MS, FLOAT_IN_MS + FLOAT_MS, () => 1),
        { delay: FLOAT_IN_MS, duration: FLOAT_MS, iterations: Infinity },
      ),
    ];
  };
  const stopFloat = () => {
    if (!s.floats.length) return;
    const { translate, rotate } = getComputedStyle(pose);
    for (const animation of s.floats) animation.cancel();
    s.floats = [];
    animateFloat(
      [{ translate, rotate }, { translate: "0px 0px", rotate: "0deg" }],
      { duration: FLOAT_OUT_MS, easing: "ease-out" },
    );
  };
  const stopIdle = () => {
    clearTimeout(s.rest);
    stopFloat();
    glint.setAttribute("opacity", "0");
    if (s.glint) {
      s.glint.cancel();
      s.glint = null;
    }
  };
  // The dart is still from here, and idles if nothing follows. The float and
  // the glint are animations, so an idle pointer runs no script.
  const rest = () => {
    stopIdle();
    s.rest = setTimeout(() => {
      if (!s.shown || s.pressed || s.flight || s.caretOn || still()) return;
      startFloat();
      glint.setAttribute("opacity", "1");
      s.glint = bar.animate(
        [
          { transform: "translateX(-8px)", easing: "steps(" + GLINT_STEPS + ")" },
          { transform: "translateX(34px)", offset: GLINT_PASS },
          { transform: "translateX(34px)" },
        ],
        { duration: GLINT_MS, iterations: Infinity },
      );
    }, IDLE_AFTER_MS);
  };

  const frame = (now) => {
    s.raf = 0;
    const dt = s.last ? Math.min(50, now - s.last) : 16;
    s.last = now;
    const f = s.flight;
    const into = f ? now - f.start : 0;
    if (f) {
      const u = clamp((now - f.start) / f.dur, 0, 1);
      const m = smoother(Math.min(1, u / f.mainEnds));
      const a = 1 - m;
      let x = a * a * a * f.x0 + 3 * a * a * m * f.c1x + 3 * a * m * m * f.c2x + m * m * m * f.ox;
      let y = a * a * a * f.y0 + 3 * a * a * m * f.c1y + 3 * a * m * m * f.c2y + m * m * m * f.oy;
      const fix = f.mainEnds < 1 ? smooth(f.fixStarts, 1, u) : 0;
      x += (f.x1 - f.ox) * fix;
      y += (f.y1 - f.oy) * fix;
      s.x = x;
      s.y = y;
      if (u >= 1) {
        s.x = f.x1;
        s.y = f.y1;
        s.flight = null;
        if (s.caretOn) s.caretUntil = now + CARET_FOLLOW_MS;
        rest();
        f.resolve();
      }
    }
    const vx = (s.x - s.prevX) / dt;
    const vy = (s.y - s.prevY) / dt;
    s.prevX = s.x;
    s.prevY = s.y;
    // The tip turns toward the travel, easing in and out so the dart is
    // upright as it sets off and as it lands. The chord fixes which way a
    // half turn goes, so a path that wobbles never flips it.
    let turn = 0;
    if (f && into < f.dur && f.far >= SHORT_HOP && !still()) {
      const ins = smooth(0, Math.min(150, f.dur / 2), into);
      const outs = smooth(0, Math.min(250, f.dur / 2), f.dur - into);
      const travel = Math.hypot(vx, vy) > 0.02 * s.size ? Math.atan2(vy, vx) : f.chord;
      const aim = wrap(f.chord - TIP_AXIS) + wrap(travel - f.chord);
      const cap = s.pressed ? LEAN_DRAG_DEG : LEAN_DEG;
      turn = cap * Math.tanh(aim / (cap * Math.PI / 180)) * ins * outs;
    }
    if (s.caretOn && !s.flight) {
      if (now < s.caretUntil) {
        placeCaret();
      } else if (!s.blink && !still()) {
        s.blink = caret.animate(
          [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }],
          { duration: 1060, iterations: Infinity },
        );
      }
    }
    // Springs: the press squeezes the dart and lets it bounce back; a scroll
    // nudges it the way the page went. A slow frame is taken in steps: in one
    // step of 47 ms or more the press spring overshoots further each frame,
    // and the dart grows without end.
    const target = s.leaving ? 0.6 : s.pressed ? 0.82 : 1;
    const steps = Math.ceil(dt / SPRING_STEP_MS);
    const t = dt / steps / 1000;
    for (let i = 0; i < steps; i++) {
      s.scaleV += (-700 * (s.scale - target) - 26 * s.scaleV) * t;
      s.scale += s.scaleV * t;
      s.nudgeV += (-300 * s.nudge - 21 * s.nudgeV) * t;
      s.nudge += s.nudgeV * t;
    }
    body.style.transform = "translate(" + s.x + "px, " + (s.y + s.nudge * s.size) + "px)";
    pose.style.transform = "rotate(" + turn + "deg) scale(" + s.scale + ")";
    placeTag();
    const settled =
      !s.flight &&
      !(s.caretOn && now < s.caretUntil) &&
      Math.abs(s.scale - target) < 0.002 &&
      Math.abs(s.scaleV) < 0.02 &&
      Math.abs(s.nudge) < 0.1 &&
      Math.abs(s.nudgeV) < 0.1;
    if (settled) {
      s.last = 0;
      return;
    }
    s.raf = requestAnimationFrame(frame);
  };
  const wake = () => {
    if (!s.raf) s.raf = requestAnimationFrame(frame);
  };
  const resize = (size) => {
    if (!(size > 0) || size === s.size) return;
    s.size = size;
    sized.style.transform = "scale(" + size + ")";
    s.flip = "";
    if (s.shown) wake();
  };

  // Glides from where the dart is to a point, in a time that grows with the
  // distance as a hand's does: straight there on a short hop, and further off
  // on a curve that swoops to one side, alternating, overshooting a little and
  // settling back. Resolves on arrival. The time, the swoop and the overshoot
  // go by the distance in the pointer's px.
  const fly = (x, y) =>
    new Promise((resolve) => {
      if (s.flight) s.flight.resolve();
      stopIdle();
      const dx = x - s.x;
      const dy = y - s.y;
      const d = Math.hypot(dx, dy);
      const far = d / s.size;
      if (far < 3 || still() || document.hidden) {
        s.flight = null;
        s.x = x;
        s.y = y;
        rest();
        wake();
        resolve();
        return;
      }
      const dur = clamp(80 + 70 * Math.log2(far / 24 + 1), 140, 380);
      s.side = -s.side;
      const nx = -dy / d;
      const ny = dx / d;
      const bow = Math.min(0.16 * far, 80) * smooth(SHORT_HOP, SHORT_HOP + 200, far) * s.side * s.size;
      const over = far < SHORT_HOP ? 0 : 4 * s.size;
      const ox = x + (dx / d) * over;
      const oy = y + (dy / d) * over;
      const flight = {
        x0: s.x,
        y0: s.y,
        c1x: s.x + dx * 0.3 + nx * bow,
        c1y: s.y + dy * 0.3 + ny * bow,
        c2x: s.x + dx * 0.75 + nx * bow * 0.6,
        c2y: s.y + dy * 0.75 + ny * bow * 0.6,
        ox,
        oy,
        x1: x,
        y1: y,
        start: performance.now(),
        dur,
        far,
        chord: Math.atan2(dy, dx),
        mainEnds: over > 0 ? 0.8 : 1,
        fixStarts: 0.66,
        resolve,
      };
      s.flight = flight;
      // A page that stops drawing mid-glide still answers.
      setTimeout(resolve, dur + 150);
      wake();
    });

  const center = () => ({
    x: Math.round((document.documentElement.clientWidth || innerWidth) / 2),
    y: Math.round((document.documentElement.clientHeight || innerHeight) / 2),
  });
  // Comes in at a point: fading in and popping up from small, or only fading
  // in where it carries on from the document before.
  const show = (point, pop) => {
    if (!host.isConnected) document.documentElement.append(host);
    if (s.shown && !s.leaving) return;
    raise();
    s.shown = true;
    s.leaving = false;
    s.flight = null;
    s.x = s.prevX = point.x;
    s.y = s.prevY = point.y;
    rest();
    body.style.transition = "opacity 160ms ease-out";
    body.style.opacity = "1";
    if (pop && !still()) {
      s.scale = 0.55;
      s.scaleV = 0;
    }
    wake();
  };
  const leave = () => {
    if (!s.shown) return;
    s.shown = false;
    s.leaving = true;
    s.pressed = false;
    clearTimeout(s.unname);
    stopIdle();
    hideCaret();
    body.style.transition = "opacity 260ms ease-in";
    body.style.opacity = "0";
    wake();
    setTimeout(() => {
      if (s.shown) return;
      s.leaving = false;
      label("");
      try {
        host.hidePopover();
      } catch {}
    }, 300);
  };

  const pulse = (x, y) => {
    ring.style.left = x + "px";
    ring.style.top = y + "px";
    ring.animate(
      [
        { opacity: 0.9, transform: "scale(" + 0.3 * s.size + ")" },
        { opacity: 0, transform: "scale(" + 1.6 * s.size + ")" },
      ],
      { duration: 480, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
  };

  // Where typing goes: the focused element, through open shadow roots. Null
  // when nothing but the page itself has focus.
  const focusedElement = () => {
    let element = document.activeElement;
    while (element && element.shadowRoot && element.shadowRoot.activeElement) {
      element = element.shadowRoot.activeElement;
    }
    if (!element || element === document.body || element === document.documentElement) {
      return null;
    }
    return element;
  };

  // Where the caret of a text field is, read off a copy of its text up to
  // the caret laid out in the field's own styles.
  const fieldCaret = (field, r) => {
    let at;
    try {
      at = field.selectionEnd;
    } catch {
      return null;
    }
    if (typeof at !== "number") return null;
    const style = getComputedStyle(field);
    for (const name of MIRRORED) mirror.style.setProperty(name, style.getPropertyValue(name));
    const area = field.tagName === "TEXTAREA";
    set(mirror, { "white-space": area ? "pre-wrap" : "pre", "overflow-wrap": area ? "break-word" : "normal" });
    const value = field.type === "password" ? "\u2022".repeat(field.value.length) : field.value;
    mirror.textContent = value.slice(0, at);
    const mark = document.createElement("span");
    mark.textContent = value.slice(at) || ".";
    mirror.append(mark);
    const m = mirror.getBoundingClientRect();
    const k = mark.getBoundingClientRect();
    mirror.textContent = "";
    const size = parseFloat(style.fontSize) || 13;
    const h = Math.min(parseFloat(style.lineHeight) || size * 1.2, size * 1.3);
    return {
      x: r.left + (k.left - m.left) - field.scrollLeft,
      // A one-line field centers its line.
      y: area ? r.top + (k.top - m.top) - field.scrollTop + (k.height - h) / 2 : r.top + (r.height - h) / 2,
      h,
    };
  };
  // Where the caret of editable content is: the end of the page's selection.
  const editableCaret = (element) => {
    const selection = getSelection();
    if (!selection || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0).cloneRange();
    if (!element.contains(range.endContainer)) return null;
    range.collapse(false);
    const rect = range.getClientRects()[0];
    if (rect) return { x: rect.left, y: rect.top, h: rect.height };
    // An empty line has no box of its own; its block says where it is.
    const node = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    if (!node) return null;
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const size = parseFloat(style.fontSize) || 13;
    return {
      x: box.left + (parseFloat(style.paddingLeft) || 0),
      y: box.top + (parseFloat(style.paddingTop) || 0),
      h: Math.min(parseFloat(style.lineHeight) || size * 1.2, size * 1.3),
    };
  };
  // Puts the agent's caret where the focused field's is, in place of the dart,
  // or takes it away when there is none, or it is scrolled out of its field.
  const placeCaret = () => {
    const element = focusedElement();
    if (!element) return hideCaret();
    const r = element.getBoundingClientRect();
    const field = element.tagName === "INPUT" || element.tagName === "TEXTAREA";
    const at = field ? fieldCaret(element, r) : element.isContentEditable ? editableCaret(element) : null;
    if (!at || at.x < r.left - 1 || at.x > r.right + 1 || at.y + at.h < r.top || at.y > r.bottom) {
      return hideCaret();
    }
    set(caret, {
      left: at.x - s.size + "px",
      top: at.y + "px",
      width: 2 * s.size + "px",
      height: at.h + "px",
      opacity: "1",
    });
    pose.style.opacity = "0";
  };
  const followCaret = () => {
    s.caretOn = true;
    s.caretUntil = performance.now() + CARET_FOLLOW_MS;
    if (s.blink) {
      s.blink.cancel();
      s.blink = null;
    }
    wake();
  };
  const hideCaret = () => {
    if (s.caretOn) rest();
    s.caretOn = false;
    if (s.blink) {
      s.blink.cancel();
      s.blink = null;
    }
    caret.style.opacity = "0";
    pose.style.opacity = "1";
  };
  // A page that scrolls takes the field, and so the caret, with it.
  addEventListener("scroll", () => {
    if (s.caretOn && !s.flight) placeCaret();
  }, { capture: true, passive: true });

  // Typing and keys both go where the focus is: the dart glides into the
  // field if it is not on it, and once it lands the caret takes its place.
  // Where no caret can be read, the dart stays and taps once per key.
  const typed = (words) => {
    const element = focusedElement();
    const r = element ? element.getBoundingClientRect() : null;
    const box = r && (r.width || r.height) ? r : null;
    if (!s.shown || s.leaving) show(box ? { x: box.left + 16 * s.size, y: box.top + box.height / 2 } : center(), true);
    if (words) nameKey(words);
    if (box && !(s.x >= box.left && s.x <= box.right && s.y >= box.top && s.y <= box.bottom)) {
      const x = box.left + Math.min(box.width / 2, Math.max(14 * s.size, box.width * 0.15));
      const y = box.top + Math.min(box.height / 2, 18 * s.size);
      hideCaret();
      void fly(x, y);
    } else {
      rest();
    }
    s.scaleV -= 1.4;
    followCaret();
    wake();
  };

  const api = {
    apply(act, size) {
      resize(size);
      switch (act.kind) {
        case "size":
          return;
        case "here":
          if (!s.shown || s.leaving) show(center(), true);
          return;
        case "restore":
          show(act, false);
          return;
        case "move":
          // A pointer the agent never placed comes in mid-page and glides
          // to its first point, rather than appearing on it from nowhere.
          if (!s.shown || s.leaving) show(center(), true);
          hideCaret();
          return fly(act.x, act.y);
        case "press":
          if (!s.shown || s.leaving) show(act, true);
          s.pressed = true;
          // A press away from the move before it, as one re-aimed into a
          // wrapped link's first line, takes the dart with it.
          if (Math.hypot(act.x - s.x, act.y - s.y) > 3 * s.size) void fly(act.x, act.y);
          else rest();
          raise();
          pulse(act.x, act.y);
          // The press may move the focus; the caret comes back with typing.
          hideCaret();
          wake();
          return;
        case "release":
          if (!s.shown || s.leaving) show(act, false);
          s.pressed = false;
          rest();
          raise();
          wake();
          return;
        case "scroll": {
          // A wheel with no point of its own scrolls where the pointer is.
          const at = typeof act.x === "number" ? act : null;
          if (!s.shown || s.leaving) show(at || center(), true);
          hideCaret();
          if (at && Math.hypot(at.x - s.x, at.y - s.y) > 40 * s.size) void fly(at.x, at.y);
          else rest();
          s.nudgeV += Math.sign(act.dy) * 160;
          wake();
          return;
        }
        case "type":
          typed("");
          return;
        case "key":
          typed(act.words);
          return;
        case "leave":
          leave();
          return;
        case "hide":
          // Answers once the page has drawn a frame without it, so the
          // screenshot that follows does not catch it on its way out.
          host.style.setProperty("visibility", "hidden", "important");
          return new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(resolve));
            setTimeout(resolve, 100);
          });
        case "unhide":
          host.style.setProperty("visibility", "visible", "important");
          return;
      }
    },
  };
  globalThis.__instrumentAgentPointer = api;
  return api;
}`;
