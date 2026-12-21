// Finds what jumps when the app is slow: things on screen that move or change
// their words as main's answers land. It holds each question the window asks
// main and lets them through one at a time, so what each answer does to the
// screen shows on its own, as it does on a slow computer and never on a fast one.
//
//   scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/jumps.mjs --quiet --allow-reload --workspace documents --args '{"screens":["/apps/","/files?root=~"]}'
//
// Each screen is looked at twice: opened in a running window that has not
// shown it (`open`), and with the window reloaded on it (`launch`). It takes
// about 30 seconds a screen.
//
// The questions are held at `MessagePort.postMessage`, where the renderer
// hands every one to main. A route is one slot, however many times it is asked,
// and slots open `slotMs` (200) apart. Before each opens, the text on screen is
// recorded with its place, and before the next it is compared: text over
// `minPx` (3) from where it was has moved, and text whose words differ has
// changed. A thing with no text on it (a picture, a skeleton) is not among those.
//
// Something that moves and is back a frame later looks the same before and
// after, so each run also gives `shifts`: what Chromium itself saw move
// (`layout-shift` entries), the farthest thing in each. It sees pictures and
// skeletons too.
//
// It reports and judges nothing: some of what it lists is meant, such as a
// transcript arriving. `finished: false` means a run hit its time limit and
// its list is partial. Args: `screens` (addresses, required), `ways` (which of
// `open` and `launch`), `slotMs`, `minPx`.
import { fail, sleep, waitForDriveHandle } from "./studio-app.mjs";

/** A screen no run is about, which `open` starts from. */
const START = "/release-notes";
/** How long the window has to draw its first frame before the first answer goes through. */
const FIRST_SLOT_MS = 1300;
const LIMIT_MS = 40_000;
/** The address of the tab on screen, on the side with the keyboard. */
const ADDRESS_UP = `(() => {
  const group = window.__studioDrive.look().groups.find((each) => each.isUp);
  const side = group?.sides.find((each) => each.hasKeyboard) ?? group?.sides[0];
  return side?.tabs.find((each) => each.isUp)?.address;
})()`;
/** Routes let straight through: what the window cannot draw without, what only tells main something, and what a development run's own strip along the bottom shows. */
const LET_THROUGH =
  /^workspace\/window\/ensure$|\/events\/|^browser\/|^window\/|^debug\/|\/note[A-Z]|hoverPictures|measureIcons|appCommands|^utils\/live\/exceptions$|^preferences\/platformApiServer$/;

/** Runs in the page, before the app's own code when the window loads with it. */
function holdAnswers({ firstMs, letThrough, minPx, slotMs }) {
  const passes = new RegExp(letThrough);
  // oxlint-disable-next-line typescript/unbound-method -- called with the port it was asked on
  const send = MessagePort.prototype.postMessage;
  const decoder = new TextDecoder();
  const jumps = [];
  const shifts = [];
  new PerformanceObserver((list) => {
    for (const { sources, startTime } of list.getEntries()) {
      const [most] = sources
        .map(({ currentRect: is, node, previousRect: was }) => ({
          px: Math.round(Math.hypot(is.left - was.left, is.top - was.top)),
          words: node?.textContent.trim().slice(0, 60) ?? "",
        }))
        .toSorted((a, b) => b.px - a.px);
      if (most?.px > minPx) shifts.push({ atMs: Math.round(startTime), ...most });
    }
  }).observe({ buffered: true, type: "layout-shift" });
  let slots = new Map();
  let last = performance.now() + firstMs;
  let before;

  const textOnScreen = () => {
    const seen = new Map();
    for (const element of document.querySelectorAll("body *")) {
      if (/^(STYLE|SCRIPT)$/.test(element.tagName)) continue;
      const words = [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.data)
        .join("")
        .trim();
      if (words === "") continue;
      const { bottom, height, left, top, width } =
        element.getBoundingClientRect();
      if (!width || !height || bottom < 0 || top > innerHeight || left > innerWidth) continue;
      seen.set(element, { words: words.slice(0, 60), x: left, y: top });
    }
    return seen;
  };
  const compare = () => {
    if (!before) return;
    const now = textOnScreen();
    const moved = [];
    const changed = [];
    const added = [...now].filter(([element]) => !before.seen.has(element));
    for (const [element, was] of before.seen) {
      // Words drawn by a new element in the old one's place changed too.
      const is =
        now.get(element) ??
        added.find(
          ([, one]) =>
            Math.abs(one.x - was.x) < 6 && Math.abs(one.y - was.y) < 6,
        )?.[1];
      if (!is) continue;
      if (is.words !== was.words) changed.push(`${was.words} -> ${is.words}`);
      const px = Math.round(Math.hypot(is.x - was.x, is.y - was.y));
      if (px > minPx) moved.push({ px, words: was.words });
    }
    if (moved.length > 0 || changed.length > 0) {
      jumps.push({ after: before.route, changed, moved });
    }
    before = undefined;
  };

  MessagePort.prototype.postMessage = function (...sent) {
    const go = () => send.apply(this, sent);
    let route;
    try {
      const [message] = sent;
      const text =
        typeof message === "string" ? message : decoder.decode(message);
      route = /"u":"[^"]*?\/([a-zA-Z][^"?]*)/.exec(text)?.[1];
    } catch {
      // Not one of the window's questions to main.
    }
    if (route === undefined || passes.test(route)) return go();
    let slot = slots.get(route);
    if (!slot) {
      const now = performance.now();
      last = Math.max(last, now) + slotMs;
      slot = { isOpen: false, waiting: [] };
      slots.set(route, slot);
      setTimeout(() => {
        compare();
        before = { route, seen: textOnScreen() };
        slot.isOpen = true;
        for (const each of slot.waiting) each();
      }, last - now);
    }
    if (slot.isOpen) return go();
    slot.waiting.push(go);
  };

  window.__jumps = {
    /** Forgets what has come through, so the next screen's questions are held again. */
    restart: () => {
      compare();
      jumps.length = 0;
      shifts.length = 0;
      slots = new Map();
      last = performance.now();
    },
    /** What has jumped, once every slot is open and its answer has had time to draw. */
    result: () => {
      const finished = performance.now() > last + 3 * slotMs;
      if (finished) compare();
      return { finished, jumps, routes: slots.size, shifts };
    },
  };
}

export default async function findJumps(app, args = {}) {
  const { minPx = 3, screens, slotMs = 200, ways = ["open", "launch"] } = args;
  if (!Array.isArray(screens) || screens.length === 0) {
    fail(`Name the screens: --args '{"screens":["/apps/"]}'`);
  }
  const { cdp } = app;
  await cdp.send("Page.enable");

  const reload = async () => {
    await app.eval("window.__beforeReload = true");
    await cdp.send("Page.reload");
    // The old page answers until the new one replaces it.
    for (let tries = 0; tries < 200; tries++) {
      const isNew = await app
        .eval("window.__beforeReload === undefined")
        .catch(() => false);
      if (isNew) break;
      await sleep(50);
    }
    await waitForDriveHandle(cdp);
  };
  const reloadHolding = async (firstMs) => {
    const options = { firstMs, letThrough: LET_THROUGH.source, minPx, slotMs };
    const { identifier } = await cdp.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: `(${holdAnswers})(${JSON.stringify(options)})` },
    );
    try {
      await reload();
    } finally {
      await cdp.send("Page.removeScriptToEvaluateOnNewDocument", {
        identifier,
      });
    }
  };
  const settled = async () => {
    const deadline = Date.now() + LIMIT_MS;
    for (;;) {
      const result = await app.eval("window.__jumps.result()");
      if (result.finished || Date.now() > deadline) return result;
      await sleep(slotMs);
    }
  };

  const report = [];
  try {
    for (const screen of screens) {
      for (const way of ways) {
        if (way === "open") {
          await app.goto(START);
          await reloadHolding(FIRST_SLOT_MS);
          await settled();
          await app.eval("window.__jumps.restart()");
          await app.goto(screen);
          await sleep(3 * slotMs);
        } else {
          await app.goto(screen);
          // Main writes the window's tabs a moment after they change.
          await sleep(700);
          await reloadHolding(FIRST_SLOT_MS);
        }
        const { finished, jumps: found, routes, shifts } = await settled();
        report.push({
          // The tab that was up, so a screen that did not open says so.
          at: await app.eval(ADDRESS_UP),
          finished,
          jumps: found.map(({ after, changed, moved }) => ({
            after,
            ...(moved.length > 0 && {
              mostPx: Math.max(...moved.map(({ px }) => px)),
              moved: moved.length,
              words: moved.slice(0, 4).map(({ words }) => words),
            }),
            ...(changed.length > 0 && {
              changed: [...new Set(changed)].slice(0, 5),
            }),
          })),
          routes,
          screen,
          shifts,
          way,
        });
      }
    }
  } finally {
    // Leaves the window without the hold.
    await reload();
  }
  return report;
}
